import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { db } from "@/lib/db";
import {
  ExchangeError,
  cancelOrder,
  createMarket,
  depositLp,
  ensureLiquidityProvider,
  getLpPoolView,
  placeNetOrder,
  placeOrder,
  withdrawLp,
} from "@/lib/exchange/engine";
import { maintenanceMargin } from "@/lib/exchange/rules";
import { getCash } from "@/lib/ledger";

const started = Date.now();

function resetDb(): void {
  db.exec(`
    DELETE FROM trades;
    DELETE FROM orders;
    DELETE FROM positions;
    DELETE FROM lp_shares;
    DELETE FROM payments;
    DELETE FROM ledger;
    DELETE FROM markets;
    DELETE FROM balances;
    DELETE FROM sessions;
    DELETE FROM users;
    UPDATE insurance_fund SET balance = 0 WHERE id = 1;
  `);
}

function user(sub: string, cash: number): void {
  db.prepare(
    `INSERT INTO users (sub, username, global_name, avatar, discord_id, created_at)
     VALUES (?, ?, ?, NULL, NULL, ?)`
  ).run(sub, sub, sub, started);
  db.prepare("INSERT INTO balances (user_sub, cash) VALUES (?, ?)").run(sub, cash);
}

function market(ticker = "TEST", startPrice = 100): number {
  return createMarket({
    creatorSub: "alice",
    ticker,
    name: ticker,
    startPrice,
  }).id;
}

function totals() {
  const cash =
    (db.prepare("SELECT COALESCE(SUM(cash), 0) AS total FROM balances").get() as { total: number })
      .total ?? 0;
  const reserved =
    (db.prepare("SELECT COALESCE(SUM(reserved), 0) AS total FROM orders").get() as { total: number })
      .total ?? 0;
  const equity =
    (db.prepare("SELECT COALESCE(SUM(equity), 0) AS total FROM positions").get() as { total: number })
      .total ?? 0;
  const fund =
    (db.prepare("SELECT balance AS total FROM insurance_fund WHERE id = 1").get() as { total: number })
      .total ?? 0;
  return { cash, reserved, equity, fund, total: cash + reserved + equity + fund };
}

function invariantTotalValue(expected: number): void {
  assert.equal(totals().total, expected);
}

function assertExchangeInvariants(expectedTotal = 30_000): void {
  invariantTotalValue(expectedTotal);

  const unbalancedMarkets = db
    .prepare(
      `SELECT market_id, COALESCE(SUM(size), 0) AS net
       FROM positions
       GROUP BY market_id
       HAVING net <> 0`
    )
    .all() as unknown[];
  assert.deepEqual(unbalancedMarkets, []);

  const negativeBalances = db
    .prepare("SELECT user_sub, cash FROM balances WHERE cash < 0")
    .all() as { user_sub: string; cash: number }[];
  assert.deepEqual(negativeBalances, []);

  const invalidOrders = db
    .prepare(
      `SELECT id, status, quantity, filled, reserved FROM orders
       WHERE quantity <= 0
          OR filled < 0
          OR filled > quantity
          OR reserved < 0
          OR (status = 'OPEN' AND filled >= quantity)
          OR (status <> 'OPEN' AND reserved <> 0)`
    )
    .all() as unknown[];
  assert.deepEqual(invalidOrders, []);

  const invalidPositions = db
    .prepare("SELECT user_sub, market_id, size, equity FROM positions WHERE size = 0 OR equity <= 0")
    .all() as unknown[];
  assert.deepEqual(invalidPositions, []);

  const underMaintenance = db
    .prepare(
      `SELECT p.user_sub, p.size, p.equity, m.mark_price
       FROM positions p JOIN markets m ON m.id = p.market_id
       WHERE p.user_sub <> '__NELSDAQ_HOUSE__'`
    )
    .all() as { user_sub: string; size: number; equity: number; mark_price: number }[];
  for (const pos of underMaintenance) {
    assert.ok(
      pos.equity > maintenanceMargin(Math.abs(pos.size), pos.mark_price),
      `${pos.user_sub} is below maintenance`
    );
  }

  const selfTrades = db
    .prepare("SELECT id FROM trades WHERE buyer_sub = seller_sub")
    .all() as unknown[];
  assert.deepEqual(selfTrades, []);

  const overcommittedCloses = db
    .prepare(
      `SELECT o.id, o.user_sub, o.market_id
       FROM orders o
       LEFT JOIN positions p ON p.user_sub = o.user_sub AND p.market_id = o.market_id
       WHERE o.status = 'OPEN'
         AND o.role = 'CLOSE'
         AND (
           p.size IS NULL
           OR p.size = 0
           OR (CASE WHEN o.side = 'BUY' THEN 1 ELSE -1 END) = (CASE WHEN p.size > 0 THEN 1 ELSE -1 END)
           OR (
             SELECT COALESCE(SUM(o2.quantity - o2.filled), 0)
             FROM orders o2
             WHERE o2.user_sub = o.user_sub
               AND o2.market_id = o.market_id
               AND o2.side = o.side
               AND o2.role = 'CLOSE'
               AND o2.status = 'OPEN'
           ) > ABS(p.size)
         )`
    )
    .all() as unknown[];
  assert.deepEqual(overcommittedCloses, []);
}

function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: T[]): T {
  return items[Math.floor(rng() * items.length)]!;
}

function openOrders(): { id: number; user_sub: string }[] {
  return db
    .prepare("SELECT id, user_sub FROM orders WHERE status = 'OPEN' AND user_sub <> '__NELSDAQ_HOUSE__' ORDER BY id")
    .all() as { id: number; user_sub: string }[];
}

function removeLpQuotes(marketId: number): void {
  const quotes = db
    .prepare("SELECT id, reserved FROM orders WHERE market_id = ? AND user_sub = '__NELSDAQ_HOUSE__' AND status = 'OPEN'")
    .all(marketId) as { id: number; reserved: number }[];
  for (const quote of quotes) {
    if (quote.reserved > 0) {
      db.prepare("UPDATE balances SET cash = cash + ? WHERE user_sub = '__NELSDAQ_HOUSE__'").run(quote.reserved);
    }
    db.prepare("UPDATE orders SET status = 'CANCELLED', reserved = 0 WHERE id = ?").run(quote.id);
  }
}

function positions(): { user_sub: string; market_id: number; size: number }[] {
  return db
    .prepare("SELECT user_sub, market_id, size FROM positions WHERE user_sub <> '__NELSDAQ_HOUSE__' ORDER BY user_sub")
    .all() as { user_sub: string; market_id: number; size: number }[];
}

function openLimit(
  sub: string,
  marketId: number,
  side: "BUY" | "SELL",
  price: number,
  quantity: number,
  leverage = 1
) {
  return placeOrder(sub, {
    marketId,
    side,
    role: "OPEN",
    type: "LIMIT",
    price,
    quantity,
    leverage,
  });
}

test.beforeEach(() => {
  resetDb();
  user("alice", 10_000);
  user("bob", 10_000);
  user("cara", 10_000);
});

test.after(() => {
  db.close();
  const dbPath = process.env.NELSDAQ_DB_PATH;
  if (dbPath) rmSync(path.dirname(dbPath), { recursive: true, force: true });
});

test("resting limit orders reserve margin and refund on cancel", () => {
  const marketId = market();
  const order = openLimit("alice", marketId, "BUY", 100, 10, 5);

  assert.equal(order.status, "OPEN");
  assert.equal(order.remaining, 10);
  assert.equal(getCash("alice"), 9_750);

  const row = db.prepare("SELECT reserved FROM orders WHERE id = ?").get(order.orderId) as {
    reserved: number;
  };
  assert.equal(row.reserved, 200);

  cancelOrder("alice", order.orderId);
  assert.equal(getCash("alice"), 9_950);
  assert.equal(totals().total, 30_000);
});

test("matching two users opens equal and opposite positions without changing total value", () => {
  const marketId = market();
  removeLpQuotes(marketId);
  openLimit("alice", marketId, "SELL", 100, 5, 5);

  const before = totals();
  const result = openLimit("bob", marketId, "BUY", 100, 5, 5);
  const after = totals();

  assert.equal(result.status, "FILLED");
  assert.equal(result.filled, 5);
  assert.equal(after.total, before.total);

  const positions = db
    .prepare(
      "SELECT user_sub, size, entry, equity FROM positions WHERE market_id = ? AND user_sub <> '__NELSDAQ_HOUSE__' ORDER BY user_sub"
    )
    .all(marketId) as { user_sub: string; size: number; entry: number; equity: number }[];
  assert.deepEqual(positions, [
    { user_sub: "alice", size: -5, entry: 100, equity: 100 },
    { user_sub: "bob", size: 5, entry: 100, equity: 100 },
  ]);
});

test("self-crossing orders are rejected before they can trade", () => {
  const marketId = market();
  removeLpQuotes(marketId);
  openLimit("alice", marketId, "SELL", 100, 5, 5);

  assert.throws(
    () => openLimit("alice", marketId, "BUY", 100, 5, 5),
    (error) => error instanceof ExchangeError && error.message.includes("your own resting order")
  );

  assert.equal(
    (db.prepare("SELECT COUNT(*) AS count FROM trades WHERE buyer_sub <> '__NELSDAQ_HOUSE__' AND seller_sub <> '__NELSDAQ_HOUSE__'").get() as { count: number }).count,
    0
  );
  assert.equal(totals().total, 30_000);
});

test("better third-party liquidity may fill before the user's own resting order", () => {
  const marketId = market();
  removeLpQuotes(marketId);
  openLimit("bob", marketId, "SELL", 100, 5, 5);
  openLimit("alice", marketId, "SELL", 101, 5, 5);

  const result = openLimit("alice", marketId, "BUY", 100, 5, 5);

  assert.equal(result.status, "FILLED");
  assert.equal(result.filled, 5);
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS count FROM trades WHERE buyer_sub = 'alice' AND seller_sub = 'bob'").get() as { count: number }).count,
    1
  );
});

test("out-of-band own orders do not block executable third-party liquidity", () => {
  const marketId = market();
  removeLpQuotes(marketId);
  openLimit("bob", marketId, "SELL", 105, 5, 5);
  openLimit("alice", marketId, "SELL", 140, 5, 5);

  const result = openLimit("alice", marketId, "BUY", 105, 5, 5);

  assert.equal(result.status, "FILLED");
  assert.equal(result.filled, 5);
});

test("market orders can fill against finite provider liquidity", () => {
  const marketId = market();
  const before = totals();

  const result = placeOrder("alice", {
    marketId,
    side: "BUY",
    role: "OPEN",
    type: "MARKET",
    quantity: 5,
    leverage: 5,
  });

  assert.equal(result.status, "CANCELLED");
  assert.equal(result.filled, 1);
  assert.equal(totals().total, before.total);
});

test("new markets seed finite collateralized liquidity provider quotes", () => {
  const marketId = market();
  const quotes = db
    .prepare(
      `SELECT side, role, price, quantity, reserved
       FROM orders
       WHERE market_id = ? AND user_sub = '__NELSDAQ_HOUSE__' AND status = 'OPEN'
       ORDER BY side`
    )
    .all(marketId) as { side: string; role: string; price: number; quantity: number; reserved: number }[];

  assert.deepEqual(quotes, [
    { side: "BUY", role: "OPEN", price: 99, quantity: 1, reserved: 20 },
    { side: "SELL", role: "OPEN", price: 101, quantity: 1, reserved: 21 },
  ]);
  assert.equal(getCash("__NELSDAQ_HOUSE__"), 9);
  assert.equal(totals().total, 30_000);
});

test("maintenance seeds liquidity provider quotes for legacy markets", () => {
  const marketId = market();
  removeLpQuotes(marketId);

  assert.equal(
    (db.prepare("SELECT COUNT(*) AS count FROM orders WHERE market_id = ? AND user_sub = '__NELSDAQ_HOUSE__' AND status = 'OPEN'").get(marketId) as { count: number }).count,
    0
  );

  ensureLiquidityProvider(marketId);

  assert.equal(
    (db.prepare("SELECT COUNT(*) AS count FROM orders WHERE market_id = ? AND user_sub = '__NELSDAQ_HOUSE__' AND status = 'OPEN'").get(marketId) as { count: number }).count,
    2
  );
  assert.equal(totals().total, 30_000);
});

test("liquidity provider funding is idempotent per market", () => {
  const marketId = market();
  const before = totals();

  for (let i = 0; i < 3; i++) {
    removeLpQuotes(marketId);
    ensureLiquidityProvider(marketId);
  }

  const fundings = db
    .prepare("SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS amount FROM ledger WHERE user_sub = '__NELSDAQ_HOUSE__' AND type = 'LP_FUNDING'")
    .get() as { count: number; amount: number };
  assert.deepEqual(fundings, { count: 1, amount: 50 });
  assert.equal(totals().total, before.total);
});

test("users can deposit and withdraw free liquidity provider capital", () => {
  const marketId = market();
  removeLpQuotes(marketId);
  const houseBefore = getCash("__NELSDAQ_HOUSE__");

  depositLp("bob", 100);
  assert.equal(getCash("bob"), 9_900);
  assert.ok(getCash("__NELSDAQ_HOUSE__") >= houseBefore);
  assert.equal(getLpPoolView("bob").userShares, 100);
  assert.equal(totals().total, 30_000);

  ensureLiquidityProvider(marketId);
  withdrawLp("bob", 50);

  assert.equal(getCash("bob"), 9_950);
  assert.equal(getLpPoolView("bob").userShares, 50);
  assertExchangeInvariants();
});

test("database rejects impossible exchange states", () => {
  const marketId = market();

  assert.throws(
    () => db.prepare("UPDATE balances SET cash = -1 WHERE user_sub = 'alice'").run(),
    /balances\.cash must be non-negative/
  );
  assert.throws(
    () =>
      db
        .prepare(
          `INSERT INTO positions (user_sub, market_id, size, entry, equity)
           VALUES ('alice', ?, 0, 100, 10)`
        )
        .run(marketId),
    /positions must have/
  );
  assert.throws(
    () =>
      db
        .prepare(
          `INSERT INTO orders (market_id, user_sub, side, role, type, price, leverage, quantity, filled, status, reserved, created_at)
           VALUES (?, 'alice', 'BUY', 'OPEN', 'LIMIT', 100, 5, 1, 2, 'OPEN', 0, ?)`
        )
        .run(marketId, started),
    /invalid order state/
  );
  assert.throws(
    () =>
      db
        .prepare(
          `INSERT INTO trades (market_id, price, quantity, buyer_sub, seller_sub, buy_order_id, sell_order_id, created_at)
           VALUES (?, 100, 1, 'alice', 'alice', 1, 2, ?)`
        )
        .run(marketId, started),
    /invalid trade state/
  );

  assertExchangeInvariants(30_000);
});

test("liquidity provider fills are real trades backed by its reserved margin", () => {
  const marketId = market();
  const before = totals();

  const result = placeOrder("bob", {
    marketId,
    side: "BUY",
    role: "OPEN",
    type: "MARKET",
    quantity: 3,
    leverage: 5,
  });

  assert.equal(result.filled, 1);
  assert.equal(result.avgPrice, 101);
  assert.equal(result.trades.length, 1);
  assert.equal(totals().total, before.total);

  const lpPosition = db
    .prepare("SELECT size, entry, equity FROM positions WHERE user_sub = '__NELSDAQ_HOUSE__' AND market_id = ?")
    .get(marketId) as { size: number; entry: number; equity: number };
  assert.deepEqual(lpPosition, { size: -1, entry: 101, equity: 21 });
});

test("liquidity provider remains finite under repeated one-sided flow", () => {
  const marketId = market();
  const before = totals();

  for (let i = 0; i < 20; i++) {
    try {
      placeOrder("bob", {
        marketId,
        side: "BUY",
        role: "OPEN",
        type: "MARKET",
        quantity: 1,
        leverage: 5,
      });
    } catch (error) {
      if (!(error instanceof ExchangeError)) throw error;
    }
    assertExchangeInvariants(30_000);
  }

  assert.equal(totals().total, before.total);
  assert.ok(getCash("__NELSDAQ_HOUSE__") >= 0);
});

test("wide price moves liquidate breached positions instead of rejecting", () => {
  const marketId = market();
  removeLpQuotes(marketId);
  openLimit("alice", marketId, "SELL", 100, 50, 25);
  openLimit("bob", marketId, "BUY", 100, 50, 25);
  openLimit("cara", marketId, "SELL", 120, 1, 1);
  removeLpQuotes(marketId);

  const result = openLimit("bob", marketId, "BUY", 120, 1, 1);

  assert.equal(result.status, "FILLED");
  assert.equal(result.liquidations, 1);
  assert.equal((db.prepare("SELECT mark_price FROM markets WHERE id = ?").get(marketId) as { mark_price: number }).mark_price, 120);
  assert.deepEqual(positions().filter((p) => p.user_sub === "alice"), []);
  assert.equal(totals().total, 30_000);
  assertExchangeInvariants();
});

test("liquidated close orders cannot open orphan counterparty exposure", () => {
  const marketId = market();
  removeLpQuotes(marketId);
  openLimit("alice", marketId, "SELL", 100, 20, 25);
  openLimit("bob", marketId, "BUY", 100, 20, 25);
  removeLpQuotes(marketId);
  openLimit("cara", marketId, "BUY", 80, 20, 25);
  removeLpQuotes(marketId);

  const close = placeOrder("bob", {
    marketId,
    side: "SELL",
    role: "CLOSE",
    type: "LIMIT",
    price: 80,
    quantity: 20,
  });

  assert.equal(close.liquidations, 1);
  assert.equal(close.filled, 0);
  assert.deepEqual(positions().filter((p) => p.user_sub !== "__NELSDAQ_HOUSE__"), []);
  assertExchangeInvariants();
});

test("closing against another user releases marked equity and conserves value", () => {
  const marketId = market();
  removeLpQuotes(marketId);
  openLimit("alice", marketId, "SELL", 100, 10, 5);
  openLimit("bob", marketId, "BUY", 100, 10, 5);
  removeLpQuotes(marketId);
  openLimit("cara", marketId, "BUY", 105, 10, 5);
  removeLpQuotes(marketId);

  const beforeClose = totals();
  const close = placeOrder("bob", {
    marketId,
    side: "SELL",
    role: "CLOSE",
    type: "LIMIT",
    price: 105,
    quantity: 10,
  });
  const afterClose = totals();

  assert.equal(close.status, "FILLED");
  assert.equal(close.filled, 10);
  assert.equal(getCash("bob"), 10_050);
  assert.equal(afterClose.total, beforeClose.total);
});

test("opposite exposure must be reduce-only through a close order", () => {
  const marketId = market();
  removeLpQuotes(marketId);
  openLimit("alice", marketId, "SELL", 100, 5, 5);
  openLimit("bob", marketId, "BUY", 100, 5, 5);

  assert.throws(
    () => openLimit("bob", marketId, "SELL", 100, 1, 5),
    (error) => error instanceof ExchangeError && error.message.includes("opposite position")
  );

  const close = placeOrder("bob", {
    marketId,
    side: "SELL",
    role: "CLOSE",
    type: "LIMIT",
    price: 100,
    quantity: 5,
  });

  assert.equal(close.status, "OPEN");
  assert.equal(close.remaining, 5);
  assert.equal(totals().total, 30_000);
});

test("net orders reduce opposite exposure before opening the new direction", () => {
  const marketId = market();
  removeLpQuotes(marketId);
  openLimit("alice", marketId, "SELL", 100, 5, 5);
  openLimit("bob", marketId, "BUY", 100, 5, 5);
  removeLpQuotes(marketId);
  openLimit("cara", marketId, "BUY", 100, 8, 5);

  const result = placeNetOrder("bob", {
    marketId,
    side: "SELL",
    type: "LIMIT",
    price: 100,
    quantity: 8,
    leverage: 5,
  });

  assert.equal(result.status, "FILLED");
  assert.equal(result.filled, 8);
  assert.deepEqual(positions().filter((p) => p.user_sub === "bob"), [{ user_sub: "bob", market_id: marketId, size: -3 }]);
  assertExchangeInvariants();
});

test("net orders do not open the new direction unless the close fully fills", () => {
  const marketId = market();
  removeLpQuotes(marketId);
  openLimit("alice", marketId, "SELL", 100, 5, 5);
  openLimit("bob", marketId, "BUY", 100, 5, 5);
  removeLpQuotes(marketId);
  openLimit("cara", marketId, "BUY", 100, 3, 5);

  const result = placeNetOrder("bob", {
    marketId,
    side: "SELL",
    type: "LIMIT",
    price: 100,
    quantity: 8,
    leverage: 5,
  });

  assert.equal(result.status, "OPEN");
  assert.equal(result.filled, 3);
  assert.equal(result.remaining, 2);
  assert.deepEqual(positions().filter((p) => p.user_sub === "bob"), [{ user_sub: "bob", market_id: marketId, size: 2 }]);
  assertExchangeInvariants();
});

test("randomized order flow preserves exchange invariants", () => {
  resetDb();
  const users = ["alice", "bob", "cara", "drew", "erin", "finn"];
  const expectedTotal = 120_000;

  for (const seed of [0x5eed, 0xc0ffee, 0xbad5eed, 0x12345678, 0xdecaf]) {
    resetDb();
    for (const sub of users) user(sub, 20_000);
    const marketId = market(`F${seed.toString(16).slice(0, 8).toUpperCase()}`);
    const rng = mulberry32(seed);

    for (let step = 0; step < 500; step++) {
      const action = rng();

      try {
        if (action < 0.12) {
          const orders = openOrders();
          if (orders.length > 0) {
            const order = pick(rng, orders);
            cancelOrder(order.user_sub, order.id);
          }
        } else if (action < 0.3) {
          const pos = pick(rng, positions());
          if (pos) {
            const side = pos.size > 0 ? "SELL" : "BUY";
            placeOrder(pos.user_sub, {
              marketId,
              side,
              role: "CLOSE",
              type: rng() < 0.35 ? "MARKET" : "LIMIT",
              price: 90 + Math.floor(rng() * 21),
              quantity: 1 + Math.floor(rng() * Math.min(3, Math.abs(pos.size))),
            });
          }
        } else {
          placeOrder(pick(rng, users), {
            marketId,
            side: rng() < 0.5 ? "BUY" : "SELL",
            role: "OPEN",
            type: rng() < 0.2 ? "MARKET" : "LIMIT",
            price: 90 + Math.floor(rng() * 21),
            quantity: 1 + Math.floor(rng() * 5),
            leverage: pick(rng, [1, 2, 5, 10, 25]),
          });
        }
      } catch (error) {
        if (!(error instanceof ExchangeError)) throw error;
      }

      assertExchangeInvariants(expectedTotal);
    }
  }
});

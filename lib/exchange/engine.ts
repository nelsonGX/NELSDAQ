import "server-only";
import { db } from "@/lib/db";
import { applyCashDelta, getCash } from "@/lib/ledger";
import {
  bandRange,
  initialMargin,
  maintenanceMargin,
  RULES,
  type Dir,
} from "./rules";
import type {
  Market,
  Order,
  PlaceOrderInput,
  PlaceOrderResult,
  Position,
} from "./types";

// ---------------------------------------------------------------------------
// Leveraged perpetuals engine.
//
// Nothing is minted: a market is just a price. To take a position both sides post
// real cash collateral, and PnL only ever moves between longs and shorts. Because
// long open-interest always equals short open-interest, the system is zero-sum.
//
// Invariant (checked by the self-test): outside of top-up/cash-out,
//   Σ free cash  +  Σ position.equity  +  insurance_fund.balance   is constant.
//
// It holds because every operation only *moves* credits between those buckets:
//   open      free cash → position.equity
//   mark-to-market   redistributes equity between positions (nets to zero)
//   close     position.equity → free cash
//   liquidation  forfeited equity → insurance fund (or fund/haircut covers a gap)
//
// Everything below runs inside one synchronous SQLite transaction per order, so
// matching + liquidation are atomic.
// ---------------------------------------------------------------------------

export class ExchangeError extends Error {}

const sign = (n: number): Dir => (n >= 0 ? 1 : -1);

// --- insurance fund ---
function fundBalance(): number {
  return (db.prepare("SELECT balance FROM insurance_fund WHERE id = 1").get() as {
    balance: number;
  }).balance;
}
function addFund(delta: number): void {
  db.prepare("UPDATE insurance_fund SET balance = balance + ? WHERE id = 1").run(delta);
}

// --- positions ---
function getPosition(sub: string, marketId: number): Position | undefined {
  return db
    .prepare("SELECT * FROM positions WHERE user_sub = ? AND market_id = ?")
    .get(sub, marketId) as Position | undefined;
}
function writePosition(p: Position): void {
  if (p.size === 0) {
    db.prepare("DELETE FROM positions WHERE user_sub = ? AND market_id = ?").run(
      p.user_sub,
      p.market_id
    );
    return;
  }
  db.prepare(
    `INSERT INTO positions (user_sub, market_id, size, entry, equity)
     VALUES (@user_sub, @market_id, @size, @entry, @equity)
     ON CONFLICT(user_sub, market_id) DO UPDATE SET
       size = excluded.size, entry = excluded.entry, equity = excluded.equity`
  ).run(p);
}

// ---------------------------------------------------------------------------
// Market creation
// ---------------------------------------------------------------------------

export interface CreateMarketInput {
  creatorSub: string;
  ticker: string;
  name: string;
  description?: string;
  startPrice: number;
}

export function createMarket(input: CreateMarketInput): Market {
  const ticker = input.ticker.trim().toUpperCase();
  const name = input.name.trim();
  if (!/^[A-Z][A-Z0-9]{0,9}$/.test(ticker)) {
    throw new ExchangeError(
      "Ticker must be 1–10 characters, start with a letter, and use only A–Z / 0–9."
    );
  }
  if (name.length < 1 || name.length > 80) {
    throw new ExchangeError("Name must be between 1 and 80 characters.");
  }
  if (
    !Number.isInteger(input.startPrice) ||
    input.startPrice < RULES.MIN_PRICE ||
    input.startPrice > RULES.MAX_PRICE
  ) {
    throw new ExchangeError(
      `Starting price must be a whole number between ${RULES.MIN_PRICE} and ${RULES.MAX_PRICE.toLocaleString()}.`
    );
  }

  return db.transaction((): Market => {
    if (db.prepare("SELECT 1 FROM markets WHERE ticker = ?").get(ticker)) {
      throw new ExchangeError(`Ticker ${ticker} is already taken.`);
    }
    if (getCash(input.creatorSub) < RULES.LISTING_FEE) {
      throw new ExchangeError(`Creating a market costs ${RULES.LISTING_FEE} cr. Top up first.`);
    }
    // The fee seeds the insurance fund (kept in-system, so the books stay balanced).
    applyCashDelta(input.creatorSub, -RULES.LISTING_FEE, "LISTING_FEE", ticker, `Created market ${ticker}`);
    addFund(RULES.LISTING_FEE);
    const info = db
      .prepare(
        `INSERT INTO markets (ticker, name, description, creator_sub, mark_price, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(ticker, name, input.description?.trim() || null, input.creatorSub, input.startPrice, Date.now());
    return db.prepare("SELECT * FROM markets WHERE id = ?").get(Number(info.lastInsertRowid)) as Market;
  })();
}

// ---------------------------------------------------------------------------
// Mark-to-market + liquidation
// ---------------------------------------------------------------------------

/** Move every position's equity to reflect a price change. Sum of deltas is zero. */
function markToMarket(marketId: number, prevMark: number, newMark: number): void {
  if (newMark === prevMark) return;
  db.prepare(
    `UPDATE positions
       SET equity = equity + (CASE WHEN size > 0 THEN 1 ELSE -1 END) * (? - ?) * ABS(size)
     WHERE market_id = ?`
  ).run(newMark, prevMark, marketId);
}

/**
 * Liquidate every position whose equity has fallen to maintenance margin. Forfeited
 * equity funds the insurance fund; a gap (equity < 0) is covered by the fund and, if
 * that's exhausted, by a pro-rata haircut of the market's winners. Open interest is
 * kept balanced by auto-deleveraging an equal size of the opposite side at the mark.
 * Returns the number of positions liquidated.
 */
function liquidationPass(marketId: number, mark: number): number {
  let count = 0;
  // Re-query each loop: ADL/ haircut mutate other rows.
  for (;;) {
    const rows = db
      .prepare("SELECT * FROM positions WHERE market_id = ?")
      .all(marketId) as Position[];
    const victim = rows.find(
      (p) => p.size !== 0 && p.equity <= maintenanceMargin(Math.abs(p.size), mark)
    );
    if (!victim) break;
    liquidate(victim, mark);
    count++;
  }
  return count;
}

function liquidate(pos: Position, mark: number): void {
  const dir = sign(pos.size);
  const qty = Math.abs(pos.size);

  // Flatten the victim; user forfeits remaining equity (gets nothing back here —
  // their margin was debited from cash when they opened).
  writePosition({ ...pos, size: 0, entry: 0, equity: 0 });
  db.prepare(
    `INSERT INTO ledger (user_sub, type, amount, balance_after, ref, note, created_at)
     VALUES (?, 'LIQUIDATION', 0, ?, ?, ?, ?)`
  ).run(pos.user_sub, getCash(pos.user_sub), String(pos.market_id), `Liquidated ${qty} @ mark ${mark}`, Date.now());

  if (pos.equity >= 0) {
    addFund(pos.equity);
  } else {
    coverDeficit(pos.market_id, -pos.equity, pos.user_sub);
  }

  // Rebalance open interest: auto-deleverage the opposite side by `qty` at the mark.
  adlOpposite(pos.market_id, (-dir) as Dir, qty, mark);
}

/** Cover a bad-debt gap: insurance fund first, then a pro-rata haircut of winners. */
function coverDeficit(marketId: number, deficit: number, excludeSub: string): void {
  const fromFund = Math.min(fundBalance(), deficit);
  if (fromFund > 0) addFund(-fromFund);
  let remaining = deficit - fromFund;
  if (remaining <= 0) return;

  const winners = (
    db.prepare("SELECT * FROM positions WHERE market_id = ? AND equity > 0").all(marketId) as Position[]
  ).filter((p) => p.user_sub !== excludeSub);
  const total = winners.reduce((s, p) => s + p.equity, 0);
  if (total <= 0) return; // nothing to haircut; fund simply runs flat
  for (const w of winners) {
    if (remaining <= 0) break;
    const cut = Math.min(w.equity, Math.ceil((remaining * w.equity) / total));
    writePosition({ ...w, equity: w.equity - cut });
    remaining -= cut;
  }
}

/** Close `qty` of the opposite side at `mark` (fair, no PnL discontinuity), returning equity as cash. */
function adlOpposite(marketId: number, dir: Dir, qty: number, mark: number): void {
  // dir is the side to deleverage (opposite of the liquidated position).
  let remaining = qty;
  const targets = (
    db.prepare("SELECT * FROM positions WHERE market_id = ?").all(marketId) as Position[]
  )
    .filter((p) => sign(p.size) === dir && p.size !== 0)
    .sort((a, b) => b.equity - a.equity); // most-collateralised first

  for (const t of targets) {
    if (remaining <= 0) break;
    const closeQ = Math.min(remaining, Math.abs(t.size));
    const ret = Math.round((t.equity * closeQ) / Math.abs(t.size));
    // sign(t.size) === dir, so subtracting dir*closeQ shrinks the magnitude toward 0.
    writePosition({ ...t, size: t.size - dir * closeQ, equity: t.equity - ret });
    if (ret > 0) {
      applyCashDelta(t.user_sub, ret, "ADL", String(marketId), `Auto-deleveraged ${closeQ} @ ${mark}`);
    }
    remaining -= closeQ;
  }
}

// ---------------------------------------------------------------------------
// Order placement + matching
// ---------------------------------------------------------------------------

function restingOpposite(marketId: number, incomingSide: "BUY" | "SELL"): Order[] {
  if (incomingSide === "BUY") {
    return db
      .prepare(
        `SELECT * FROM orders WHERE market_id = ? AND side = 'SELL' AND status = 'OPEN'
         ORDER BY price ASC, id ASC`
      )
      .all(marketId) as Order[];
  }
  return db
    .prepare(
      `SELECT * FROM orders WHERE market_id = ? AND side = 'BUY' AND status = 'OPEN'
       ORDER BY price DESC, id ASC`
    )
    .all(marketId) as Order[];
}

/** Apply one fill of `q` contracts at `price` to one order's owner position. */
function settleFill(order: Order, q: number, price: number): void {
  const dir: Dir = order.side === "BUY" ? 1 : -1;
  const pos = getPosition(order.user_sub, order.market_id);

  if (order.role === "OPEN") {
    // Consume a proportional slice of the reserved cash into position equity.
    const remainingQty = order.quantity - order.filled;
    const marginPart =
      q >= remainingQty ? order.reserved : Math.round((order.reserved * q) / remainingQty);
    order.reserved -= marginPart;

    if (!pos || pos.size === 0) {
      writePosition({ user_sub: order.user_sub, market_id: order.market_id, size: dir * q, entry: price, equity: marginPart });
    } else {
      // Same-direction add (opposite is rejected at placement).
      const newQty = Math.abs(pos.size) + q;
      const newEntry = Math.round((Math.abs(pos.size) * pos.entry + q * price) / newQty);
      writePosition({ ...pos, size: pos.size + dir * q, entry: newEntry, equity: pos.equity + marginPart });
    }
  } else {
    // CLOSE / reduce-only: release a proportional share of equity (already MTM'd to `price`).
    if (!pos || pos.size === 0) return;
    const mag = Math.abs(pos.size);
    const closeQ = Math.min(q, mag);
    const ret = Math.round((pos.equity * closeQ) / mag);
    writePosition({ ...pos, size: pos.size + dir * closeQ, equity: pos.equity - ret });
    if (ret > 0) {
      applyCashDelta(order.user_sub, ret, "CLOSE_PNL", String(order.market_id), `Closed ${closeQ} @ ${price}`);
    }
  }
}

export function placeOrder(userSub: string, input: PlaceOrderInput): PlaceOrderResult {
  const { marketId, side, role, type } = input;
  const quantity = input.quantity;
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new ExchangeError("Quantity must be a whole number ≥ 1.");
  }
  let price: number | null = null;
  if (type === "LIMIT") {
    if (input.price === undefined || !Number.isInteger(input.price) || input.price < RULES.MIN_PRICE) {
      throw new ExchangeError("Limit orders need a whole-number price ≥ 1 credit.");
    }
    price = input.price;
  }
  let leverage = 1;
  if (role === "OPEN") {
    leverage = input.leverage ?? 1;
    if (!Number.isInteger(leverage) || leverage < 1 || leverage > RULES.MAX_LEVERAGE) {
      throw new ExchangeError(`Leverage must be a whole number between 1 and ${RULES.MAX_LEVERAGE}.`);
    }
  }

  return db.transaction((): PlaceOrderResult => {
    const market = db.prepare("SELECT * FROM markets WHERE id = ?").get(marketId) as Market | undefined;
    if (!market) throw new ExchangeError("That market does not exist.");

    const pos = getPosition(userSub, marketId);
    const posDir = pos && pos.size !== 0 ? sign(pos.size) : 0;
    const orderDir: Dir = side === "BUY" ? 1 : -1;

    let reserved = 0;
    if (role === "OPEN") {
      if (posDir !== 0 && posDir !== orderDir) {
        throw new ExchangeError("You hold an opposite position here — close it before opening the other way.");
      }
      // Reserve margin at the order's price (LIMIT) or current mark (MARKET).
      const basis = type === "LIMIT" ? price! : market.mark_price;
      reserved = initialMargin(quantity, basis, leverage);
      if (getCash(userSub) < reserved) {
        throw new ExchangeError(`This needs ${reserved} cr of margin but you only have ${getCash(userSub)}.`);
      }
      applyCashDelta(userSub, -reserved, "ORDER_HOLD", null, `Margin for ${side} ${quantity} ${market.ticker} @${leverage}x`);
    } else {
      // CLOSE: must hold an opposite-direction position to reduce.
      if (posDir === 0 || posDir === orderDir) {
        throw new ExchangeError("Nothing to close in that direction.");
      }
      if (quantity > Math.abs(pos!.size)) {
        throw new ExchangeError(`You can close at most ${Math.abs(pos!.size)} contracts.`);
      }
    }

    const info = db
      .prepare(
        `INSERT INTO orders (market_id, user_sub, side, role, type, price, leverage, quantity, filled, status, reserved, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'OPEN', ?, ?)`
      )
      .run(marketId, userSub, side, role, type, price, leverage, quantity, reserved, Date.now());
    const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(Number(info.lastInsertRowid)) as Order;

    const fills: { price: number; quantity: number }[] = [];
    let liquidations = 0;
    let mark = market.mark_price;
    const book = restingOpposite(marketId, side);

    for (const maker of book) {
      const remaining = order.quantity - order.filled;
      if (remaining <= 0) break;
      if (maker.user_sub === userSub) continue; // no self-trade

      const execPrice = maker.price!;
      // Price band: never trade beyond ±PRICE_BAND of the current mark.
      const { lo, hi } = bandRange(mark);
      if (execPrice < lo || execPrice > hi) break;
      // Limit taker price check.
      if (type === "LIMIT") {
        if (side === "BUY" && execPrice > price!) break;
        if (side === "SELL" && execPrice < price!) break;
      }

      let qty = Math.min(remaining, maker.quantity - maker.filled);

      // Re-validate a CLOSE maker whose position may have been flattened by a prior
      // liquidation in this sweep.
      if (maker.role === "CLOSE") {
        const mp = getPosition(maker.user_sub, marketId);
        const makerDir: Dir = maker.side === "BUY" ? 1 : -1;
        if (!mp || mp.size === 0 || sign(mp.size) === makerDir) {
          db.prepare("UPDATE orders SET status = 'CANCELLED' WHERE id = ?").run(maker.id);
          continue;
        }
        qty = Math.min(qty, Math.abs(mp.size));
      }
      if (qty <= 0) continue;

      // 1) move the mark to the execution price and mark every position to it
      markToMarket(marketId, mark, execPrice);
      mark = execPrice;
      // 2) liquidate anyone underwater at the new mark
      liquidations += liquidationPass(marketId, mark);

      // 3) re-validate our own CLOSE order if we just got liquidated
      if (order.role === "CLOSE") {
        const op = getPosition(userSub, marketId);
        if (!op || op.size === 0 || sign(op.size) === orderDir) break;
        qty = Math.min(qty, Math.abs(op.size));
        if (qty <= 0) break;
      }

      // 4) settle the fill for both sides
      settleFill(maker, qty, execPrice);
      settleFill(order, qty, execPrice);

      order.filled += qty;
      maker.filled += qty;
      const makerStatus = maker.filled >= maker.quantity ? "FILLED" : "OPEN";
      db.prepare("UPDATE orders SET filled = ?, status = ?, reserved = ? WHERE id = ?").run(
        maker.filled,
        makerStatus,
        maker.reserved,
        maker.id
      );
      db.prepare(
        `INSERT INTO trades (market_id, price, quantity, buyer_sub, seller_sub, buy_order_id, sell_order_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        marketId,
        execPrice,
        qty,
        side === "BUY" ? userSub : maker.user_sub,
        side === "BUY" ? maker.user_sub : userSub,
        side === "BUY" ? order.id : maker.id,
        side === "BUY" ? maker.id : order.id,
        Date.now()
      );
      fills.push({ price: execPrice, quantity: qty });
    }

    db.prepare("UPDATE markets SET mark_price = ? WHERE id = ?").run(mark, marketId);

    // Finalise the incoming order.
    const remaining = order.quantity - order.filled;
    let status: Order["status"];
    if (remaining <= 0) {
      status = "FILLED";
    } else if (type === "MARKET") {
      status = "CANCELLED"; // market remainder doesn't rest
    } else {
      status = "OPEN"; // limit remainder rests on the book
    }
    // Refund any unused OPEN reservation (market remainder, or rounding dust on full fill).
    if (status !== "OPEN" && order.reserved > 0) {
      applyCashDelta(userSub, order.reserved, "ORDER_REFUND", null, `Unused margin for order #${order.id}`);
      order.reserved = 0;
    }
    db.prepare("UPDATE orders SET filled = ?, status = ?, reserved = ? WHERE id = ?").run(
      order.filled,
      status,
      order.reserved,
      order.id
    );

    const filledQty = order.filled;
    const avgPrice =
      filledQty > 0 ? Math.round(fills.reduce((s, f) => s + f.price * f.quantity, 0) / filledQty) : null;

    return {
      orderId: order.id,
      filled: filledQty,
      remaining: status === "OPEN" ? remaining : 0,
      status,
      avgPrice,
      trades: fills,
      liquidations,
    };
  })();
}

export function cancelOrder(userSub: string, orderId: number): void {
  db.transaction(() => {
    const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId) as Order | undefined;
    if (!order) throw new ExchangeError("Order not found.");
    if (order.user_sub !== userSub) throw new ExchangeError("That isn't your order.");
    if (order.status !== "OPEN") throw new ExchangeError("Order is no longer open.");
    if (order.reserved > 0) {
      applyCashDelta(userSub, order.reserved, "ORDER_REFUND", null, `Cancelled order #${order.id}`);
    }
    db.prepare("UPDATE orders SET status = 'CANCELLED', reserved = 0 WHERE id = ?").run(orderId);
  })();
}

/** Convenience for the "Close" button: a reduce-only MARKET order for the whole position. */
export function closePositionMarket(userSub: string, marketId: number): PlaceOrderResult {
  const pos = getPosition(userSub, marketId);
  if (!pos || pos.size === 0) throw new ExchangeError("You have no position to close.");
  return placeOrder(userSub, {
    marketId,
    side: pos.size > 0 ? "SELL" : "BUY", // opposite direction reduces
    role: "CLOSE",
    type: "MARKET",
    quantity: Math.abs(pos.size),
  });
}

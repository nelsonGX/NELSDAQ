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
  Side,
} from "./types";

export class ExchangeError extends Error {}

const HOUSE_SUB = "__NELSDAQ_HOUSE__";
const now = () => Date.now();

function sign(n: number): Dir {
  return n >= 0 ? 1 : -1;
}

function sideDir(side: Side): Dir {
  return side === "BUY" ? 1 : -1;
}

function opposite(side: Side): Side {
  return side === "BUY" ? "SELL" : "BUY";
}

function ensureHouse(): void {
  db.prepare(
    `INSERT OR IGNORE INTO users (sub, username, global_name, avatar, discord_id, created_at)
     VALUES (?, 'NELSDAQ', 'NELSDAQ House', NULL, NULL, ?)`
  ).run(HOUSE_SUB, now());
  db.prepare(
    "INSERT OR IGNORE INTO balances (user_sub, cash) VALUES (?, 0)"
  ).run(HOUSE_SUB);
}

function addFund(delta: number): void {
  db.prepare("UPDATE insurance_fund SET balance = MAX(0, balance + ?) WHERE id = 1").run(delta);
}

function getPosition(sub: string, marketId: number): Position | undefined {
  return db
    .prepare("SELECT * FROM positions WHERE user_sub = ? AND market_id = ?")
    .get(sub, marketId) as Position | undefined;
}

function writePosition(p: Position): void {
  if (p.size === 0 || p.equity <= 0) {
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
  ).run({
    ...p,
    entry: Math.max(RULES.MIN_PRICE, Math.round(p.entry)),
    equity: Math.round(p.equity),
  });
}

function openOrdersForPosition(userSub: string, marketId: number, side: Side): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(quantity - filled), 0) AS qty
       FROM orders
       WHERE user_sub = ? AND market_id = ? AND side = ? AND role = 'CLOSE' AND status = 'OPEN'`
    )
    .get(userSub, marketId, side) as { qty: number };
  return row.qty;
}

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
      "Ticker must be 1-10 characters, start with a letter, and use only A-Z / 0-9."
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
    ensureHouse();
    if (db.prepare("SELECT 1 FROM markets WHERE ticker = ?").get(ticker)) {
      throw new ExchangeError(`Ticker ${ticker} is already taken.`);
    }
    if (getCash(input.creatorSub) < RULES.LISTING_FEE) {
      throw new ExchangeError(`Creating a market costs ${RULES.LISTING_FEE} cr. Top up first.`);
    }
    applyCashDelta(
      input.creatorSub,
      -RULES.LISTING_FEE,
      "LISTING_FEE",
      ticker,
      `Created market ${ticker}`
    );
    addFund(RULES.LISTING_FEE);
    const info = db
      .prepare(
        `INSERT INTO markets (ticker, name, description, creator_sub, mark_price, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(ticker, name, input.description?.trim() || null, input.creatorSub, input.startPrice, now());
    return db.prepare("SELECT * FROM markets WHERE id = ?").get(Number(info.lastInsertRowid)) as Market;
  })();
}

function markToMarket(marketId: number, prevMark: number, newMark: number): void {
  if (newMark === prevMark) return;
  db.prepare(
    `UPDATE positions
       SET equity = equity + (CASE WHEN size > 0 THEN 1 ELSE -1 END) * (? - ?) * ABS(size)
     WHERE market_id = ?`
  ).run(newMark, prevMark, marketId);
}

function closePositionSlice(pos: Position, qty: number, price: number, reason: string): number {
  const closeQ = Math.min(qty, Math.abs(pos.size));
  if (closeQ <= 0) return 0;

  const released = Math.max(0, Math.round((pos.equity * closeQ) / Math.abs(pos.size)));
  const remainingSize = Math.abs(pos.size) - closeQ;
  const newSize = remainingSize === 0 ? 0 : sign(pos.size) * remainingSize;
  const newEquity = Math.max(0, pos.equity - released);

  writePosition({
    ...pos,
    size: newSize,
    entry: newSize === 0 ? 0 : pos.entry,
    equity: newSize === 0 ? 0 : newEquity,
  });

  if (released > 0 && pos.user_sub !== HOUSE_SUB) {
    applyCashDelta(pos.user_sub, released, reason, String(pos.market_id), `Closed ${closeQ} @ ${price}`);
  }
  return closeQ;
}

function addOpenPosition(
  userSub: string,
  marketId: number,
  side: Side,
  qty: number,
  price: number,
  margin: number
): void {
  const dir = sideDir(side);
  const pos = getPosition(userSub, marketId);

  if (!pos || pos.size === 0) {
    writePosition({ user_sub: userSub, market_id: marketId, size: dir * qty, entry: price, equity: margin });
    return;
  }
  if (sign(pos.size) !== dir) {
    throw new ExchangeError("Close your existing position before opening the other way.");
  }

  const oldQty = Math.abs(pos.size);
  const newQty = oldQty + qty;
  writePosition({
    ...pos,
    size: pos.size + dir * qty,
    entry: Math.round((oldQty * pos.entry + qty * price) / newQty),
    equity: pos.equity + margin,
  });
}

function applyOpenFill(userSub: string, marketId: number, side: Side, qty: number, price: number, leverage: number): void {
  const margin = initialMargin(qty, price, leverage);

  if (userSub !== HOUSE_SUB) {
    if (getCash(userSub) < margin) {
      throw new ExchangeError(`This fill needs ${margin} cr of margin but you only have ${getCash(userSub)}.`);
    }
    applyCashDelta(userSub, -margin, "ORDER_HOLD", null, `Margin for ${side} ${qty} @ ${price} (${leverage}x)`);
  }

  addOpenPosition(userSub, marketId, side, qty, price, margin);
}

function applyReservedOpenFill(order: Order, qty: number, price: number): number {
  const remainingQty = order.quantity - order.filled;
  if (remainingQty <= 0) return 0;
  const needed = initialMargin(qty, price, order.leverage);
  const reservedSlice =
    qty >= remainingQty ? order.reserved : Math.round((order.reserved * qty) / remainingQty);
  const margin = Math.min(order.reserved, Math.max(needed, reservedSlice));
  if (margin <= 0) return 0;
  order.reserved -= margin;
  addOpenPosition(order.user_sub, order.market_id, order.side, qty, price, margin);
  return qty;
}

function applyCloseFill(userSub: string, marketId: number, side: Side, qty: number, price: number): number {
  const pos = getPosition(userSub, marketId);
  const closeDir = sideDir(side);
  if (!pos || pos.size === 0 || sign(pos.size) === closeDir) return 0;
  return closePositionSlice(pos, qty, price, "CLOSE_PNL");
}

function applyHouseFill(marketId: number, side: Side, qty: number, price: number): void {
  const dir = sideDir(side);
  const pos = getPosition(HOUSE_SUB, marketId);

  if (!pos || pos.size === 0) {
    writePosition({
      user_sub: HOUSE_SUB,
      market_id: marketId,
      size: dir * qty,
      entry: price,
      equity: initialMargin(qty, price, 1),
    });
    return;
  }

  if (sign(pos.size) !== dir) {
    const closeQ = Math.min(qty, Math.abs(pos.size));
    closePositionSlice(pos, closeQ, price, "HOUSE_CLOSE");
    const left = qty - closeQ;
    if (left > 0) applyHouseFill(marketId, side, left, price);
    return;
  }

  const oldQty = Math.abs(pos.size);
  const newQty = oldQty + qty;
  writePosition({
    ...pos,
    size: pos.size + dir * qty,
    entry: Math.round((oldQty * pos.entry + qty * price) / newQty),
    equity: pos.equity + initialMargin(qty, price, 1),
  });
}

function settleParticipant(order: Order, qty: number, price: number): number {
  if (order.role === "OPEN") {
    return order.reserved > 0
      ? applyReservedOpenFill(order, qty, price)
      : (applyOpenFill(order.user_sub, order.market_id, order.side, qty, price, order.leverage), qty);
  }
  return applyCloseFill(order.user_sub, order.market_id, order.side, qty, price);
}

function liquidatePosition(pos: Position, mark: number): void {
  const qty = Math.abs(pos.size);
  const equity = pos.equity;
  writePosition({ ...pos, size: 0, entry: 0, equity: 0 });

  if (pos.user_sub !== HOUSE_SUB) {
    db.prepare(
      `INSERT INTO ledger (user_sub, type, amount, balance_after, ref, note, created_at)
       VALUES (?, 'LIQUIDATION', 0, ?, ?, ?, ?)`
    ).run(pos.user_sub, getCash(pos.user_sub), String(pos.market_id), `Liquidated ${qty} @ mark ${mark}`, now());
  }

  if (equity > 0) addFund(equity);
  if (pos.user_sub !== HOUSE_SUB) {
    applyHouseFill(pos.market_id, pos.size > 0 ? "BUY" : "SELL", qty, mark);
  }
}

function liquidationPass(marketId: number, mark: number): number {
  let count = 0;
  for (;;) {
    const victim = (db
      .prepare(
        `SELECT * FROM positions
         WHERE market_id = ? AND size <> 0
         ORDER BY CASE WHEN user_sub = ? THEN 1 ELSE 0 END, equity ASC`
      )
      .all(marketId, HOUSE_SUB) as Position[]).find(
      (p) => p.equity <= maintenanceMargin(Math.abs(p.size), mark)
    );
    if (!victim) return count;
    liquidatePosition(victim, mark);
    count++;
  }
}

function cleanInvalidCloseOrders(marketId: number): void {
  const orders = db
    .prepare("SELECT * FROM orders WHERE market_id = ? AND role = 'CLOSE' AND status = 'OPEN'")
    .all(marketId) as Order[];

  for (const order of orders) {
    const pos = getPosition(order.user_sub, marketId);
    const closeDir = sideDir(order.side);
    if (!pos || pos.size === 0 || sign(pos.size) === closeDir) {
      db.prepare("UPDATE orders SET status = 'CANCELLED' WHERE id = ?").run(order.id);
      continue;
    }
    const remaining = order.quantity - order.filled;
    if (remaining > Math.abs(pos.size)) {
      db.prepare("UPDATE orders SET quantity = filled + ? WHERE id = ?").run(Math.abs(pos.size), order.id);
    }
  }
}

function restingOpposite(marketId: number, incomingSide: Side): Order[] {
  const side = opposite(incomingSide);
  const order = incomingSide === "BUY" ? "price ASC, id ASC" : "price DESC, id ASC";
  return db
    .prepare(
      `SELECT * FROM orders
       WHERE market_id = ? AND side = ? AND status = 'OPEN'
       ORDER BY ${order}`
    )
    .all(marketId, side) as Order[];
}

function marketOrderPrice(mark: number, side: Side): number {
  const band = bandRange(mark);
  const move = Math.max(1, Math.round(mark * 0.01));
  return side === "BUY" ? Math.min(band.hi, mark + move) : Math.max(band.lo, mark - move);
}

function syntheticPrice(mark: number, side: Side, type: "LIMIT" | "MARKET", limit: number | null): number | null {
  const target =
    type === "MARKET"
      ? marketOrderPrice(mark, side)
      : limit != null && ((side === "BUY" && limit >= mark) || (side === "SELL" && limit <= mark))
        ? mark
        : null;
  if (target == null) return null;
  const { lo, hi } = bandRange(mark);
  if (target < lo || target > hi) return null;
  return target;
}

function reserveLimitMargin(userSub: string, market: Market, side: Side, qty: number, price: number, leverage: number): number {
  const reserved = initialMargin(qty, price, leverage);
  if (getCash(userSub) < reserved) {
    throw new ExchangeError(`This order needs ${reserved} cr of margin but you only have ${getCash(userSub)}.`);
  }
  applyCashDelta(userSub, -reserved, "ORDER_HOLD", null, `Reserved margin for ${side} ${qty} ${market.ticker} @ ${leverage}x`);
  return reserved;
}

export function placeOrder(userSub: string, input: PlaceOrderInput): PlaceOrderResult {
  const { marketId, side, role, type } = input;
  const quantity = input.quantity;

  if (side !== "BUY" && side !== "SELL") throw new ExchangeError("Choose buy/long or sell/short.");
  if (role !== "OPEN" && role !== "CLOSE") throw new ExchangeError("Choose open or close.");
  if (type !== "LIMIT" && type !== "MARKET") throw new ExchangeError("Choose market or limit.");
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new ExchangeError("Quantity must be a whole number >= 1.");
  }

  let price: number | null = null;
  if (type === "LIMIT") {
    if (input.price === undefined || !Number.isInteger(input.price) || input.price < RULES.MIN_PRICE) {
      throw new ExchangeError("Limit orders need a whole-number price >= 1 credit.");
    }
    price = input.price;
  }

  const leverage = role === "OPEN" ? input.leverage ?? 1 : 1;
  if (role === "OPEN" && (!Number.isInteger(leverage) || leverage < 1 || leverage > RULES.MAX_LEVERAGE)) {
    throw new ExchangeError(`Leverage must be a whole number between 1 and ${RULES.MAX_LEVERAGE}.`);
  }

  return db.transaction((): PlaceOrderResult => {
    ensureHouse();
    const market = db.prepare("SELECT * FROM markets WHERE id = ?").get(marketId) as Market | undefined;
    if (!market) throw new ExchangeError("That market does not exist.");

    const pos = getPosition(userSub, marketId);
    const posDir = pos && pos.size !== 0 ? sign(pos.size) : 0;
    const orderDir = sideDir(side);

    if (role === "OPEN" && posDir !== 0 && posDir !== orderDir) {
      throw new ExchangeError("You hold an opposite position here. Close it before opening the other way.");
    }

    if (role === "CLOSE") {
      if (posDir === 0 || posDir === orderDir) {
        throw new ExchangeError("Nothing to close in that direction.");
      }
      const alreadyClosing = openOrdersForPosition(userSub, marketId, side);
      const available = Math.abs(pos!.size) - alreadyClosing;
      if (quantity > available) {
        throw new ExchangeError(`You can close at most ${Math.max(0, available)} contracts.`);
      }
    }

    const orderInfo = db
      .prepare(
        `INSERT INTO orders (market_id, user_sub, side, role, type, price, leverage, quantity, filled, status, reserved, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'OPEN', 0, ?)`
      )
      .run(marketId, userSub, side, role, type, price, leverage, quantity, now());
    const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(Number(orderInfo.lastInsertRowid)) as Order;

    let mark = market.mark_price;
    let liquidations = 0;
    const fills: { price: number; quantity: number }[] = [];

    for (const maker of restingOpposite(marketId, side)) {
      const remaining = order.quantity - order.filled;
      if (remaining <= 0) break;
      if (maker.id === order.id || maker.user_sub === userSub) continue;

      const execPrice = maker.price;
      if (execPrice == null) continue;
      const { lo, hi } = bandRange(mark);
      if (execPrice < lo || execPrice > hi) break;
      if (type === "LIMIT" && price != null) {
        if (side === "BUY" && execPrice > price) break;
        if (side === "SELL" && execPrice < price) break;
      }

      const makerRemaining = maker.quantity - maker.filled;
      let qty = Math.min(remaining, makerRemaining);
      if (maker.role === "CLOSE") {
        const makerPos = getPosition(maker.user_sub, marketId);
        if (!makerPos || makerPos.size === 0 || sign(makerPos.size) === sideDir(maker.side)) {
          db.prepare("UPDATE orders SET status = 'CANCELLED' WHERE id = ?").run(maker.id);
          continue;
        }
        qty = Math.min(qty, Math.abs(makerPos.size));
      }
      if (qty <= 0) continue;

      markToMarket(marketId, mark, execPrice);
      mark = execPrice;
      liquidations += liquidationPass(marketId, mark);

      if (order.role === "CLOSE") {
        const orderPos = getPosition(userSub, marketId);
        if (!orderPos || orderPos.size === 0 || sign(orderPos.size) === orderDir) break;
        qty = Math.min(qty, Math.abs(orderPos.size));
      }
      if (qty <= 0) break;

      const makerFilled = settleParticipant(maker, qty, execPrice);
      const takerFilled = settleParticipant(order, makerFilled, execPrice);
      const fillQty = Math.min(makerFilled, takerFilled);
      if (fillQty <= 0) continue;

      maker.filled += fillQty;
      order.filled += fillQty;
      const makerStatus = maker.filled >= maker.quantity ? "FILLED" : "OPEN";
      if (makerStatus === "FILLED" && maker.reserved > 0) {
        applyCashDelta(maker.user_sub, maker.reserved, "ORDER_REFUND", null, `Unused margin for order #${maker.id}`);
        maker.reserved = 0;
      }
      db.prepare("UPDATE orders SET filled = ?, status = ? WHERE id = ?").run(
        maker.filled,
        makerStatus,
        maker.id
      );
      db.prepare("UPDATE orders SET reserved = ? WHERE id = ?").run(maker.reserved, maker.id);
      db.prepare(
        `INSERT INTO trades (market_id, price, quantity, buyer_sub, seller_sub, buy_order_id, sell_order_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        marketId,
        execPrice,
        fillQty,
        side === "BUY" ? userSub : maker.user_sub,
        side === "BUY" ? maker.user_sub : userSub,
        side === "BUY" ? order.id : maker.id,
        side === "BUY" ? maker.id : order.id,
        now()
      );
      fills.push({ price: execPrice, quantity: fillQty });
    }

    const remainingAfterBook = order.quantity - order.filled;
    const synthPrice = syntheticPrice(mark, side, type, price);
    if (remainingAfterBook > 0 && synthPrice != null) {
      markToMarket(marketId, mark, synthPrice);
      mark = synthPrice;
      liquidations += liquidationPass(marketId, mark);

      let fillQty = remainingAfterBook;
      if (role === "CLOSE") {
        fillQty = applyCloseFill(userSub, marketId, side, fillQty, synthPrice);
        applyHouseFill(marketId, opposite(side), fillQty, synthPrice);
      } else {
        applyOpenFill(userSub, marketId, side, fillQty, synthPrice, leverage);
        applyHouseFill(marketId, opposite(side), fillQty, synthPrice);
      }

      if (fillQty > 0) {
        order.filled += fillQty;
        db.prepare(
          `INSERT INTO trades (market_id, price, quantity, buyer_sub, seller_sub, buy_order_id, sell_order_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          marketId,
          synthPrice,
          fillQty,
          side === "BUY" ? userSub : HOUSE_SUB,
          side === "BUY" ? HOUSE_SUB : userSub,
          side === "BUY" ? order.id : 0,
          side === "BUY" ? 0 : order.id,
          now()
        );
        fills.push({ price: synthPrice, quantity: fillQty });
      }
    }

    let reserved = 0;
    let status: Order["status"];
    const remaining = order.quantity - order.filled;
    if (remaining <= 0) {
      status = "FILLED";
    } else if (type === "MARKET") {
      status = "CANCELLED";
    } else {
      status = "OPEN";
      if (role === "OPEN" && price != null) {
        reserved = reserveLimitMargin(userSub, market, side, remaining, price, leverage);
      }
    }

    db.prepare("UPDATE orders SET filled = ?, status = ?, reserved = ? WHERE id = ?").run(
      order.filled,
      status,
      reserved,
      order.id
    );
    db.prepare("UPDATE markets SET mark_price = ? WHERE id = ?").run(mark, marketId);
    cleanInvalidCloseOrders(marketId);

    const filledQty = order.filled;
    const avgPrice =
      filledQty > 0 ? Math.round(fills.reduce((sum, fill) => sum + fill.price * fill.quantity, 0) / filledQty) : null;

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
    if (order.user_sub !== userSub) throw new ExchangeError("That is not your order.");
    if (order.status !== "OPEN") throw new ExchangeError("Order is no longer open.");
    if (order.reserved > 0) {
      applyCashDelta(userSub, order.reserved, "ORDER_REFUND", null, `Cancelled order #${order.id}`);
    }
    db.prepare("UPDATE orders SET status = 'CANCELLED', reserved = 0 WHERE id = ?").run(orderId);
  })();
}

export function closePositionMarket(userSub: string, marketId: number): PlaceOrderResult {
  const pos = getPosition(userSub, marketId);
  if (!pos || pos.size === 0) throw new ExchangeError("You have no position to close.");
  return placeOrder(userSub, {
    marketId,
    side: pos.size > 0 ? "SELL" : "BUY",
    role: "CLOSE",
    type: "MARKET",
    quantity: Math.abs(pos.size),
  });
}

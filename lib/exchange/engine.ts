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
const LP_LEVERAGE = 5;
const LP_ORDER_SIZE = 1;
const LP_SPREAD = 0.01;
const now = () => Date.now();

export interface LpPoolView {
  userShares: number;
  totalShares: number;
  freeCash: number;
  reserved: number;
  equity: number;
  poolValue: number;
  withdrawable: number;
}

function emptyPlaceOrderResult(): PlaceOrderResult {
  return {
    orderId: 0,
    filled: 0,
    remaining: 0,
    status: "CANCELLED",
    avgPrice: null,
    trades: [],
    liquidations: 0,
  };
}

function combinePlaceOrderResults(first: PlaceOrderResult, second: PlaceOrderResult): PlaceOrderResult {
  const trades = [...first.trades, ...second.trades];
  const filled = first.filled + second.filled;
  const avgPrice =
    filled > 0 ? Math.round(trades.reduce((sum, fill) => sum + fill.price * fill.quantity, 0) / filled) : null;

  return {
    orderId: second.orderId || first.orderId,
    filled,
    remaining: first.remaining + second.remaining,
    status: second.remaining > 0 || first.remaining > 0 ? "OPEN" : filled > 0 ? "FILLED" : "CANCELLED",
    avgPrice,
    trades,
    liquidations: first.liquidations + second.liquidations,
  };
}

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

function getLpShares(userSub: string): number {
  const row = db.prepare("SELECT shares FROM lp_shares WHERE user_sub = ?").get(userSub) as
    | { shares: number }
    | undefined;
  return row?.shares ?? 0;
}

function getTotalLpShares(): number {
  return (
    (db.prepare("SELECT COALESCE(SUM(shares), 0) AS shares FROM lp_shares").get() as { shares: number }).shares ?? 0
  );
}

function setLpShares(userSub: string, shares: number): void {
  const t = now();
  if (shares <= 0) {
    db.prepare("DELETE FROM lp_shares WHERE user_sub = ?").run(userSub);
    return;
  }
  db.prepare(
    `INSERT INTO lp_shares (user_sub, shares, created_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_sub) DO UPDATE SET shares = excluded.shares, updated_at = excluded.updated_at`
  ).run(userSub, Math.round(shares), t, t);
}

function getHouseReserved(): number {
  return (
    (
      db.prepare("SELECT COALESCE(SUM(reserved), 0) AS reserved FROM orders WHERE user_sub = ? AND status = 'OPEN'").get(
        HOUSE_SUB
      ) as { reserved: number }
    ).reserved ?? 0
  );
}

function getHouseEquity(): number {
  return (
    (
      db.prepare("SELECT COALESCE(SUM(equity), 0) AS equity FROM positions WHERE user_sub = ?").get(HOUSE_SUB) as {
        equity: number;
      }
    ).equity ?? 0
  );
}

export function getLpPoolView(userSub: string): LpPoolView {
  ensureHouse();
  const freeCash = getCash(HOUSE_SUB);
  const reserved = getHouseReserved();
  const equity = getHouseEquity();
  const poolValue = freeCash + reserved + equity;
  return {
    userShares: getLpShares(userSub),
    totalShares: getTotalLpShares(),
    freeCash,
    reserved,
    equity,
    poolValue,
    withdrawable: freeCash,
  };
}

function addFund(delta: number): void {
  db.prepare("UPDATE insurance_fund SET balance = MAX(0, balance + ?) WHERE id = 1").run(delta);
}

function getFund(): number {
  return (db.prepare("SELECT balance FROM insurance_fund WHERE id = 1").get() as { balance: number })
    .balance;
}

function spendFund(amount: number): number {
  const covered = Math.min(amount, getFund());
  if (covered > 0) {
    db.prepare("UPDATE insurance_fund SET balance = balance - ? WHERE id = 1").run(covered);
  }
  return covered;
}

function transferFundToLp(amount: number, ref: string): void {
  const transfer = Math.min(amount, getFund());
  if (transfer <= 0) return;
  addFund(-transfer);
  applyCashDelta(HOUSE_SUB, transfer, "LP_FUNDING", ref, "Liquidity provider bankroll");
}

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
  if (p.equity <= 0) throw new ExchangeError("Position equity must stay positive unless liquidated.");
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
    const market = db.prepare("SELECT * FROM markets WHERE id = ?").get(Number(info.lastInsertRowid)) as Market;
    refreshLiquidityProvider(market.id, RULES.LISTING_FEE);
    return market;
  })();
}

function cancelCloseOrdersForPosition(userSub: string, marketId: number): void {
  db.prepare(
    "UPDATE orders SET status = 'CANCELLED' WHERE user_sub = ? AND market_id = ? AND role = 'CLOSE' AND status = 'OPEN'"
  ).run(userSub, marketId);
}

function liquidatePosition(pos: Position, equity: number): void {
  db.prepare("DELETE FROM positions WHERE user_sub = ? AND market_id = ?").run(pos.user_sub, pos.market_id);
  cancelCloseOrdersForPosition(pos.user_sub, pos.market_id);
  if (equity > 0) addFund(Math.round(equity));
}

type LiquidatedExposure = { dir: Dir; qty: number };
type LiquidationSurvivor = { pos: Position; equity: number; maintenance: number; profitable: boolean };

function autoDeleverageSurvivor(survivor: LiquidationSurvivor, qty: number, price: number): number {
  const closeQ = Math.min(qty, Math.abs(survivor.pos.size));
  if (closeQ <= 0) return 0;

  const oldQty = Math.abs(survivor.pos.size);
  const remainingQty = oldQty - closeQ;
  const proportionalRelease = Math.max(0, Math.floor((survivor.equity * closeQ) / oldQty));
  const released =
    remainingQty === 0
      ? Math.max(0, Math.round(survivor.equity))
      : Math.min(
          proportionalRelease,
          Math.max(0, survivor.equity - maintenanceMargin(remainingQty, price) - 1)
        );

  if (released > 0) {
    applyCashDelta(
      survivor.pos.user_sub,
      released,
      "LIQUIDATION_ADL",
      String(survivor.pos.market_id),
      `Auto-deleveraged ${closeQ} @ ${price}`
    );
  }

  survivor.equity = Math.max(0, survivor.equity - released);
  survivor.pos = {
    ...survivor.pos,
    size: remainingQty === 0 ? 0 : sign(survivor.pos.size) * remainingQty,
    equity: remainingQty === 0 ? 0 : survivor.equity,
  };
  if (remainingQty === 0) cancelCloseOrdersForPosition(survivor.pos.user_sub, survivor.pos.market_id);
  return closeQ;
}

function autoDeleverageOpposite(
  survivors: LiquidationSurvivor[],
  liquidated: LiquidatedExposure[],
  price: number
): void {
  for (const liq of liquidated) {
    let remaining = liq.qty;
    for (const survivor of survivors) {
      if (remaining <= 0) break;
      if (survivor.pos.size === 0 || sign(survivor.pos.size) !== -liq.dir) continue;
      remaining -= autoDeleverageSurvivor(survivor, remaining, price);
    }
  }
}

function applyHaircut(
  survivors: LiquidationSurvivor[],
  amount: number,
  onlyProfitable: boolean
): number {
  let remaining = amount;
  for (const s of survivors) {
    if (remaining <= 0) break;
    if (onlyProfitable && !s.profitable) continue;
    const capacity = Math.max(0, Math.floor(s.equity - s.maintenance - 1));
    const take = Math.min(capacity, remaining);
    s.equity -= take;
    remaining -= take;
  }
  return remaining;
}

function applyMarkMoveAndLiquidations(
  marketId: number,
  prevMark: number,
  newMark: number,
  protectedSubs = new Set<string>()
): number {
  if (newMark === prevMark) return liquidateBreachedPositions(marketId, newMark, protectedSubs);
  const positions = db
    .prepare("SELECT * FROM positions WHERE market_id = ? AND size <> 0")
    .all(marketId) as Position[];

  const survivors: LiquidationSurvivor[] = [];
  const liquidated: LiquidatedExposure[] = [];
  let liquidations = 0;
  let deficit = 0;
  for (const pos of positions) {
    const qty = Math.abs(pos.size);
    const dir = sign(pos.size);
    const equity = Math.round(pos.equity + dir * (newMark - prevMark) * qty);
    const maintenance = maintenanceMargin(qty, newMark);

    if (equity <= 0) {
      liquidations += 1;
      liquidated.push({ dir, qty });
      liquidatePosition(pos, 0);
      deficit += -equity;
    } else if (equity <= maintenance && !protectedSubs.has(pos.user_sub)) {
      liquidations += 1;
      liquidated.push({ dir, qty });
      liquidatePosition(pos, Math.max(0, equity));
    } else {
      survivors.push({
        pos,
        equity,
        maintenance,
        profitable: dir * (newMark - prevMark) > 0,
      });
    }
  }

  if (deficit > 0) {
    deficit -= spendFund(deficit);
  }
  if (deficit > 0) {
    deficit = applyHaircut(survivors, deficit, true);
  }
  if (deficit > 0) {
    deficit = applyHaircut(survivors, deficit, false);
  }
  if (deficit > 0) {
    for (const survivor of survivors.splice(0)) {
      liquidations += 1;
      liquidatePosition(survivor.pos, Math.max(0, survivor.equity));
    }
    deficit -= spendFund(deficit);
  }

  autoDeleverageOpposite(survivors, liquidated, newMark);

  for (const survivor of survivors) {
    writePosition({
      ...survivor.pos,
      equity: survivor.equity,
    });
  }

  return liquidations;
}

function liquidateBreachedPositions(marketId: number, mark: number, protectedSubs = new Set<string>()): number {
  const positions = db
    .prepare("SELECT * FROM positions WHERE market_id = ? AND size <> 0")
    .all(marketId) as Position[];

  let liquidations = 0;
  let deficit = 0;
  const survivors: LiquidationSurvivor[] = [];
  const liquidated: LiquidatedExposure[] = [];
  for (const pos of positions) {
    const qty = Math.abs(pos.size);
    const dir = sign(pos.size);
    if (protectedSubs.has(pos.user_sub)) {
      survivors.push({
        pos,
        equity: pos.equity,
        maintenance: maintenanceMargin(qty, mark),
        profitable: false,
      });
      continue;
    }
    if (pos.equity <= maintenanceMargin(qty, mark)) {
      liquidations += 1;
      liquidated.push({ dir, qty });
      liquidatePosition(pos, Math.max(0, pos.equity));
      if (pos.equity < 0) deficit += -pos.equity;
    } else {
      survivors.push({
        pos,
        equity: pos.equity,
        maintenance: maintenanceMargin(qty, mark),
        profitable: false,
      });
    }
  }
  if (deficit > 0) {
    deficit -= spendFund(deficit);
  }
  autoDeleverageOpposite(survivors, liquidated, mark);
  for (const survivor of survivors) {
    writePosition({
      ...survivor.pos,
      equity: survivor.equity,
    });
  }
  return liquidations;
}

function closePositionSlice(pos: Position, qty: number, price: number, reason: string): number {
  const closeQ = Math.min(qty, Math.abs(pos.size));
  if (closeQ <= 0) return 0;

  const remainingSize = Math.abs(pos.size) - closeQ;
  const proportionalRelease = Math.max(0, Math.floor((pos.equity * closeQ) / Math.abs(pos.size)));
  const released =
    remainingSize === 0
      ? Math.max(0, Math.round(pos.equity))
      : Math.max(0, Math.min(proportionalRelease, pos.equity - 1));
  const newSize = remainingSize === 0 ? 0 : sign(pos.size) * remainingSize;
  const newEquity = Math.max(0, pos.equity - released);

  writePosition({
    ...pos,
    size: newSize,
    entry: newSize === 0 ? 0 : pos.entry,
    equity: newSize === 0 ? 0 : newEquity,
  });

  if (released > 0) {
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

  if (getCash(userSub) < margin) {
    throw new ExchangeError(`This fill needs ${margin} cr of margin but you only have ${getCash(userSub)}.`);
  }
  applyCashDelta(userSub, -margin, "ORDER_HOLD", null, `Margin for ${side} ${qty} @ ${price} (${leverage}x)`);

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

function settleParticipant(order: Order, qty: number, price: number): number {
  if (order.role === "OPEN") {
    return order.reserved > 0
      ? applyReservedOpenFill(order, qty, price)
      : (applyOpenFill(order.user_sub, order.market_id, order.side, qty, price, order.leverage), qty);
  }
  return applyCloseFill(order.user_sub, order.market_id, order.side, qty, price);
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

function bestUserPrice(marketId: number, side: Side): number | null {
  const order = side === "BUY" ? "price DESC" : "price ASC";
  const row = db
    .prepare(
      `SELECT price FROM orders
       WHERE market_id = ? AND side = ? AND status = 'OPEN' AND user_sub <> ? AND price IS NOT NULL
       ORDER BY ${order} LIMIT 1`
    )
    .get(marketId, side, HOUSE_SUB) as { price: number } | undefined;
  return row?.price ?? null;
}

function crossesRestingOrder(side: Side, type: "LIMIT" | "MARKET", limit: number | null, maker: Order): boolean {
  if (maker.price == null) return false;
  if (type === "MARKET") return true;
  if (limit == null) return false;
  return side === "BUY" ? maker.price <= limit : maker.price >= limit;
}

function reserveLimitMargin(userSub: string, market: Market, side: Side, qty: number, price: number, leverage: number): number {
  const reserved = initialMargin(qty, price, leverage);
  if (getCash(userSub) < reserved) {
    throw new ExchangeError(`This order needs ${reserved} cr of margin but you only have ${getCash(userSub)}.`);
  }
  applyCashDelta(userSub, -reserved, "ORDER_HOLD", null, `Reserved margin for ${side} ${qty} ${market.ticker} @ ${leverage}x`);
  return reserved;
}

function cancelLiquidityProviderOrders(marketId: number): void {
  const orders = db
    .prepare("SELECT * FROM orders WHERE market_id = ? AND user_sub = ? AND status = 'OPEN'")
    .all(marketId, HOUSE_SUB) as Order[];

  for (const order of orders) {
    if (order.reserved > 0) {
      applyCashDelta(HOUSE_SUB, order.reserved, "ORDER_REFUND", null, `LP quote refresh #${order.id}`);
    }
    db.prepare("UPDATE orders SET status = 'CANCELLED', reserved = 0 WHERE id = ?").run(order.id);
  }
}

function lpQuoteRole(marketId: number, side: Side): { role: "OPEN" | "CLOSE"; maxQty: number } {
  const pos = getPosition(HOUSE_SUB, marketId);
  if (pos && pos.size !== 0 && sign(pos.size) !== sideDir(side)) {
    return { role: "CLOSE", maxQty: Math.abs(pos.size) };
  }
  return { role: "OPEN", maxQty: Number.MAX_SAFE_INTEGER };
}

function insertLiquidityProviderQuote(market: Market, side: Side, price: number): void {
  const { role, maxQty } = lpQuoteRole(market.id, side);
  const quantity = Math.min(LP_ORDER_SIZE, maxQty);
  if (quantity <= 0) return;

  let reserved = 0;
  if (role === "OPEN") {
    const margin = initialMargin(quantity, price, LP_LEVERAGE);
    if (getCash(HOUSE_SUB) < margin) return;
    reserved = reserveLimitMargin(HOUSE_SUB, market, side, quantity, price, LP_LEVERAGE);
  }

  db.prepare(
    `INSERT INTO orders (market_id, user_sub, side, role, type, price, leverage, quantity, filled, status, reserved, created_at)
     VALUES (?, ?, ?, ?, 'LIMIT', ?, ?, ?, 0, 'OPEN', ?, ?)`
  ).run(market.id, HOUSE_SUB, side, role, price, LP_LEVERAGE, quantity, reserved, now());
}

function refreshLiquidityProvider(marketId: number, funding = 0): void {
  ensureHouse();
  const fundingRef = `LP:${marketId}`;
  const alreadyFunded = db
    .prepare("SELECT 1 FROM ledger WHERE user_sub = ? AND type = 'LP_FUNDING' AND ref = ? LIMIT 1")
    .get(HOUSE_SUB, fundingRef);
  if (funding > 0 && !alreadyFunded) transferFundToLp(funding, fundingRef);

  const market = db.prepare("SELECT * FROM markets WHERE id = ?").get(marketId) as Market | undefined;
  if (!market) return;

  cancelLiquidityProviderOrders(marketId);

  const { lo, hi } = bandRange(market.mark_price);
  const bestBid = bestUserPrice(marketId, "BUY");
  const bestAsk = bestUserPrice(marketId, "SELL");
  let bid = Math.max(lo, Math.floor(market.mark_price * (1 - LP_SPREAD)));
  let ask = Math.min(hi, Math.ceil(market.mark_price * (1 + LP_SPREAD)));

  if (bestAsk != null) bid = Math.min(bid, bestAsk - 1);
  if (bestBid != null) ask = Math.max(ask, bestBid + 1);

  if (bid >= RULES.MIN_PRICE && bid >= lo && bid <= hi) {
    insertLiquidityProviderQuote(market, "BUY", bid);
  }
  if (ask >= RULES.MIN_PRICE && ask >= lo && ask <= hi) {
    insertLiquidityProviderQuote(market, "SELL", ask);
  }
}

export function ensureLiquidityProvider(marketId?: number): void {
  db.transaction(() => {
    ensureHouse();
    const markets =
      marketId == null
        ? (db.prepare("SELECT * FROM markets ORDER BY id").all() as Market[])
        : (db.prepare("SELECT * FROM markets WHERE id = ?").all(marketId) as Market[]);

    for (const market of markets) {
      const quote = db
        .prepare("SELECT 1 FROM orders WHERE market_id = ? AND user_sub = ? AND status = 'OPEN' LIMIT 1")
        .get(market.id, HOUSE_SUB);
      if (quote) continue;
      refreshLiquidityProvider(market.id, RULES.LISTING_FEE);
    }
  })();
}

export function depositLp(userSub: string, amount: number): LpPoolView {
  if (!Number.isInteger(amount) || amount < 1) {
    throw new ExchangeError("Enter a whole number of credits to deposit.");
  }

  return db.transaction((): LpPoolView => {
    ensureHouse();
    applyCashDelta(userSub, -amount, "LP_DEPOSIT", null, "Deposited to liquidity provider");
    applyCashDelta(HOUSE_SUB, amount, "LP_DEPOSIT", userSub, "User liquidity deposit");
    setLpShares(userSub, getLpShares(userSub) + amount);
    ensureLiquidityProvider();
    return getLpPoolView(userSub);
  })();
}

export function withdrawLp(userSub: string, amount: number): LpPoolView {
  if (!Number.isInteger(amount) || amount < 1) {
    throw new ExchangeError("Enter a whole number of credits to withdraw.");
  }

  return db.transaction((): LpPoolView => {
    ensureHouse();
    ensureLiquidityProvider();
    const markets = db.prepare("SELECT id FROM markets ORDER BY id").all() as { id: number }[];
    for (const market of markets) cancelLiquidityProviderOrders(market.id);

    const shares = getLpShares(userSub);
    if (amount > shares) {
      ensureLiquidityProvider();
      throw new ExchangeError(`You can withdraw at most ${shares.toLocaleString()} LP credits.`);
    }
    const freeCash = getCash(HOUSE_SUB);
    if (amount > freeCash) {
      ensureLiquidityProvider();
      throw new ExchangeError(
        `Only ${freeCash.toLocaleString()} LP credits are withdrawable right now; the rest is backing positions.`
      );
    }

    applyCashDelta(HOUSE_SUB, -amount, "LP_WITHDRAW", userSub, "User liquidity withdrawal");
    applyCashDelta(userSub, amount, "LP_WITHDRAW", null, "Withdrew from liquidity provider");
    setLpShares(userSub, shares - amount);
    ensureLiquidityProvider();
    return getLpPoolView(userSub);
  })();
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
    const fills: { price: number; quantity: number }[] = [];
    let liquidations = 0;

    for (const maker of restingOpposite(marketId, side)) {
      const remaining = order.quantity - order.filled;
      if (remaining <= 0) break;
      if (maker.id === order.id) continue;

      const execPrice = maker.price;
      if (execPrice == null) continue;
      const { lo, hi } = bandRange(mark);
      if (execPrice < lo || execPrice > hi) break;
      if (type === "LIMIT" && price != null) {
        if (side === "BUY" && execPrice > price) break;
        if (side === "SELL" && execPrice < price) break;
      }
      if (!crossesRestingOrder(side, type, price, maker)) break;
      if (maker.user_sub === userSub) {
        throw new ExchangeError("This order would trade against your own resting order. Cancel it first.");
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

      if (order.role === "CLOSE") {
        const orderPos = getPosition(userSub, marketId);
        if (!orderPos || orderPos.size === 0 || sign(orderPos.size) === orderDir) break;
        qty = Math.min(qty, Math.abs(orderPos.size));
      }
      if (qty <= 0) break;

      liquidations += applyMarkMoveAndLiquidations(
        marketId,
        mark,
        execPrice,
        new Set([maker.user_sub, userSub])
      );
      mark = execPrice;

      if (maker.role === "CLOSE") {
        const makerPos = getPosition(maker.user_sub, marketId);
        if (!makerPos || makerPos.size === 0 || sign(makerPos.size) === sideDir(maker.side)) {
          db.prepare("UPDATE orders SET status = 'CANCELLED' WHERE id = ?").run(maker.id);
          continue;
        }
        qty = Math.min(qty, Math.abs(makerPos.size));
      }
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
      liquidations += liquidateBreachedPositions(marketId, mark);

      maker.filled += fillQty;
      order.filled += fillQty;
      const makerStatus = maker.filled >= maker.quantity ? "FILLED" : "OPEN";
      if (makerStatus === "FILLED" && maker.reserved > 0) {
        applyCashDelta(maker.user_sub, maker.reserved, "ORDER_REFUND", null, `Unused margin for order #${maker.id}`);
        maker.reserved = 0;
      }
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
        fillQty,
        side === "BUY" ? userSub : maker.user_sub,
        side === "BUY" ? maker.user_sub : userSub,
        side === "BUY" ? order.id : maker.id,
        side === "BUY" ? maker.id : order.id,
        now()
      );
      fills.push({ price: execPrice, quantity: fillQty });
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
    refreshLiquidityProvider(marketId);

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

export function placeNetOrder(userSub: string, input: Omit<PlaceOrderInput, "role">): PlaceOrderResult {
  const { marketId, side, quantity } = input;

  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new ExchangeError("Quantity must be a whole number >= 1.");
  }

  return db.transaction((): PlaceOrderResult => {
    ensureHouse();
    const pos = getPosition(userSub, marketId);
    const posDir = pos && pos.size !== 0 ? sign(pos.size) : 0;
    const orderDir = sideDir(side);

    if (posDir === 0 || posDir === orderDir) {
      return placeOrder(userSub, { ...input, role: "OPEN" });
    }

    const closeQty = Math.min(quantity, Math.abs(pos!.size));
    const openQty = quantity - closeQty;
    const closeResult =
      closeQty > 0
        ? placeOrder(userSub, {
            ...input,
            role: "CLOSE",
            quantity: closeQty,
            leverage: undefined,
          })
        : emptyPlaceOrderResult();

    if (openQty <= 0 || closeResult.filled < closeQty) {
      return closeResult;
    }

    const openResult = placeOrder(userSub, {
      ...input,
      role: "OPEN",
      quantity: openQty,
    });

    return combinePlaceOrderResults(closeResult, openResult);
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
    refreshLiquidityProvider(order.market_id);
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

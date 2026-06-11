import "server-only";
import { db } from "@/lib/db";
import { ensureLiquidityProvider } from "./engine";
import { liquidationPrice, RULES, unrealizedPnl, type Dir } from "./rules";
import type { Market, Order, Trade } from "./types";

export interface MarketSummary extends Market {
  open_interest: number; // user long OI, excluding the internal liquidity provider
  change_24h: number | null; // mark − price 24h ago
}

export function listMarkets(): MarketSummary[] {
  ensureLiquidityProvider();
  const dayAgo = Date.now() - 86_400_000;
  return db
    .prepare(
      `SELECT m.*,
        COALESCE((SELECT SUM(size) FROM positions p WHERE p.market_id = m.id AND p.size > 0 AND p.user_sub <> '__NELSDAQ_HOUSE__'), 0) AS open_interest,
        (m.mark_price - (
           SELECT t.price FROM trades t WHERE t.market_id = m.id AND t.created_at >= ?
           ORDER BY t.id ASC LIMIT 1
        )) AS change_24h
       FROM markets m
       ORDER BY m.ticker ASC`
    )
    .all(dayAgo) as MarketSummary[];
}

export function getMarketByTicker(ticker: string): Market | undefined {
  const market = db.prepare("SELECT * FROM markets WHERE ticker = ?").get(ticker.toUpperCase()) as
    | Market
    | undefined;
  if (market) ensureLiquidityProvider(market.id);
  return market;
}

export interface BookLevel {
  price: number;
  quantity: number;
  orders: number;
}

/** Aggregated order book: bids high→low, asks low→high. */
export function getOrderBook(marketId: number): { bids: BookLevel[]; asks: BookLevel[] } {
  ensureLiquidityProvider(marketId);
  const level = (side: "BUY" | "SELL", dir: "DESC" | "ASC") =>
    db
      .prepare(
        `SELECT price, SUM(quantity - filled) AS quantity, COUNT(*) AS orders
         FROM orders WHERE market_id = ? AND side = ? AND status = 'OPEN'
         GROUP BY price HAVING quantity > 0 ORDER BY price ${dir}`
      )
      .all(marketId, side) as BookLevel[];
  return { bids: level("BUY", "DESC"), asks: level("SELL", "ASC") };
}

export function getRecentTrades(marketId: number, limit = 30): Trade[] {
  return db
    .prepare("SELECT * FROM trades WHERE market_id = ? ORDER BY id DESC LIMIT ?")
    .all(marketId, limit) as Trade[];
}

export interface TradePoint {
  t: number;
  p: number;
  q: number;
}

/** Most recent `limit` trades in chronological order, for the candle chart. */
export function getTradeSeries(marketId: number, limit = 1000): TradePoint[] {
  return db
    .prepare(
      `SELECT t, p, q FROM (
         SELECT id, created_at AS t, price AS p, quantity AS q
         FROM trades WHERE market_id = ? ORDER BY id DESC LIMIT ?
       ) ORDER BY id ASC`
    )
    .all(marketId, limit) as TradePoint[];
}

export interface PositionView {
  market_id: number;
  ticker: string;
  name: string;
  dir: Dir;
  size: number; // magnitude
  entry: number;
  mark: number;
  equity: number;
  upnl: number;
  liq_price: number | null;
  leverage: number; // effective: notional / equity
}

export function getUserPositions(userSub: string): PositionView[] {
  const rows = db
    .prepare(
      `SELECT p.market_id, p.size, p.entry, p.equity, m.ticker, m.name, m.mark_price
       FROM positions p JOIN markets m ON m.id = p.market_id
       WHERE p.user_sub = ? AND p.size <> 0
       ORDER BY m.ticker ASC`
    )
    .all(userSub) as {
    market_id: number;
    size: number;
    entry: number;
    equity: number;
    ticker: string;
    name: string;
    mark_price: number;
  }[];

  return rows.map((r) => {
    const dir: Dir = r.size >= 0 ? 1 : -1;
    const qty = Math.abs(r.size);
    const mark = r.mark_price;
    const upnl = unrealizedPnl(dir, qty, r.entry, mark);
    const notional = qty * mark;
    return {
      market_id: r.market_id,
      ticker: r.ticker,
      name: r.name,
      dir,
      size: qty,
      entry: r.entry,
      mark,
      equity: r.equity,
      upnl,
      liq_price: liquidationPrice(dir, qty, mark, r.equity),
      leverage: r.equity > 0 ? Math.max(1, Math.round(notional / r.equity)) : RULES.MAX_LEVERAGE,
    };
  });
}

export interface OpenOrderView extends Order {
  ticker: string;
}

export function getUserOpenOrders(userSub: string, marketId?: number): OpenOrderView[] {
  const base = `SELECT o.*, m.ticker FROM orders o JOIN markets m ON m.id = o.market_id
                WHERE o.user_sub = ? AND o.status = 'OPEN'`;
  if (marketId !== undefined) {
    return db.prepare(`${base} AND o.market_id = ? ORDER BY o.id DESC`).all(userSub, marketId) as OpenOrderView[];
  }
  return db.prepare(`${base} ORDER BY o.id DESC`).all(userSub) as OpenOrderView[];
}

export interface MarketStats {
  open_24h: number | null; // first trade price in the trailing 24h
  high_24h: number | null;
  low_24h: number | null;
  volume_24h: number; // contracts traded in the trailing 24h
  change_24h: number | null; // mark − open_24h
  open_interest: number; // user long OI, excluding the internal liquidity provider
}

/** Trailing-24h ticker stats for a single market's header. */
export function getMarketStats(marketId: number, markPrice: number): MarketStats {
  const dayAgo = Date.now() - 86_400_000;
  const row = db
    .prepare(
      `SELECT
         (SELECT t.price FROM trades t WHERE t.market_id = ? AND t.created_at >= ? ORDER BY t.id ASC LIMIT 1) AS open_24h,
         (SELECT MAX(t.price) FROM trades t WHERE t.market_id = ? AND t.created_at >= ?) AS high_24h,
         (SELECT MIN(t.price) FROM trades t WHERE t.market_id = ? AND t.created_at >= ?) AS low_24h,
         COALESCE((SELECT SUM(t.quantity) FROM trades t WHERE t.market_id = ? AND t.created_at >= ?), 0) AS volume_24h,
         COALESCE((SELECT SUM(p.size) FROM positions p WHERE p.market_id = ? AND p.size > 0 AND p.user_sub <> '__NELSDAQ_HOUSE__'), 0) AS open_interest`
    )
    .get(
      marketId, dayAgo,
      marketId, dayAgo,
      marketId, dayAgo,
      marketId, dayAgo,
      marketId
    ) as Omit<MarketStats, "change_24h">;

  return {
    ...row,
    change_24h: row.open_24h != null ? markPrice - row.open_24h : null,
  };
}

export function getCashBalance(userSub: string): number {
  const row = db.prepare("SELECT cash FROM balances WHERE user_sub = ?").get(userSub) as
    | { cash: number }
    | undefined;
  return row?.cash ?? 0;
}

export function getInsuranceFund(): number {
  return (db.prepare("SELECT balance FROM insurance_fund WHERE id = 1").get() as { balance: number })
    .balance;
}

export interface LedgerEntry {
  id: number;
  type: string;
  amount: number;
  balance_after: number;
  note: string | null;
  created_at: number;
}

export function getLedger(userSub: string, limit = 50): LedgerEntry[] {
  return db
    .prepare(
      "SELECT id, type, amount, balance_after, note, created_at FROM ledger WHERE user_sub = ? ORDER BY id DESC LIMIT ?"
    )
    .all(userSub, limit) as LedgerEntry[];
}

import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";

// All monetary amounts are integer credits where 1 credit = 1 TWD (matching the
// Friend Group Auth credit system). Prices are integer credits per share.

const DB_PATH = process.env.NELSDAQ_DB_PATH ?? path.join(process.cwd(), "data", "nelsdaq.db");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  sub          TEXT PRIMARY KEY,
  username     TEXT,
  global_name  TEXT,
  avatar       TEXT,
  discord_id   TEXT,
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id                TEXT PRIMARY KEY,
  user_sub          TEXT NOT NULL REFERENCES users(sub),
  access_token      TEXT NOT NULL,
  refresh_token     TEXT NOT NULL,
  access_expires_at INTEGER NOT NULL,
  created_at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_sub);

CREATE TABLE IF NOT EXISTS balances (
  user_sub TEXT PRIMARY KEY REFERENCES users(sub),
  cash     INTEGER NOT NULL DEFAULT 0
);
CREATE TRIGGER IF NOT EXISTS trg_balances_cash_nonnegative_insert
BEFORE INSERT ON balances
WHEN NEW.cash < 0
BEGIN
  SELECT RAISE(ABORT, 'balances.cash must be non-negative');
END;
CREATE TRIGGER IF NOT EXISTS trg_balances_cash_nonnegative_update
BEFORE UPDATE OF cash ON balances
WHEN NEW.cash < 0
BEGIN
  SELECT RAISE(ABORT, 'balances.cash must be non-negative');
END;

-- A perp market is just a ticker + a mark price. Nothing is minted to the creator.
CREATE TABLE IF NOT EXISTS markets (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ticker       TEXT UNIQUE NOT NULL,
  name         TEXT NOT NULL,
  description  TEXT,
  creator_sub  TEXT NOT NULL REFERENCES users(sub),
  mark_price   INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);

-- One netted, one-directional position per user per market.
-- size is signed (+ long / − short); equity is live collateral, marked-to-market
-- on every trade. entry is the average entry price (for PnL/display).
CREATE TABLE IF NOT EXISTS positions (
  user_sub  TEXT NOT NULL REFERENCES users(sub),
  market_id INTEGER NOT NULL REFERENCES markets(id),
  size      INTEGER NOT NULL,
  entry     INTEGER NOT NULL,
  equity    INTEGER NOT NULL,
  PRIMARY KEY (user_sub, market_id)
);
CREATE INDEX IF NOT EXISTS idx_positions_market ON positions(market_id);
CREATE TRIGGER IF NOT EXISTS trg_positions_valid_insert
BEFORE INSERT ON positions
WHEN NEW.size = 0 OR NEW.entry < 1 OR NEW.equity <= 0
BEGIN
  SELECT RAISE(ABORT, 'positions must have nonzero size, positive entry, and positive equity');
END;
CREATE TRIGGER IF NOT EXISTS trg_positions_valid_update
BEFORE UPDATE OF size, entry, equity ON positions
WHEN NEW.size = 0 OR NEW.entry < 1 OR NEW.equity <= 0
BEGIN
  SELECT RAISE(ABORT, 'positions must have nonzero size, positive entry, and positive equity');
END;

-- Single-row internal account that absorbs forfeited liquidation margin and covers
-- any bad-debt gaps. Kept ≥ 0 (residual gaps are socialised as a haircut instead).
CREATE TABLE IF NOT EXISTS insurance_fund (
  id      INTEGER PRIMARY KEY CHECK (id = 1),
  balance INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO insurance_fund (id, balance) VALUES (1, 0);
CREATE TRIGGER IF NOT EXISTS trg_insurance_fund_nonnegative_insert
BEFORE INSERT ON insurance_fund
WHEN NEW.balance < 0
BEGIN
  SELECT RAISE(ABORT, 'insurance_fund.balance must be non-negative');
END;
CREATE TRIGGER IF NOT EXISTS trg_insurance_fund_nonnegative_update
BEFORE UPDATE OF balance ON insurance_fund
WHEN NEW.balance < 0
BEGIN
  SELECT RAISE(ABORT, 'insurance_fund.balance must be non-negative');
END;

-- role OPEN posts margin (reserved); CLOSE is reduce-only. Resting orders are LIMIT.
CREATE TABLE IF NOT EXISTS orders (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  market_id   INTEGER NOT NULL REFERENCES markets(id),
  user_sub    TEXT NOT NULL REFERENCES users(sub),
  side        TEXT NOT NULL CHECK (side IN ('BUY','SELL')),
  role        TEXT NOT NULL CHECK (role IN ('OPEN','CLOSE')),
  type        TEXT NOT NULL CHECK (type IN ('LIMIT','MARKET')),
  price       INTEGER,
  leverage    INTEGER NOT NULL DEFAULT 1,
  quantity    INTEGER NOT NULL,
  filled      INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL CHECK (status IN ('OPEN','FILLED','CANCELLED')),
  reserved    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS trg_orders_valid_insert
BEFORE INSERT ON orders
WHEN NEW.quantity <= 0
  OR NEW.filled < 0
  OR NEW.filled > NEW.quantity
  OR NEW.reserved < 0
  OR NEW.leverage < 1
  OR (NEW.type = 'LIMIT' AND (NEW.price IS NULL OR NEW.price < 1))
  OR (NEW.type = 'MARKET' AND NEW.price IS NOT NULL)
  OR (NEW.status = 'OPEN' AND NEW.filled >= NEW.quantity)
  OR (NEW.status <> 'OPEN' AND NEW.reserved <> 0)
BEGIN
  SELECT RAISE(ABORT, 'invalid order state');
END;
CREATE TRIGGER IF NOT EXISTS trg_orders_valid_update
BEFORE UPDATE OF type, price, leverage, quantity, filled, status, reserved ON orders
WHEN NEW.quantity <= 0
  OR NEW.filled < 0
  OR NEW.filled > NEW.quantity
  OR NEW.reserved < 0
  OR NEW.leverage < 1
  OR (NEW.type = 'LIMIT' AND (NEW.price IS NULL OR NEW.price < 1))
  OR (NEW.type = 'MARKET' AND NEW.price IS NOT NULL)
  OR (NEW.status = 'OPEN' AND NEW.filled >= NEW.quantity)
  OR (NEW.status <> 'OPEN' AND NEW.reserved <> 0)
BEGIN
  SELECT RAISE(ABORT, 'invalid order state');
END;
-- Matching scans resting orders by market, side and price; id gives time priority.
CREATE INDEX IF NOT EXISTS idx_orders_book
  ON orders(market_id, side, status, price, id);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_sub, status);

CREATE TABLE IF NOT EXISTS trades (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  market_id     INTEGER NOT NULL REFERENCES markets(id),
  price         INTEGER NOT NULL,
  quantity      INTEGER NOT NULL,
  buyer_sub     TEXT NOT NULL,
  seller_sub    TEXT NOT NULL,
  buy_order_id  INTEGER NOT NULL,
  sell_order_id INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS trg_trades_valid_insert
BEFORE INSERT ON trades
WHEN NEW.price < 1
  OR NEW.quantity <= 0
  OR NEW.buyer_sub = NEW.seller_sub
  OR NEW.buy_order_id = NEW.sell_order_id
BEGIN
  SELECT RAISE(ABORT, 'invalid trade state');
END;
CREATE INDEX IF NOT EXISTS idx_trades_market ON trades(market_id, id);

-- Append-only audit trail of every cash movement. amount is signed (credit +, debit -).
CREATE TABLE IF NOT EXISTS ledger (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_sub      TEXT NOT NULL REFERENCES users(sub),
  type          TEXT NOT NULL,
  amount        INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  ref           TEXT,
  note          TEXT,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger(user_sub, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_unique_lp_funding
  ON ledger(user_sub, type, ref)
  WHERE type = 'LP_FUNDING' AND ref IS NOT NULL;

-- User deposits into the shared internal liquidity provider. Shares are a claim
-- on the provider account's free cash/positions, not an extra asset in totals.
CREATE TABLE IF NOT EXISTS lp_shares (
  user_sub   TEXT PRIMARY KEY REFERENCES users(sub),
  shares     INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS trg_lp_shares_nonnegative_insert
BEFORE INSERT ON lp_shares
WHEN NEW.shares < 0
BEGIN
  SELECT RAISE(ABORT, 'lp_shares.shares must be non-negative');
END;
CREATE TRIGGER IF NOT EXISTS trg_lp_shares_nonnegative_update
BEFORE UPDATE OF shares ON lp_shares
WHEN NEW.shares < 0
BEGIN
  SELECT RAISE(ABORT, 'lp_shares.shares must be non-negative');
END;

-- Top-ups and cash-outs. intent_id is the provider pay-intent id (top-up) or our
-- generated payout ref (cash-out). credited guards against double-applying value.
CREATE TABLE IF NOT EXISTS payments (
  intent_id  TEXT PRIMARY KEY,
  user_sub   TEXT NOT NULL REFERENCES users(sub),
  kind       TEXT NOT NULL CHECK (kind IN ('TOPUP','CASHOUT')),
  amount     INTEGER NOT NULL,
  ref        TEXT NOT NULL,
  status     TEXT NOT NULL,
  credited   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
`;

function init(): Database.Database {
  mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const database = new Database(DB_PATH);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  database.pragma("busy_timeout = 5000");
  database.exec(SCHEMA);
  return database;
}

// Reuse a single connection across dev hot-reloads.
const globalForDb = globalThis as unknown as { __nelsdaqDb?: Database.Database };

export const db: Database.Database = globalForDb.__nelsdaqDb ?? init();
if (process.env.NODE_ENV !== "production") globalForDb.__nelsdaqDb = db;

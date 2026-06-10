import "server-only";
import { db } from "@/lib/db";

export class LedgerError extends Error {}

export function getCash(sub: string): number {
  const row = db.prepare("SELECT cash FROM balances WHERE user_sub = ?").get(sub) as
    | { cash: number }
    | undefined;
  return row?.cash ?? 0;
}

/**
 * Apply a signed delta to a user's free cash and append a ledger entry, atomically
 * relative to the current transaction. Throws if it would make the balance negative.
 * Must be called inside a db.transaction() (or it commits on its own).
 */
export function applyCashDelta(
  sub: string,
  delta: number,
  type: string,
  ref: string | null,
  note: string | null
): number {
  const balance = getCash(sub) + delta;
  if (balance < 0) throw new LedgerError("Insufficient cash balance");
  db.prepare(
    `INSERT INTO balances (user_sub, cash) VALUES (?, ?)
     ON CONFLICT(user_sub) DO UPDATE SET cash = excluded.cash`
  ).run(sub, balance);
  db.prepare(
    `INSERT INTO ledger (user_sub, type, amount, balance_after, ref, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(sub, type, delta, balance, ref, note, Date.now());
  return balance;
}

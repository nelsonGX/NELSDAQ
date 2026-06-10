import "server-only";
import { db } from "@/lib/db";
import { applyCashDelta, getCash, LedgerError } from "@/lib/ledger";
import { reversePay, type PayVerification } from "@/lib/auth/pay";

interface PaymentRow {
  intent_id: string;
  user_sub: string;
  kind: "TOPUP" | "CASHOUT";
  amount: number;
  ref: string;
  status: string;
  credited: number;
}

export function recordPendingTopup(
  sub: string,
  intentId: string,
  amount: number,
  ref: string
): void {
  db.prepare(
    `INSERT INTO payments (intent_id, user_sub, kind, amount, ref, status, credited, created_at)
     VALUES (?, ?, 'TOPUP', ?, ?, 'PENDING', 0, ?)
     ON CONFLICT(intent_id) DO NOTHING`
  ).run(intentId, sub, amount, ref, Date.now());
}

export type TopupOutcome = "credited" | "already" | "not_paid" | "unknown";

/**
 * Credit a verified top-up to the user's cash, exactly once. The `credited` flag
 * is re-checked inside the (serialised) transaction, so repeated return-URL hits
 * or refreshes can't double-credit.
 */
export function applyVerifiedTopup(v: PayVerification): TopupOutcome {
  const row = db
    .prepare("SELECT * FROM payments WHERE intent_id = ?")
    .get(v.intent_id) as PaymentRow | undefined;
  if (!row || row.kind !== "TOPUP") return "unknown";

  if (!v.paid) {
    db.prepare("UPDATE payments SET status = ? WHERE intent_id = ?").run(
      v.status,
      v.intent_id
    );
    return "not_paid";
  }

  const tx = db.transaction((): TopupOutcome => {
    const fresh = db
      .prepare("SELECT credited FROM payments WHERE intent_id = ?")
      .get(v.intent_id) as { credited: number };
    if (fresh.credited) return "already";
    applyCashDelta(row.user_sub, row.amount, "TOPUP", row.ref, "Top-up");
    db.prepare(
      "UPDATE payments SET status = 'PAID', credited = 1 WHERE intent_id = ?"
    ).run(v.intent_id);
    return "credited";
  });
  return tx();
}

export class CashoutError extends Error {}

/**
 * Convert in-app cash back to group credits via reverse-pay. Cash is debited and
 * reserved first; if the payout fails (e.g. the app's funding balance is too low)
 * the debit is refunded.
 */
export async function processCashout(sub: string, amount: number): Promise<void> {
  if (!Number.isInteger(amount) || amount < 1) {
    throw new CashoutError("Enter a whole number of credits ≥ 1.");
  }
  const ref = `cashout-${sub}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // Reserve the funds atomically before calling out to the provider.
  try {
    db.transaction(() => {
      if (getCash(sub) < amount) {
        throw new CashoutError(`You only have ${getCash(sub)} credits available.`);
      }
      applyCashDelta(sub, -amount, "CASHOUT", ref, "Cash-out to group credits");
      db.prepare(
        `INSERT INTO payments (intent_id, user_sub, kind, amount, ref, status, credited, created_at)
         VALUES (?, ?, 'CASHOUT', ?, ?, 'PENDING', 1, ?)`
      ).run(ref, sub, amount, ref, Date.now());
    })();
  } catch (e) {
    if (e instanceof LedgerError) throw new CashoutError("Insufficient cash balance.");
    throw e;
  }

  try {
    const result = await reversePay({
      userId: sub,
      amount,
      ref,
      description: "NELSDAQ cash-out",
    });
    if (!result.paid && !result.duplicate) {
      throw new CashoutError("The payout did not complete. Please try again.");
    }
    db.prepare("UPDATE payments SET status = 'PAID' WHERE intent_id = ?").run(ref);
  } catch (e) {
    // Refund the reserved cash and mark the payout failed.
    db.transaction(() => {
      applyCashDelta(sub, amount, "CASHOUT_REFUND", ref, "Cash-out failed — refunded");
      db.prepare("UPDATE payments SET status = 'FAILED' WHERE intent_id = ?").run(ref);
    })();
    const code = (e as { code?: string }).code;
    if (code === "insufficient_funds") {
      throw new CashoutError(
        "The exchange's payout balance is too low right now — your credits were refunded. Try again later."
      );
    }
    if (e instanceof CashoutError) throw e;
    throw new CashoutError("Cash-out failed — your credits were refunded.");
  }
}

"use client";

import { useActionState } from "react";
import { cashoutAction, startTopupAction, type ActionState } from "@/app/actions";

const initial: ActionState = {};

export function TopupForm() {
  const [state, action, pending] = useActionState(startTopupAction, initial);
  return (
    <form action={action} className="space-y-3">
      <label className="block">
        <span className="field-label">Credits to add</span>
        <input
          name="amount"
          type="number"
          min={1}
          step={1}
          required
          placeholder="100"
          className="input tnum"
        />
      </label>
      <p className="text-xs text-faint">
        Spends your group credits 1:1. You&apos;ll be sent to the secure payment page.
      </p>
      <button disabled={pending} className="btn btn-primary w-full py-2.5">
        {pending ? "Redirecting…" : "Top up"}
      </button>
      {state.error && <p className="text-sm text-down">{state.error}</p>}
    </form>
  );
}

export function CashoutForm() {
  const [state, action, pending] = useActionState(cashoutAction, initial);
  return (
    <form action={action} className="space-y-3">
      <label className="block">
        <span className="field-label">Credits to cash out</span>
        <input
          name="amount"
          type="number"
          min={1}
          step={1}
          required
          placeholder="100"
          className="input tnum"
        />
      </label>
      <p className="text-xs text-faint">
        Converts NELSDAQ cash back to group credits 1:1.
      </p>
      <button disabled={pending} className="btn btn-ghost w-full py-2.5">
        {pending ? "Processing…" : "Cash out"}
      </button>
      {state.error && <p className="text-sm text-down">{state.error}</p>}
      {state.ok && <p className="text-sm text-up">{state.message}</p>}
    </form>
  );
}

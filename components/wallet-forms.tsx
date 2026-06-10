"use client";

import { useActionState } from "react";
import { cashoutAction, startTopupAction, type ActionState } from "@/app/actions";

const initial: ActionState = {};
const field = "mt-1 w-full rounded border border-white/15 bg-black/30 px-3 py-2 tnum";

export function TopupForm() {
  const [state, action, pending] = useActionState(startTopupAction, initial);
  return (
    <form action={action} className="space-y-3">
      <label className="block text-sm">
        <span className="text-zinc-400">Credits to add</span>
        <input name="amount" type="number" min={1} step={1} required placeholder="100" className={field} />
      </label>
      <p className="text-xs text-zinc-500">
        Spends your group credits 1:1. You&apos;ll be sent to the secure payment page.
      </p>
      <button
        disabled={pending}
        className="w-full rounded bg-emerald-600 py-2.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
      >
        {pending ? "Redirecting…" : "Top up"}
      </button>
      {state.error && <p className="text-sm text-rose-400">{state.error}</p>}
    </form>
  );
}

export function CashoutForm() {
  const [state, action, pending] = useActionState(cashoutAction, initial);
  return (
    <form action={action} className="space-y-3">
      <label className="block text-sm">
        <span className="text-zinc-400">Credits to cash out</span>
        <input name="amount" type="number" min={1} step={1} required placeholder="100" className={field} />
      </label>
      <p className="text-xs text-zinc-500">
        Converts NELSDAQ cash back to group credits 1:1.
      </p>
      <button
        disabled={pending}
        className="w-full rounded border border-white/20 py-2.5 font-semibold text-zinc-200 hover:bg-white/5 disabled:opacity-50"
      >
        {pending ? "Processing…" : "Cash out"}
      </button>
      {state.error && <p className="text-sm text-rose-400">{state.error}</p>}
      {state.ok && <p className="text-sm text-emerald-400">{state.message}</p>}
    </form>
  );
}

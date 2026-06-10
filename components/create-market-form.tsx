"use client";

import { useActionState } from "react";
import { createMarketAction, type ActionState } from "@/app/actions";
import { RULES } from "@/lib/exchange/rules";

const initial: ActionState = {};
const field = "mt-1 w-full rounded border border-white/15 bg-black/30 px-3 py-2";

export function CreateMarketForm() {
  const [state, action, pending] = useActionState(createMarketAction, initial);

  return (
    <form action={action} className="space-y-4">
      <label className="block text-sm">
        <span className="text-zinc-400">Ticker</span>
        <input name="ticker" required placeholder="DOGE" maxLength={10} className={`${field} tnum uppercase`} />
      </label>
      <label className="block text-sm">
        <span className="text-zinc-400">Name</span>
        <input name="name" required placeholder="Doge Perp" maxLength={80} className={field} />
      </label>
      <label className="block text-sm">
        <span className="text-zinc-400">Description (optional)</span>
        <textarea name="description" rows={2} className={field} />
      </label>
      <label className="block text-sm">
        <span className="text-zinc-400">Starting price (credits)</span>
        <input name="startPrice" type="number" min={1} step={1} required placeholder="100" className={`${field} tnum`} />
      </label>
      <p className="text-xs text-zinc-500">
        Creating a market costs <span className="text-zinc-300">{RULES.LISTING_FEE} cr</span> and mints nothing —
        it just opens a price others can go long or short on (up to {RULES.MAX_LEVERAGE}×).
      </p>
      <button
        disabled={pending}
        className="w-full rounded bg-indigo-600 py-2.5 font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
      >
        {pending ? "Creating…" : `Create market (${RULES.LISTING_FEE} cr)`}
      </button>
      {state.error && <p className="text-sm text-rose-400">{state.error}</p>}
    </form>
  );
}

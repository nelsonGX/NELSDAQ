"use client";

import { useActionState } from "react";
import { createMarketAction, type ActionState } from "@/app/actions";
import { RULES } from "@/lib/exchange/rules";

const initial: ActionState = {};

export function CreateMarketForm() {
  const [state, action, pending] = useActionState(createMarketAction, initial);

  return (
    <form action={action} className="space-y-4">
      <label className="block">
        <span className="field-label">Ticker</span>
        <input
          name="ticker"
          required
          placeholder="DOGE"
          maxLength={10}
          className="input tnum uppercase"
        />
      </label>
      <label className="block">
        <span className="field-label">Name</span>
        <input name="name" required placeholder="Doge Perp" maxLength={80} className="input" />
      </label>
      <label className="block">
        <span className="field-label">Description (optional)</span>
        <textarea name="description" rows={2} className="input" />
      </label>
      <label className="block">
        <span className="field-label">Starting price (credits)</span>
        <input
          name="startPrice"
          type="number"
          min={1}
          step={1}
          required
          placeholder="100"
          className="input tnum"
        />
      </label>
      <p className="rounded-lg bg-black/20 px-3 py-2.5 text-xs text-faint">
        Creating a market costs{" "}
        <span className="text-text">{RULES.LISTING_FEE} cr</span> and mints nothing —
        it just opens a price others can go long or short on (up to{" "}
        {RULES.MAX_LEVERAGE}×).
      </p>
      <button disabled={pending} className="btn btn-primary w-full py-2.5">
        {pending ? "Creating…" : `Create market (${RULES.LISTING_FEE} cr)`}
      </button>
      {state.error && <p className="text-sm text-down">{state.error}</p>}
    </form>
  );
}

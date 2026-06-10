"use client";

import { useActionState } from "react";
import { closePositionAction, type ActionState } from "@/app/actions";

const initial: ActionState = {};

export function ClosePositionButton({
  marketId,
  ticker,
}: {
  marketId: number;
  ticker: string;
}) {
  const [state, action, pending] = useActionState(closePositionAction, initial);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="marketId" value={marketId} />
      <input type="hidden" name="ticker" value={ticker} />
      <button
        disabled={pending}
        title={state.error ?? undefined}
        className="rounded border border-white/15 px-2 py-0.5 text-xs text-zinc-300 hover:bg-white/5 disabled:opacity-50"
      >
        {pending ? "…" : "Close"}
      </button>
    </form>
  );
}

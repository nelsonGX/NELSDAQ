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
        className="btn btn-ghost px-2.5 py-1 text-xs"
      >
        {pending ? "…" : "Close"}
      </button>
    </form>
  );
}

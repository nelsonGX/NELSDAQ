"use client";

import { useActionState } from "react";
import { cancelOrderAction, type ActionState } from "@/app/actions";

const initial: ActionState = {};

export function CancelOrderButton({
  orderId,
  ticker,
}: {
  orderId: number;
  ticker: string;
}) {
  const [, action, pending] = useActionState(cancelOrderAction, initial);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="ticker" value={ticker} />
      <button
        disabled={pending}
        className="rounded border border-white/15 px-2 py-0.5 text-xs text-zinc-300 hover:bg-white/5 disabled:opacity-50"
      >
        {pending ? "…" : "Cancel"}
      </button>
    </form>
  );
}

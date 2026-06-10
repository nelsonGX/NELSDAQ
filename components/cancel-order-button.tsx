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
        className="btn btn-ghost px-2.5 py-1 text-xs"
      >
        {pending ? "…" : "Cancel"}
      </button>
    </form>
  );
}

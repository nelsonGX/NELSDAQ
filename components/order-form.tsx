"use client";

import { useActionState, useMemo, useState } from "react";
import { placeOrderAction, type ActionState } from "@/app/actions";
import { RULES } from "@/lib/exchange/rules";

const initial: ActionState = {};
const field = "tnum mt-1 w-full rounded border border-white/15 bg-black/30 px-3 py-2";

export function OrderForm({
  marketId,
  ticker,
  markPrice,
  cash,
  position,
}: {
  marketId: number;
  ticker: string;
  markPrice: number;
  cash: number;
  position: { dir: 1 | -1; size: number } | null;
}) {
  const [state, action, pending] = useActionState(placeOrderAction, initial);
  const [role, setRole] = useState<"OPEN" | "CLOSE">("OPEN");
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [type, setType] = useState<"LIMIT" | "MARKET">("LIMIT");
  const [leverage, setLeverage] = useState(5);
  const [price, setPrice] = useState(markPrice);
  const [qty, setQty] = useState(1);

  // For a CLOSE, the side is forced opposite the open position.
  const effectiveSide = role === "CLOSE" && position ? (position.dir === 1 ? "SELL" : "BUY") : side;
  const refPrice = type === "LIMIT" ? price : markPrice;
  const margin = useMemo(
    () => (role === "OPEN" ? Math.ceil((qty * refPrice) / leverage) : 0),
    [role, qty, refPrice, leverage]
  );

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="marketId" value={marketId} />
      <input type="hidden" name="ticker" value={ticker} />
      <input type="hidden" name="role" value={role} />
      <input type="hidden" name="side" value={effectiveSide} />
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="leverage" value={leverage} />

      <div className="flex gap-2 text-xs">
        {(["OPEN", "CLOSE"] as const).map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => setRole(r)}
            className={`rounded px-3 py-1 ${role === r ? "bg-white/15 text-white" : "bg-white/5 text-zinc-400"}`}
          >
            {r === "OPEN" ? "Open" : "Close"}
          </button>
        ))}
      </div>

      {role === "OPEN" ? (
        <>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setSide("BUY")}
              className={`rounded py-2 text-sm font-semibold ${side === "BUY" ? "bg-emerald-600 text-white" : "bg-white/5 text-zinc-300"}`}
            >
              Long
            </button>
            <button
              type="button"
              onClick={() => setSide("SELL")}
              className={`rounded py-2 text-sm font-semibold ${side === "SELL" ? "bg-rose-600 text-white" : "bg-white/5 text-zinc-300"}`}
            >
              Short
            </button>
          </div>

          <label className="block text-sm">
            <span className="flex justify-between text-zinc-400">
              <span>Leverage</span>
              <span className="tnum text-zinc-200">{leverage}×</span>
            </span>
            <input
              type="range"
              min={1}
              max={RULES.MAX_LEVERAGE}
              step={1}
              value={leverage}
              onChange={(e) => setLeverage(Number(e.target.value))}
              className="mt-2 w-full accent-indigo-500"
            />
          </label>
        </>
      ) : position ? (
        <p className="rounded bg-white/5 px-3 py-2 text-sm">
          Reducing your{" "}
          <span className={position.dir === 1 ? "text-emerald-400" : "text-rose-400"}>
            {position.dir === 1 ? "LONG" : "SHORT"} {position.size}
          </span>{" "}
          position.
        </p>
      ) : (
        <p className="rounded border border-white/10 px-3 py-2 text-sm text-zinc-500">
          You have no position in {ticker} to close.
        </p>
      )}

      <div className="flex gap-2 text-xs">
        {(["LIMIT", "MARKET"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setType(t)}
            className={`rounded px-3 py-1 ${type === t ? "bg-indigo-600 text-white" : "bg-white/5 text-zinc-400"}`}
          >
            {t === "LIMIT" ? "Limit" : "Market"}
          </button>
        ))}
      </div>

      {type === "LIMIT" && (
        <label className="block text-sm">
          <span className="text-zinc-400">Price (credits)</span>
          <input
            name="price"
            type="number"
            min={1}
            step={1}
            required
            value={price}
            onChange={(e) => setPrice(Number(e.target.value))}
            className={field}
          />
          <span className="mt-1 block text-xs text-zinc-500">
            Within ±{RULES.PRICE_BAND * 100}% of mark {markPrice} per trade.
          </span>
        </label>
      )}

      <label className="block text-sm">
        <span className="text-zinc-400">Size (contracts)</span>
        <input
          name="quantity"
          type="number"
          min={1}
          step={1}
          required
          value={qty}
          onChange={(e) => setQty(Number(e.target.value))}
          className={field}
        />
      </label>

      {role === "OPEN" && (
        <p className="flex justify-between text-xs text-zinc-500">
          <span>Margin required</span>
          <span className="tnum text-zinc-300">{margin.toLocaleString()} cr</span>
        </p>
      )}
      <p className="flex justify-between text-xs text-zinc-500">
        <span>Cash available</span>
        <span className="tnum">{cash.toLocaleString()} cr</span>
      </p>

      <button
        disabled={pending || (role === "CLOSE" && !position)}
        className={`w-full rounded py-2.5 font-semibold text-white disabled:opacity-50 ${
          effectiveSide === "BUY" ? "bg-emerald-600 hover:bg-emerald-500" : "bg-rose-600 hover:bg-rose-500"
        }`}
      >
        {pending
          ? "Working…"
          : role === "OPEN"
            ? `${side === "BUY" ? "Long" : "Short"} ${ticker} ${leverage}×`
            : `Close ${ticker}`}
      </button>

      {state.error && <p className="text-sm text-rose-400">{state.error}</p>}
      {state.ok && <p className="text-sm text-emerald-400">{state.message}</p>}
    </form>
  );
}

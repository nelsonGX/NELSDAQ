"use client";

import { useActionState, useMemo, useState } from "react";
import { placeOrderAction, type ActionState } from "@/app/actions";
import {
  RULES,
  bandRange,
  initialMargin,
  liquidationPrice,
  type Dir,
} from "@/lib/exchange/rules";

const initial: ActionState = {};

type Level = { price: number; quantity: number };

export interface PanelPosition {
  dir: Dir;
  size: number;
  entry: number;
  equity: number;
  leverage: number;
  liq_price: number | null;
}

/** Walk the book (best price first) to estimate a market order's fill. */
function quoteFill(levels: Level[], qty: number) {
  let remaining = qty;
  let cost = 0;
  let filled = 0;
  for (const l of levels) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, l.quantity);
    cost += take * l.price;
    filled += take;
    remaining -= take;
  }
  return {
    filled,
    avg: filled > 0 ? Math.round(cost / filled) : null,
    complete: remaining <= 0,
  };
}

const num = (s: string) => {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export function TradePanel({
  marketId,
  ticker,
  markPrice,
  cash,
  position,
  bids,
  asks,
}: {
  marketId: number;
  ticker: string;
  markPrice: number;
  cash: number;
  position: PanelPosition | null;
  bids: Level[];
  asks: Level[];
}) {
  const [state, action, pending] = useActionState(placeOrderAction, initial);
  const [role, setRole] = useState<"OPEN" | "CLOSE">("OPEN");
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [type, setType] = useState<"LIMIT" | "MARKET">("LIMIT");
  const [leverage, setLeverage] = useState(5);
  const [price, setPrice] = useState(String(markPrice));
  const [qty, setQty] = useState("1");

  const qtyN = num(qty);
  const priceN = num(price);

  // CLOSE is reduce-only; its side is forced opposite the open position.
  const effectiveSide =
    role === "CLOSE" && position ? (position.dir === 1 ? "SELL" : "BUY") : side;
  const dir: Dir = effectiveSide === "BUY" ? 1 : -1;

  // BUY consumes asks, SELL consumes bids.
  const restingForSide = effectiveSide === "BUY" ? asks : bids;
  const quote = useMemo(
    () => quoteFill(restingForSide, qtyN),
    [restingForSide, qtyN]
  );

  const band = bandRange(markPrice);
  const refPrice =
    type === "LIMIT" ? priceN || markPrice : quote.avg ?? markPrice;

  const margin =
    role === "OPEN" && qtyN > 0 ? initialMargin(qtyN, refPrice, leverage) : 0;
  const notional = qtyN * refPrice;

  const liqPreview =
    role === "OPEN" && qtyN > 0
      ? liquidationPrice(dir, qtyN, refPrice, margin)
      : null;

  // Max contracts the current cash + leverage can open at the reference price.
  const maxByCash =
    refPrice > 0 ? Math.floor((cash * leverage) / refPrice) : 0;
  const maxQty = role === "OPEN" ? maxByCash : position?.size ?? 0;

  // ── Validation ──────────────────────────────────────────────────
  const limitOutOfBand =
    type === "LIMIT" && priceN > 0 && (priceN < band.lo || priceN > band.hi);
  const overCash = role === "OPEN" && margin > cash;
  const overPosition = role === "CLOSE" && position != null && qtyN > position.size;
  const marketThin =
    type === "MARKET" && qtyN > 0 && !quote.complete;
  const noClose = role === "CLOSE" && !position;

  const blocked =
    pending ||
    qtyN <= 0 ||
    noClose ||
    overCash ||
    overPosition ||
    (type === "LIMIT" && priceN <= 0) ||
    limitOutOfBand;

  const setSizePct = (pct: number) => {
    const base = role === "OPEN" ? maxByCash : position?.size ?? 0;
    setQty(String(Math.max(0, Math.floor(base * pct))));
  };

  const pickPrice = (p: number) => {
    setType("LIMIT");
    setPrice(String(p));
  };

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {/* ── Order book ── */}
      <div className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="eyebrow">Order book</h2>
          <span className="text-[10px] text-faint">click a price to set limit</span>
        </div>
        <BookSide
          levels={asks}
          tone="down"
          reverse
          highlight={type === "LIMIT" ? priceN : null}
          onPick={pickPrice}
        />
        <div className="my-2 flex items-center justify-between border-y border-line py-1.5 text-sm">
          <span className="tnum font-semibold">{markPrice.toLocaleString()}</span>
          <span className="text-xs text-faint">mark</span>
        </div>
        <BookSide
          levels={bids}
          tone="up"
          highlight={type === "LIMIT" ? priceN : null}
          onPick={pickPrice}
        />
      </div>

      {/* ── Ticket ── */}
      <form action={action} className="card flex flex-col gap-4 p-4">
        <input type="hidden" name="marketId" value={marketId} />
        <input type="hidden" name="ticker" value={ticker} />
        <input type="hidden" name="role" value={role} />
        <input type="hidden" name="side" value={effectiveSide} />
        <input type="hidden" name="type" value={type} />
        <input type="hidden" name="leverage" value={leverage} />

        <div className="seg w-full">
          {(["OPEN", "CLOSE"] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRole(r)}
              data-active={role === r}
              className="seg-item flex-1"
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
                className={side === "BUY" ? "btn btn-up" : "btn btn-ghost text-muted"}
              >
                Long
              </button>
              <button
                type="button"
                onClick={() => setSide("SELL")}
                className={side === "SELL" ? "btn btn-down" : "btn btn-ghost text-muted"}
              >
                Short
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted">Leverage</span>
                <span className="tnum font-semibold">{leverage}×</span>
              </div>
              <input
                type="range"
                min={1}
                max={RULES.MAX_LEVERAGE}
                step={1}
                value={leverage}
                onChange={(e) => setLeverage(Number(e.target.value))}
                className="mt-2 w-full"
              />
              <div className="mt-1.5 flex gap-1.5">
                {[1, 5, 10, 25].map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLeverage(l)}
                    data-active={leverage === l}
                    className="seg-item flex-1 text-center text-xs"
                  >
                    {l}×
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : position ? (
          <div className="rounded-lg bg-white/[0.04] px-3 py-2.5 text-sm">
            <div className="flex items-center justify-between">
              <span className={position.dir === 1 ? "text-up" : "text-down"}>
                {position.dir === 1 ? "LONG" : "SHORT"} {position.size.toLocaleString()}
              </span>
              <span className="tnum text-faint">entry {position.entry.toLocaleString()}</span>
            </div>
          </div>
        ) : (
          <p className="rounded-lg border border-line px-3 py-2.5 text-sm text-muted">
            You have no position in {ticker} to close.
          </p>
        )}

        <div className="seg w-full">
          {(["LIMIT", "MARKET"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              data-active={type === t}
              className="seg-item flex-1"
            >
              {t === "LIMIT" ? "Limit" : "Market"}
            </button>
          ))}
        </div>

        {type === "LIMIT" ? (
          <label className="block">
            <span className="field-label">Limit price</span>
            <input
              name="price"
              type="number"
              min={1}
              step={1}
              required
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className={`input tnum ${limitOutOfBand ? "border-down" : ""}`}
            />
            <span
              className={`mt-1 block text-xs ${limitOutOfBand ? "text-down" : "text-faint"}`}
            >
              Allowed this trade: {band.lo.toLocaleString()}–{band.hi.toLocaleString()}{" "}
              (±{RULES.PRICE_BAND * 100}% of mark)
            </span>
          </label>
        ) : (
          <div className="rounded-lg bg-black/20 px-3 py-2 text-xs text-faint">
            Fills immediately against resting orders at the best available price.
          </div>
        )}

        <label className="block">
          <div className="flex items-center justify-between">
            <span className="field-label mb-0">Size (contracts)</span>
            {maxQty > 0 && (
              <span className="text-[11px] text-faint">
                max {maxQty.toLocaleString()}
              </span>
            )}
          </div>
          <input
            name="quantity"
            type="number"
            min={1}
            step={1}
            required
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            className={`input tnum mt-1 ${overCash || overPosition ? "border-down" : ""}`}
          />
          <div className="mt-1.5 flex gap-1.5">
            {(role === "OPEN"
              ? ([0.25, 0.5, 0.75, 1] as const)
              : ([0.25, 0.5, 0.75, 1] as const)
            ).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setSizePct(p)}
                className="seg-item flex-1 text-center text-xs"
              >
                {p === 1 ? "Max" : `${p * 100}%`}
              </button>
            ))}
          </div>
        </label>

        {/* ── Live summary ── */}
        <dl className="space-y-1.5 rounded-lg bg-black/20 px-3 py-2.5 text-xs">
          <Row label="Order value" value={`${notional.toLocaleString()} cr`} />
          {type === "MARKET" && qtyN > 0 && (
            <Row
              label="Est. fill price"
              value={quote.avg ? `${quote.avg.toLocaleString()} cr` : "—"}
            />
          )}
          {role === "OPEN" && (
            <Row
              label="Margin required"
              value={`${margin.toLocaleString()} cr`}
              tone={overCash ? "down" : undefined}
            />
          )}
          {role === "OPEN" && liqPreview != null && (
            <Row
              label="Est. liquidation"
              value={`${liqPreview.toLocaleString()} cr`}
              tone="warn"
            />
          )}
          <Row label="Cash available" value={`${cash.toLocaleString()} cr`} />
        </dl>

        {/* ── Warnings ── */}
        {overCash && (
          <Warn>Not enough cash for this margin. Lower size or raise leverage.</Warn>
        )}
        {overPosition && <Warn>Size exceeds your open position.</Warn>}
        {marketThin && (
          <Warn>
            Only {quote.filled.toLocaleString()} fillable now — the rest won&apos;t
            execute.
          </Warn>
        )}

        <button
          disabled={blocked}
          className={`btn w-full py-3 ${effectiveSide === "BUY" ? "btn-up" : "btn-down"}`}
        >
          {pending
            ? "Working…"
            : role === "OPEN"
              ? `${side === "BUY" ? "Long" : "Short"} ${ticker} ${leverage}×`
              : `Close ${ticker}`}
        </button>

        {state.error && <p className="text-sm text-down">{state.error}</p>}
        {state.ok && <p className="text-sm text-up">{state.message}</p>}
      </form>
    </div>
  );
}

function BookSide({
  levels,
  tone,
  reverse,
  highlight,
  onPick,
}: {
  levels: Level[];
  tone: "down" | "up";
  reverse?: boolean;
  highlight: number | null;
  onPick: (p: number) => void;
}) {
  const rows = reverse ? [...levels].reverse() : levels;
  const color = tone === "down" ? "text-down" : "text-up";
  const max = Math.max(1, ...levels.map((l) => l.quantity));
  if (rows.length === 0) {
    return <p className="px-1 py-2 text-xs text-faint">— no orders —</p>;
  }
  return (
    <ul className="space-y-0.5 text-sm">
      {rows.map((l) => (
        <li key={l.price}>
          <button
            type="button"
            onClick={() => onPick(l.price)}
            className={`relative flex w-full items-center justify-between overflow-hidden rounded px-1.5 py-0.5 text-left transition-colors hover:bg-white/[0.06] ${
              highlight === l.price ? "bg-white/[0.06]" : ""
            }`}
          >
            <span
              aria-hidden
              className={`absolute inset-y-0 right-0 ${tone === "down" ? "bg-down/10" : "bg-up/10"}`}
              style={{ width: `${(l.quantity / max) * 100}%` }}
            />
            <span className={`tnum relative ${color}`}>{l.price.toLocaleString()}</span>
            <span className="tnum relative text-muted">{l.quantity.toLocaleString()}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Row({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "down" | "warn";
}) {
  const c = tone === "down" ? "text-down" : tone === "warn" ? "text-warn" : "text-text";
  return (
    <div className="flex justify-between">
      <dt className="text-faint">{label}</dt>
      <dd className={`tnum ${c}`}>{value}</dd>
    </div>
  );
}

function Warn({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-warn/30 bg-warn/[0.08] px-3 py-2 text-xs text-warn">
      {children}
    </p>
  );
}

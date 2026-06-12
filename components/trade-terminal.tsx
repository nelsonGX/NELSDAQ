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
import { timeAgo } from "@/lib/format";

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

export interface TerminalTrade {
  id: number;
  price: number;
  quantity: number;
  created_at: number;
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

const cr = (n: number | null | undefined) =>
  n == null ? "-" : `${n.toLocaleString()} cr`;

export function TradeTerminal({
  marketId,
  ticker,
  markPrice,
  cash,
  position,
  bids,
  asks,
  trades,
}: {
  marketId: number;
  ticker: string;
  markPrice: number;
  cash: number;
  position: PanelPosition | null;
  bids: Level[];
  asks: Level[];
  trades: TerminalTrade[];
}) {
  const [state, action, pending] = useActionState(placeOrderAction, initial);
  const [side, setSide] = useState<"BUY" | "SELL">("BUY");
  const [type, setType] = useState<"LIMIT" | "MARKET">("LIMIT");
  const [leverage, setLeverage] = useState(5);
  const [price, setPrice] = useState(String(markPrice));
  const [qty, setQty] = useState("1");

  const qtyN = num(qty);
  const priceN = num(price);
  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;
  const midPrice =
    bestBid != null && bestAsk != null ? Math.round((bestBid + bestAsk) / 2) : null;
  const dir: Dir = side === "BUY" ? 1 : -1;
  const oppositePosition = position != null && position.dir !== dir;
  const closingQty = oppositePosition ? Math.min(qtyN, position.size) : 0;
  const openingQty = qtyN - closingQty;
  const reducingOnly = closingQty > 0 && openingQty === 0;

  // BUY consumes asks, SELL consumes bids.
  const restingForSide = side === "BUY" ? asks : bids;
  const quote = useMemo(
    () => quoteFill(restingForSide, qtyN),
    [restingForSide, qtyN]
  );

  const band = bandRange(markPrice);
  const refPrice =
    type === "LIMIT" ? priceN || markPrice : quote.avg ?? markPrice;

  const margin =
    openingQty > 0 ? initialMargin(openingQty, refPrice, leverage) : 0;
  const notional = qtyN * refPrice;

  const liqPreview =
    openingQty > 0
      ? liquidationPrice(dir, openingQty, refPrice, margin)
      : null;

  // Max contracts the current cash + leverage can open at the reference price.
  const maxByCash =
    refPrice > 0 ? Math.floor((cash * leverage) / refPrice) : 0;
  const maxQty = (oppositePosition ? position.size : 0) + maxByCash;

  // ── Validation ──────────────────────────────────────────────────
  const limitOutOfBand =
    type === "LIMIT" && priceN > 0 && (priceN < band.lo || priceN > band.hi);
  const overCash = margin > cash;
  const marketThin = type === "MARKET" && qtyN > 0 && !quote.complete;
  const marketNoLiquidity = type === "MARKET" && qtyN > 0 && quote.filled === 0;

  const blocked =
    pending ||
    qtyN <= 0 ||
    overCash ||
    marketNoLiquidity ||
    (type === "LIMIT" && priceN <= 0) ||
    limitOutOfBand;

  const setSizePct = (pct: number) => {
    const next = Math.floor(maxQty * pct);
    setQty(String(maxQty > 0 ? Math.max(1, next) : 0));
  };

  const pickPrice = (p: number) => {
    setType("LIMIT");
    setPrice(String(p));
  };

  const priceShortcuts = [
    { label: "Mark", value: markPrice },
    { label: side === "BUY" ? "Best ask" : "Best bid", value: side === "BUY" ? bestAsk : bestBid },
    { label: "Mid", value: midPrice },
  ].filter((item): item is { label: string; value: number } => item.value != null);

  const orderMode =
    closingQty > 0 && openingQty > 0
      ? "Reduce, then open"
      : reducingOnly
        ? "Reduce only"
        : position?.dir === dir
          ? "Add"
          : "Open";
  const actionLabel =
    closingQty > 0 && openingQty > 0
      ? `Reverse to ${side === "BUY" ? "long" : "short"}`
      : reducingOnly
        ? `Close ${position?.dir === 1 ? "long" : "short"}`
        : `${side === "BUY" ? "Long" : "Short"} ${ticker}`;

  return (
    <div className="grid gap-3 lg:grid-cols-5">
      {/* ── Book / trades widget ── */}
      <div className="lg:col-span-2">
        <BookTradesWidget
          bids={bids}
          asks={asks}
          markPrice={markPrice}
          trades={trades}
          highlight={type === "LIMIT" ? priceN : null}
          onPick={pickPrice}
        />
      </div>

      {/* ── Ticket ── */}
      <form action={action} className="card flex flex-col gap-3.5 p-3.5 lg:col-span-3">
        <input type="hidden" name="marketId" value={marketId} />
        <input type="hidden" name="ticker" value={ticker} />
        <input type="hidden" name="side" value={side} />
        <input type="hidden" name="type" value={type} />
        <input type="hidden" name="leverage" value={leverage} />

        {/* Long / Short selector */}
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

        {position ? (
          <div className="grid gap-1.5 rounded-lg bg-white/[0.04] px-3 py-2 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className={position.dir === 1 ? "text-up" : "text-down"}>
                {position.dir === 1 ? "LONG" : "SHORT"} {position.size.toLocaleString()}
              </span>
              <span className="tnum text-faint">
                entry {position.entry.toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-faint">Mode</span>
              <span className="font-medium text-text">{orderMode}</span>
            </div>
          </div>
        ) : null}

        {/* Order type */}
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
            <span className="field-label">Price</span>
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
              Allowed: {band.lo.toLocaleString()}–{band.hi.toLocaleString()} (±
              {RULES.PRICE_BAND * 100}% of mark)
            </span>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              {priceShortcuts.map((shortcut) => (
                <button
                  key={shortcut.label}
                  type="button"
                  onClick={() => pickPrice(shortcut.value)}
                  className="seg-item min-w-0 text-center text-xs"
                  title={cr(shortcut.value)}
                >
                  {shortcut.label}
                </button>
              ))}
            </div>
          </label>
        ) : (
          <input type="hidden" name="price" value="" />
        )}

        {/* Size */}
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
            className={`input tnum mt-1 ${overCash ? "border-down" : ""}`}
          />
          <div className="mt-1.5 flex gap-1.5">
            {([0.25, 0.5, 0.75, 1] as const).map((p) => (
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

        {openingQty > 0 ? (
          <div>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted">Leverage</span>
              <span className="tnum font-semibold">{leverage}×</span>
            </div>
            <input
              aria-label="Leverage"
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
        ) : null}

        {/* Live summary */}
        <dl className="space-y-1.5 rounded-lg bg-black/20 px-3 py-2.5 text-xs">
          <Row label="Mode" value={orderMode} />
          <Row label="Order value" value={`${notional.toLocaleString()} cr`} />
          {closingQty > 0 && (
            <Row label="Closes first" value={`${closingQty.toLocaleString()} contracts`} />
          )}
          {openingQty > 0 && closingQty > 0 && (
            <Row label="Then opens" value={`${openingQty.toLocaleString()} contracts`} />
          )}
          {type === "MARKET" && qtyN > 0 && (
            <Row
              label="Est. fill price"
              value={quote.avg ? `${quote.avg.toLocaleString()} cr` : "—"}
            />
          )}
          {type === "MARKET" && qtyN > 0 && (
            <Row
              label="Fillable now"
              value={`${quote.filled.toLocaleString()} / ${qtyN.toLocaleString()}`}
              tone={marketThin ? "warn" : undefined}
            />
          )}
          {openingQty > 0 && (
            <Row
              label="Margin required"
              value={`${margin.toLocaleString()} cr`}
              tone={overCash ? "down" : undefined}
            />
          )}
          {openingQty > 0 && liqPreview != null && (
            <Row
              label="Est. liq. price"
              value={`${liqPreview.toLocaleString()} cr`}
              tone="warn"
            />
          )}
          <Row label="Cash available" value={`${cash.toLocaleString()} cr`} />
        </dl>

        {overCash && (
          <Warn>Not enough cash for this margin. Lower size or raise leverage.</Warn>
        )}
        {marketThin && !marketNoLiquidity && (
          <Warn>
            Only {quote.filled.toLocaleString()} fillable now — the rest won&apos;t
            execute.
          </Warn>
        )}
        {marketNoLiquidity && <Warn>No resting liquidity is available for a market order.</Warn>}

        <button
          type="submit"
          disabled={blocked}
          className={`btn w-full py-3 ${side === "BUY" ? "btn-up" : "btn-down"}`}
        >
          {pending
            ? "Working…"
            : `${actionLabel}${openingQty > 0 ? ` ${leverage}×` : ""}`}
        </button>

        {state.error && (
          <p className="animate-shake text-sm text-down">{state.error}</p>
        )}
        {state.ok && (
          <p className="animate-in text-sm text-up">{state.message}</p>
        )}
      </form>
    </div>
  );
}

/** Tabbed Order Book / Recent Trades, the way Bybit groups them. */
function BookTradesWidget({
  bids,
  asks,
  markPrice,
  trades,
  highlight,
  onPick,
}: {
  bids: Level[];
  asks: Level[];
  markPrice: number;
  trades: TerminalTrade[];
  highlight: number | null;
  onPick: (p: number) => void;
}) {
  const [tab, setTab] = useState<"book" | "trades">("book");

  return (
    <div className="card flex h-full flex-col p-0">
      <div className="flex items-center gap-4 border-b border-line px-3 py-2 text-sm">
        {(["book", "trades"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            data-active={tab === t}
            className="font-semibold text-faint transition-colors hover:text-text data-[active=true]:text-text"
          >
            {t === "book" ? "Order Book" : "Trades"}
          </button>
        ))}
      </div>

      <div className="p-2.5">
        {tab === "book" ? (
          <>
            <div className="flex justify-between px-1.5 pb-1 text-[10px] uppercase tracking-wide text-faint">
              <span>Price</span>
              <span>Size</span>
            </div>
            <BookSide
              levels={asks}
              tone="down"
              reverse
              highlight={highlight}
              onPick={onPick}
            />
            <div className="my-1.5 flex items-center justify-between border-y border-line px-1.5 py-1.5 text-sm">
              <span className="tnum font-semibold">{markPrice.toLocaleString()}</span>
              <span className="text-[10px] uppercase tracking-wide text-faint">mark</span>
            </div>
            <BookSide
              levels={bids}
              tone="up"
              highlight={highlight}
              onPick={onPick}
            />
          </>
        ) : (
          <RecentTrades trades={trades} onPick={onPick} />
        )}
      </div>
    </div>
  );
}

function RecentTrades({
  trades,
  onPick,
}: {
  trades: TerminalTrade[];
  onPick: (p: number) => void;
}) {
  if (trades.length === 0) {
    return <p className="px-1.5 py-3 text-xs text-faint">No trades yet.</p>;
  }
  // Color by the tick rule: greener if the print is higher than the previous one.
  // `trades` arrive newest-first; compare each to the trade that came before it.
  return (
    <>
      <div className="flex justify-between px-1.5 pb-1 text-[10px] uppercase tracking-wide text-faint">
        <span>Price</span>
        <span>Size</span>
        <span>Time</span>
      </div>
      <ul className="space-y-0.5 text-sm">
        {trades.map((t, i) => {
          const prev = trades[i + 1];
          const up = prev ? t.price >= prev.price : true;
          return (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onPick(t.price)}
                className="flex w-full items-center justify-between rounded px-1.5 py-0.5 text-left transition-colors hover:bg-white/[0.05]"
              >
                <span className={`tnum ${up ? "text-up" : "text-down"}`}>
                  {t.price.toLocaleString()}
                </span>
                <span className="tnum text-muted">{t.quantity.toLocaleString()}</span>
                <span className="text-faint">{timeAgo(t.created_at)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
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
    return <p className="px-1.5 py-2 text-xs text-faint">— no orders —</p>;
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

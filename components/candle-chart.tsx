"use client";

import { useMemo, useState } from "react";

export interface TradePoint {
  t: number; // epoch ms
  p: number; // price
  q: number; // quantity
}

interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const INTERVALS = [
  { label: "1m", ms: 60_000 },
  { label: "5m", ms: 300_000 },
  { label: "15m", ms: 900_000 },
  { label: "1h", ms: 3_600_000 },
  { label: "1D", ms: 86_400_000 },
] as const;

function bucketize(trades: TradePoint[], bucketMs: number): Candle[] {
  if (trades.length === 0) return [];

  // Aggregate trades into the buckets that actually have volume.
  const map = new Map<number, Candle>();
  for (const tr of trades) {
    const time = Math.floor(tr.t / bucketMs) * bucketMs;
    const c = map.get(time);
    if (!c) {
      map.set(time, { time, open: tr.p, high: tr.p, low: tr.p, close: tr.p, volume: tr.q });
    } else {
      c.high = Math.max(c.high, tr.p);
      c.low = Math.min(c.low, tr.p);
      c.close = tr.p; // trades arrive in chronological order
      c.volume += tr.q;
    }
  }

  const start = Math.floor(trades[0].t / bucketMs) * bucketMs;
  const end = Math.floor(trades[trades.length - 1].t / bucketMs) * bucketMs;

  // Guard against runaway fills (e.g. a 1m interval over a huge gap): fall back
  // to the sparse series rather than generating hundreds of thousands of candles.
  if ((end - start) / bucketMs > 2000) {
    return [...map.values()].sort((a, b) => a.time - b.time);
  }

  // Emit a continuous series: empty intervals become flat candles that carry the
  // previous close forward, so the time axis has no gaps.
  const out: Candle[] = [];
  let prevClose = trades[0].p;
  for (let t = start; t <= end; t += bucketMs) {
    const c = map.get(t);
    if (c) {
      out.push(c);
      prevClose = c.close;
    } else {
      out.push({ time: t, open: prevClose, high: prevClose, low: prevClose, close: prevClose, volume: 0 });
    }
  }
  return out;
}

// Default interval: aim for a readable number of candles given the data's span.
function defaultIntervalIndex(trades: TradePoint[]): number {
  if (trades.length < 2) return 3; // 1h
  const span = trades[trades.length - 1].t - trades[0].t;
  const target = 40;
  let best = 0;
  let bestDiff = Infinity;
  INTERVALS.forEach((iv, i) => {
    const buckets = span / iv.ms;
    const diff = Math.abs(buckets - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  });
  return best;
}

function fmtTime(ms: number, intervalMs: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (intervalMs >= 86_400_000) return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fmtFull(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const UP = "#2ebd85";
const DOWN = "#f6465d";

export function CandleChart({ trades }: { trades: TradePoint[] }) {
  const [ivIndex, setIvIndex] = useState(() => defaultIntervalIndex(trades));
  const [hover, setHover] = useState<number | null>(null);

  const interval = INTERVALS[ivIndex];
  const candles = useMemo(() => bucketize(trades, interval.ms), [trades, interval.ms]);

  if (trades.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-line text-sm text-muted">
        No trades yet — the chart appears once trading starts.
      </div>
    );
  }

  // Show the most recent ~80 candles.
  const shown = candles.slice(-80);
  const n = shown.length;

  // Geometry (SVG user units; scales responsively via viewBox).
  const W = 760;
  const H = 340;
  const padL = 8;
  const padR = 58;
  const padT = 12;
  const priceH = 235;
  const volH = 50;
  const gap = 14;
  const plotW = W - padL - padR;
  const slot = plotW / Math.max(n, 1);
  const bodyW = Math.max(1, Math.min(slot * 0.7, 16));

  let lo = Infinity;
  let hi = -Infinity;
  let volMax = 0;
  for (const c of shown) {
    lo = Math.min(lo, c.low);
    hi = Math.max(hi, c.high);
    volMax = Math.max(volMax, c.volume);
  }
  const range = Math.max(1, hi - lo);
  const pricePad = range * 0.06;
  const yMin = lo - pricePad;
  const yMax = hi + pricePad;
  const yPrice = (p: number) => padT + ((yMax - p) / (yMax - yMin)) * priceH;
  const volTop = padT + priceH + gap;
  const yVol = (v: number) => volTop + volH - (v / Math.max(volMax, 1)) * volH;

  const cx = (i: number) => padL + (i + 0.5) * slot;

  // Price gridlines / right-axis labels.
  const gridLevels = 4;
  const grid = Array.from({ length: gridLevels + 1 }, (_, i) => {
    const p = yMax - ((yMax - yMin) * i) / gridLevels;
    return { y: yPrice(p), label: Math.round(p).toLocaleString() };
  });

  // X-axis time labels (~5 evenly spaced).
  const xLabelEvery = Math.max(1, Math.ceil(n / 5));

  const active = hover !== null ? shown[hover] : shown[n - 1];

  return (
    <div className="card p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-xs">
          <span className="text-faint">{interval.label}</span>
          {active && (
            <span className="tnum flex gap-3">
              <Readout label="O" value={active.open} prevClose={active.open} />
              <Readout label="H" value={active.high} prevClose={active.open} />
              <Readout label="L" value={active.low} prevClose={active.open} />
              <Readout label="C" value={active.close} prevClose={active.open} />
              <span className="text-zinc-500">Vol {active.volume.toLocaleString()}</span>
              <span className="text-zinc-600">{fmtFull(active.time)}</span>
            </span>
          )}
        </div>
        <div className="flex gap-1">
          {INTERVALS.map((iv, i) => (
            <button
              key={iv.label}
              onClick={() => {
                setIvIndex(i);
                setHover(null);
              }}
              data-active={i === ivIndex}
              className="seg-item text-xs"
            >
              {iv.label}
            </button>
          ))}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label="Price candlestick chart"
      >
        {/* gridlines + price labels */}
        {grid.map((g, i) => (
          <g key={i}>
            <line x1={padL} x2={padL + plotW} y1={g.y} y2={g.y} stroke="#ffffff10" />
            <text x={W - padR + 6} y={g.y + 3} fontSize="10" fill="#71717a" className="tnum">
              {g.label}
            </text>
          </g>
        ))}

        {/* candles */}
        {shown.map((c, i) => {
          const up = c.close >= c.open;
          const color = up ? UP : DOWN;
          const x = cx(i);
          const yO = yPrice(c.open);
          const yC = yPrice(c.close);
          const top = Math.min(yO, yC);
          const bodyH = Math.max(1, Math.abs(yC - yO));
          return (
            <g key={c.time}>
              <line x1={x} x2={x} y1={yPrice(c.high)} y2={yPrice(c.low)} stroke={color} strokeWidth={1} />
              <rect x={x - bodyW / 2} y={top} width={bodyW} height={bodyH} fill={color} />
              <rect
                x={x - bodyW / 2}
                y={yVol(c.volume)}
                width={bodyW}
                height={Math.max(0, volTop + volH - yVol(c.volume))}
                fill={color}
                opacity={0.5}
              />
            </g>
          );
        })}

        {/* crosshair on hover */}
        {hover !== null && (
          <line
            x1={cx(hover)}
            x2={cx(hover)}
            y1={padT}
            y2={volTop + volH}
            stroke="#ffffff30"
            strokeDasharray="3 3"
          />
        )}

        {/* x-axis time labels */}
        {shown.map((c, i) =>
          i % xLabelEvery === 0 ? (
            <text
              key={`x${c.time}`}
              x={cx(i)}
              y={H - 4}
              fontSize="10"
              fill="#71717a"
              textAnchor="middle"
              className="tnum"
            >
              {fmtTime(c.time, interval.ms)}
            </text>
          ) : null
        )}

        {/* hover hit-areas */}
        {shown.map((c, i) => (
          <rect
            key={`h${c.time}`}
            x={padL + i * slot}
            y={0}
            width={slot}
            height={H}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          />
        ))}
      </svg>
    </div>
  );
}

function Readout({
  label,
  value,
  prevClose,
}: {
  label: string;
  value: number;
  prevClose: number;
}) {
  return (
    <span className={value >= prevClose ? "text-up" : "text-down"}>
      <span className="text-faint">{label}</span> {value.toLocaleString()}
    </span>
  );
}

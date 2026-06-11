"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  ColorType,
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type CandlestickData,
  type HistogramData,
} from "lightweight-charts";

export interface TradePoint {
  t: number; // epoch ms
  p: number; // price
  q: number; // quantity
}

interface Candle {
  time: number; // epoch ms (bucket start)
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

const UP = "#2ebd85";
const DOWN = "#f6465d";

/** Aggregate trades into OHLC buckets. Missing intervals are filled flat from the last close. */
function bucketize(trades: TradePoint[], bucketMs: number): Candle[] {
  if (trades.length === 0) return [];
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
  return [...map.values()].sort((a, b) => a.time - b.time);
}

function buildChartData(candles: Candle[], bucketMs: number): {
  candleData: CandlestickData<UTCTimestamp>[];
  volumeData: HistogramData<UTCTimestamp>[];
} {
  if (candles.length === 0) return { candleData: [], volumeData: [] };

  const byTime = new Map(candles.map((c) => [c.time, c]));
  const first = candles[0].time;
  const last = candles[candles.length - 1].time;
  const candleData: CandlestickData<UTCTimestamp>[] = [];
  const volumeData: HistogramData<UTCTimestamp>[] = [];
  let lastClose: number | null = null;

  for (let time = first; time <= last; time += bucketMs) {
    const utc = (time / 1000) as UTCTimestamp;
    const c = byTime.get(time);

    if (!c) {
      const flat = lastClose ?? candles[0].open;
      candleData.push({
        time: utc,
        open: flat,
        high: flat,
        low: flat,
        close: flat,
      });
      volumeData.push({
        time: utc,
        value: 0,
        color: "rgba(139,148,158,0.18)",
      });
      continue;
    }

    const open = lastClose ?? c.open;
    const high = Math.max(open, c.high);
    const low = Math.min(open, c.low);

    candleData.push({
      time: utc,
      open,
      high,
      low,
      close: c.close,
    });
    volumeData.push({
      time: utc,
      value: c.volume,
      color: c.close >= open ? "rgba(46,189,133,0.45)" : "rgba(246,70,93,0.45)",
    });
    lastClose = c.close;
  }

  return { candleData, volumeData };
}

/** Default interval: aim for a readable number of candles given the data's span. */
function defaultIntervalIndex(trades: TradePoint[]): number {
  if (trades.length < 2) return 3; // 1h
  const span = trades[trades.length - 1].t - trades[0].t;
  const target = 50;
  let best = 0;
  let bestDiff = Infinity;
  INTERVALS.forEach((iv, i) => {
    const diff = Math.abs(span / iv.ms - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = i;
    }
  });
  return best;
}

function fmtFull(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface Legend {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  time: number; // epoch ms
}

export function CandleChart({ trades }: { trades: TradePoint[] }) {
  const [ivIndex, setIvIndex] = useState(() => defaultIntervalIndex(trades));
  const interval = INTERVALS[ivIndex];
  const candles = useMemo(() => bucketize(trades, interval.ms), [trades, interval.ms]);
  const { candleData, volumeData } = useMemo(() => buildChartData(candles, interval.ms), [candles, interval.ms]);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const fittedFor = useRef<number | null>(null);
  const [hovered, setHovered] = useState<Legend | null>(null);

  // Create the chart once.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      width: el.clientWidth,
      height: 340,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#8b949e",
        fontFamily:
          "var(--font-geist-mono), ui-monospace, monospace",
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: "rgba(255,255,255,0.04)" },
        horzLines: { color: "rgba(255,255,255,0.06)" },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: "rgba(255,255,255,0.25)", labelBackgroundColor: "#1b2230" },
        horzLine: { color: "rgba(255,255,255,0.25)", labelBackgroundColor: "#1b2230" },
      },
      rightPriceScale: {
        borderColor: "rgba(255,255,255,0.08)",
        scaleMargins: { top: 0.08, bottom: 0.28 },
      },
      timeScale: {
        borderColor: "rgba(255,255,255,0.08)",
        timeVisible: true,
        secondsVisible: false,
      },
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: UP,
      downColor: DOWN,
      wickUpColor: UP,
      wickDownColor: DOWN,
      borderVisible: false,
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceScaleId: "",
      priceFormat: { type: "volume" },
      priceLineVisible: false,
      lastValueVisible: false,
    });
    volSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    });

    chart.subscribeCrosshairMove((param) => {
      if (param.time === undefined) {
        setHovered(null);
        return;
      }
      const c = param.seriesData.get(candleSeries) as CandlestickData | undefined;
      const v = param.seriesData.get(volSeries) as HistogramData | undefined;
      if (!c) {
        setHovered(null);
        return;
      }
      setHovered({
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: v?.value ?? 0,
        time: Number(param.time) * 1000,
      });
    });

    chartRef.current = chart;
    candleRef.current = candleSeries;
    volRef.current = volSeries;

    const ro = new ResizeObserver(() => {
      chart.applyOptions({ width: el.clientWidth });
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      volRef.current = null;
    };
  }, []);

  // Push fresh data whenever the candles change (interval switch or live update).
  useEffect(() => {
    const cs = candleRef.current;
    const vs = volRef.current;
    if (!cs || !vs) return;

    cs.setData(candleData);
    vs.setData(volumeData);

    // Only auto-fit on first load and when the interval changes — not on every
    // live refresh, so the user's zoom/pan is preserved while watching.
    if (fittedFor.current !== ivIndex && candles.length > 0) {
      chartRef.current?.timeScale().fitContent();
      fittedFor.current = ivIndex;
    }
  }, [candleData, candles.length, ivIndex, volumeData]);

  const lastCandle = candleData.length > 0 ? candleData[candleData.length - 1] : null;
  const lastVolume = volumeData.length > 0 ? volumeData[volumeData.length - 1] : null;
  const active: Legend | null = hovered ?? (lastCandle ? {
    open: lastCandle.open,
    high: lastCandle.high,
    low: lastCandle.low,
    close: lastCandle.close,
    volume: lastVolume?.value ?? 0,
    time: Number(lastCandle.time) * 1000,
  } : null);

  return (
    <div className="card p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3 text-xs">
          <span className="text-faint">{interval.label}</span>
          {active ? (
            <span className="tnum flex flex-wrap gap-x-3 gap-y-1">
              <Quote label="O" value={active.open} up={active.close >= active.open} />
              <Quote label="H" value={active.high} up={active.close >= active.open} />
              <Quote label="L" value={active.low} up={active.close >= active.open} />
              <Quote label="C" value={active.close} up={active.close >= active.open} />
              <span className="text-faint">Vol {active.volume.toLocaleString()}</span>
              <span className="text-faint">{fmtFull(active.time)}</span>
            </span>
          ) : (
            <span className="text-faint">No trades yet</span>
          )}
        </div>
        <div className="flex gap-1">
          {INTERVALS.map((iv, i) => (
            <button
              key={iv.label}
              onClick={() => setIvIndex(i)}
              data-active={i === ivIndex}
              className="seg-item text-xs"
            >
              {iv.label}
            </button>
          ))}
        </div>
      </div>

      <div className="relative w-full" style={{ height: 340 }}>
        <div ref={containerRef} className="absolute inset-0" />
        {candles.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted">
            The chart appears once trading starts.
          </div>
        )}
      </div>
    </div>
  );
}

function Quote({ label, value, up }: { label: string; value: number; up: boolean }) {
  return (
    <span className={up ? "text-up" : "text-down"}>
      <span className="text-faint">{label}</span> {value.toLocaleString()}
    </span>
  );
}

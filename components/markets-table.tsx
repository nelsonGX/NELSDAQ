"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

export interface MarketRow {
  id: number;
  ticker: string;
  name: string;
  mark_price: number;
  change_24h: number | null; // mark − price 24h ago (absolute)
  open_interest: number;
}

type SortKey = "ticker" | "mark_price" | "pct" | "open_interest";
type Tab = "all" | "favorites" | "gainers" | "losers";

const FAVS_KEY = "nelsdaq:favs";

/* ── Favorites: a tiny localStorage-backed external store ──────────── */
const favListeners = new Set<() => void>();

function readFavsRaw(): string {
  try {
    return localStorage.getItem(FAVS_KEY) ?? "[]";
  } catch {
    return "[]";
  }
}

function writeFavs(arr: string[]) {
  try {
    localStorage.setItem(FAVS_KEY, JSON.stringify(arr));
  } catch {
    /* ignore */
  }
  favListeners.forEach((l) => l());
}

function subscribeFavs(cb: () => void) {
  favListeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    favListeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

function useFavorites(): [Set<string>, (ticker: string) => void] {
  const raw = useSyncExternalStore(subscribeFavs, readFavsRaw, () => "[]");
  const favs = useMemo<Set<string>>(() => {
    try {
      return new Set(JSON.parse(raw) as string[]);
    } catch {
      return new Set();
    }
  }, [raw]);
  const toggle = (ticker: string) => {
    const next = new Set(favs);
    if (next.has(ticker)) next.delete(ticker);
    else next.add(ticker);
    writeFavs([...next]);
  };
  return [favs, toggle];
}

/** 24h percent change derived from the absolute move and current mark. */
function pctChange(m: MarketRow): number | null {
  if (m.change_24h == null) return null;
  const prev = m.mark_price - m.change_24h;
  if (prev <= 0) return null;
  return (m.change_24h / prev) * 100;
}

export function MarketsTable({ markets }: { markets: MarketRow[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [sortKey, setSortKey] = useState<SortKey>("open_interest");
  const [asc, setAsc] = useState(false);
  const [favs, toggleFav] = useFavorites();

  const counts = useMemo(() => {
    let gainers = 0;
    let losers = 0;
    for (const m of markets) {
      const p = pctChange(m);
      if (p == null) continue;
      if (p > 0) gainers++;
      else if (p < 0) losers++;
    }
    return { gainers, losers };
  }, [markets]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    let filtered = q
      ? markets.filter(
          (m) =>
            m.ticker.toLowerCase().includes(q) ||
            m.name.toLowerCase().includes(q)
        )
      : markets;

    if (tab === "favorites") filtered = filtered.filter((m) => favs.has(m.ticker));
    else if (tab === "gainers")
      filtered = filtered.filter((m) => (pctChange(m) ?? 0) > 0);
    else if (tab === "losers")
      filtered = filtered.filter((m) => (pctChange(m) ?? 0) < 0);

    const dir = asc ? 1 : -1;
    return filtered.toSorted((a, b) => {
      if (sortKey === "ticker") return a.ticker.localeCompare(b.ticker) * dir;
      if (sortKey === "pct") {
        const av = pctChange(a) ?? -Infinity;
        const bv = pctChange(b) ?? -Infinity;
        return (av - bv) * dir;
      }
      const av = a[sortKey] ?? -Infinity;
      const bv = b[sortKey] ?? -Infinity;
      return (av - bv) * dir;
    });
  }, [markets, query, tab, favs, sortKey, asc]);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) setAsc((v) => !v);
    else {
      setSortKey(key);
      setAsc(key === "ticker");
    }
  };

  const TABS: { key: Tab; label: string; badge?: number }[] = [
    { key: "all", label: "All" },
    { key: "favorites", label: "★ Favorites", badge: favs.size || undefined },
    { key: "gainers", label: "Gainers", badge: counts.gainers || undefined },
    { key: "losers", label: "Losers", badge: counts.losers || undefined },
  ];

  return (
    <div className="card animate-rise overflow-hidden">
      {/* Toolbar: tabs + search */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-3 py-2.5">
        <div className="flex items-center gap-1">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              data-active={tab === t.key}
              className="group relative rounded-md px-3 py-1.5 text-sm font-semibold text-muted transition-colors hover:text-text data-[active=true]:text-text"
            >
              <span
                className={
                  t.key === "favorites" && tab !== "favorites"
                    ? "text-gold/80 group-hover:text-gold"
                    : ""
                }
              >
                {t.label}
              </span>
              {t.badge != null && (
                <span className="ml-1 text-xs font-medium text-faint">
                  {t.badge}
                </span>
              )}
              <span
                aria-hidden
                className="absolute inset-x-2 -bottom-[9px] h-0.5 origin-center scale-x-0 rounded-full bg-gold opacity-0 transition-[transform,opacity] duration-200 ease-out group-data-[active=true]:scale-x-100 group-data-[active=true]:opacity-100"
              />
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint">
            ⌕
          </span>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            className="input h-9 py-0 pl-9 text-sm"
            aria-label="Search markets"
          />
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="px-4 py-16 text-center text-sm text-muted">
          {tab === "favorites" && favs.size === 0
            ? "No favorites yet — tap the ★ on any market."
            : query
              ? `No markets match “${query}”.`
              : "Nothing here."}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-faint">
                <th className="w-9 py-3 pl-3" aria-label="Favorite" />
                <SortTh label="Market" k="ticker" active={sortKey} asc={asc} onClick={toggleSort} />
                <SortTh label="Last Price" k="mark_price" active={sortKey} asc={asc} onClick={toggleSort} right />
                <SortTh label="24h Change" k="pct" active={sortKey} asc={asc} onClick={toggleSort} right />
                <SortTh label="Open Interest" k="open_interest" active={sortKey} asc={asc} onClick={toggleSort} right />
                <th className="hidden px-4 py-3 text-right font-medium md:table-cell">Last 24h</th>
                <th className="px-3 py-3" aria-label="Open market" />
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => {
                const pct = pctChange(m);
                const up = (pct ?? 0) >= 0;
                const isFav = favs.has(m.ticker);
                return (
                  <tr
                    key={m.id}
                    onClick={() => router.push(`/markets/${m.ticker}`)}
                    className="group cursor-pointer border-b border-line/60 last:border-0 transition-colors hover:bg-white/[0.025]"
                  >
                    <td className="py-3 pl-3">
                      <button
                        type="button"
                        aria-label={isFav ? "Remove favorite" : "Add favorite"}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleFav(m.ticker);
                        }}
                        className={`text-base leading-none transition-[color,transform] duration-150 hover:scale-110 active:scale-90 ${
                          isFav
                            ? "text-gold"
                            : "text-faint/50 hover:text-gold"
                        }`}
                      >
                        {/* key flips on toggle, remounting the glyph so the pop replays */}
                        <span key={isFav ? "on" : "off"} className={`inline-block ${isFav ? "animate-pop" : ""}`}>
                          {isFav ? "★" : "☆"}
                        </span>
                      </button>
                    </td>
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-3">
                        <CoinIcon ticker={m.ticker} />
                        <div className="min-w-0">
                          <div className="font-semibold tracking-tight group-hover:text-gold">
                            {m.ticker}
                            <span className="text-faint">USDT</span>
                          </div>
                          <div className="truncate text-xs text-muted">{m.name}</div>
                        </div>
                      </div>
                    </td>
                    <td className="tnum px-4 py-3 text-right font-medium">
                      {m.mark_price.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <span
                        className={`tnum inline-block rounded px-1.5 py-0.5 text-xs font-semibold ${
                          pct == null
                            ? "text-faint"
                            : up
                              ? "bg-up/10 text-up"
                              : "bg-down/10 text-down"
                        }`}
                      >
                        {pct == null
                          ? "—"
                          : `${up ? "+" : ""}${pct.toFixed(2)}%`}
                      </span>
                    </td>
                    <td className="tnum px-4 py-3 text-right text-muted">
                      {m.open_interest.toLocaleString()}
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      <div className="flex justify-end">
                        <Sparkline ticker={m.ticker} up={up} />
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right">
                      <span className="inline-flex translate-x-0 rounded-md bg-gold/0 px-2.5 py-1 text-xs font-semibold text-faint transition-[background-color,color,transform] duration-150 group-hover:translate-x-0.5 group-hover:bg-gold/15 group-hover:text-gold">
                        Trade
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Gradient coin badge seeded by ticker — stands in for an exchange logo. */
function CoinIcon({ ticker }: { ticker: string }) {
  const hue = hashStr(ticker) % 360;
  return (
    <span
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-black/85"
      style={{
        background: `linear-gradient(135deg, hsl(${hue} 85% 62%), hsl(${
          (hue + 40) % 360
        } 85% 52%))`,
      }}
    >
      {ticker.slice(0, 2).toUpperCase()}
    </span>
  );
}

/** Deterministic decorative 7-point trend line seeded by ticker + direction. */
function Sparkline({ ticker, up }: { ticker: string; up: boolean }) {
  const w = 88;
  const h = 28;
  const pts = useMemo(() => {
    let seed = hashStr(ticker) || 1;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const n = 16;
    const vals: number[] = [];
    let v = 0.5;
    for (let i = 0; i < n; i++) {
      const drift = (up ? 1 : -1) * 0.018;
      v += (rand() - 0.5) * 0.22 + drift;
      v = Math.max(0.05, Math.min(0.95, v));
      vals.push(v);
    }
    return vals
      .map((val, i) => {
        const x = (i / (n - 1)) * w;
        const y = h - val * h;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }, [ticker, up]);

  const color = up ? "var(--up)" : "var(--down)";
  return (
    <svg width={w} height={h} className="overflow-visible">
      <polyline
        points={pts}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

function SortTh({
  label,
  k,
  active,
  asc,
  onClick,
  right,
}: {
  label: string;
  k: SortKey;
  active: SortKey;
  asc: boolean;
  onClick: (k: SortKey) => void;
  right?: boolean;
}) {
  const isActive = active === k;
  return (
    <th className={`px-4 py-3 font-medium ${right ? "text-right" : ""}`}>
      <button
        type="button"
        onClick={() => onClick(k)}
        className={`inline-flex items-center gap-1 transition-colors hover:text-text ${
          isActive ? "text-text" : ""
        }`}
      >
        {label}
        <span className="text-[9px]">{isActive ? (asc ? "▲" : "▼") : "↕"}</span>
      </button>
    </th>
  );
}

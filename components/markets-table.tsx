"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

export interface MarketRow {
  id: number;
  ticker: string;
  name: string;
  mark_price: number;
  change_24h: number | null;
  open_interest: number;
}

type SortKey = "ticker" | "mark_price" | "change_24h" | "open_interest";

export function MarketsTable({ markets }: { markets: MarketRow[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("open_interest");
  const [asc, setAsc] = useState(false);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? markets.filter(
          (m) =>
            m.ticker.toLowerCase().includes(q) ||
            m.name.toLowerCase().includes(q)
        )
      : markets;
    const dir = asc ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortKey === "ticker") return a.ticker.localeCompare(b.ticker) * dir;
      const av = a[sortKey] ?? -Infinity;
      const bv = b[sortKey] ?? -Infinity;
      return (av - bv) * dir;
    });
  }, [markets, query, sortKey, asc]);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) setAsc((v) => !v);
    else {
      setSortKey(key);
      setAsc(key === "ticker");
    }
  };

  return (
    <div className="space-y-3">
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint">
          ⌕
        </span>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search ticker or name…"
          className="input pl-9"
          aria-label="Search markets"
        />
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line px-4 py-12 text-center text-sm text-muted">
          No markets match “{query}”.
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-faint">
                  <SortTh label="Ticker" k="ticker" active={sortKey} asc={asc} onClick={toggleSort} />
                  <th className="px-4 py-3 font-medium">Name</th>
                  <SortTh label="Mark" k="mark_price" active={sortKey} asc={asc} onClick={toggleSort} right />
                  <SortTh label="24h" k="change_24h" active={sortKey} asc={asc} onClick={toggleSort} right />
                  <SortTh label="Open interest" k="open_interest" active={sortKey} asc={asc} onClick={toggleSort} right />
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => (
                  <tr
                    key={m.id}
                    onClick={() => router.push(`/markets/${m.ticker}`)}
                    className="group cursor-pointer border-b border-line/60 last:border-0 transition-colors hover:bg-white/[0.03]"
                  >
                    <td className="px-4 py-3.5">
                      <span className="font-semibold tracking-tight group-hover:text-brand">
                        {m.ticker}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-muted">{m.name}</td>
                    <td className="tnum px-4 py-3.5 text-right font-medium">
                      {m.mark_price.toLocaleString()}
                    </td>
                    <td
                      className={`tnum px-4 py-3.5 text-right font-medium ${
                        m.change_24h == null
                          ? "text-faint"
                          : m.change_24h >= 0
                            ? "text-up"
                            : "text-down"
                      }`}
                    >
                      {m.change_24h == null
                        ? "—"
                        : `${m.change_24h >= 0 ? "+" : ""}${m.change_24h.toLocaleString()}`}
                    </td>
                    <td className="tnum px-4 py-3.5 text-right text-muted">
                      {m.open_interest.toLocaleString()}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <span className="text-xs font-medium text-faint opacity-0 transition-opacity group-hover:text-brand group-hover:opacity-100">
                        Trade →
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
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
        className={`inline-flex items-center gap-1 uppercase tracking-wide transition-colors hover:text-text ${
          isActive ? "text-text" : ""
        }`}
      >
        {label}
        <span className="text-[9px]">{isActive ? (asc ? "▲" : "▼") : "↕"}</span>
      </button>
    </th>
  );
}

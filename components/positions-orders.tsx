"use client";

import { useState } from "react";
import { fmt } from "@/lib/format";
import { ClosePositionButton } from "@/components/close-position-button";
import { CancelOrderButton } from "@/components/cancel-order-button";

export interface TerminalPosition {
  dir: 1 | -1;
  size: number;
  entry: number;
  mark: number;
  equity: number;
  upnl: number;
  leverage: number;
  liq_price: number | null;
}

export interface TerminalOrder {
  id: number;
  side: "BUY" | "SELL";
  role: "OPEN" | "CLOSE";
  price: number | null;
  leverage: number;
  quantity: number;
  filled: number;
}

export function PositionsOrders({
  marketId,
  ticker,
  position,
  orders,
}: {
  marketId: number;
  ticker: string;
  position: TerminalPosition | null;
  orders: TerminalOrder[];
}) {
  const [tab, setTab] = useState<"positions" | "orders">("positions");

  const TABS: { key: "positions" | "orders"; label: string; count: number }[] = [
    { key: "positions", label: "Positions", count: position ? 1 : 0 },
    { key: "orders", label: "Open Orders", count: orders.length },
  ];

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center gap-1 border-b border-line px-2 py-1.5">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            data-active={tab === t.key}
            className="rounded-md px-3 py-1.5 text-sm font-semibold text-muted transition-colors hover:text-text data-[active=true]:bg-white/[0.06] data-[active=true]:text-text"
          >
            {t.label}
            {t.count > 0 && (
              <span className="ml-1.5 text-xs text-faint">{t.count}</span>
            )}
          </button>
        ))}
      </div>

      {tab === "positions" ? (
        position ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-left text-xs text-faint">
                  <Th>Side</Th>
                  <Th right>Size</Th>
                  <Th right>Entry</Th>
                  <Th right>Mark</Th>
                  <Th right>Liq.</Th>
                  <Th right>Margin</Th>
                  <Th right>uPnL</Th>
                  <th className="px-4 py-2.5" />
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="px-4 py-3">
                    <span className={position.dir === 1 ? "badge badge-up" : "badge badge-down"}>
                      {position.dir === 1 ? "LONG" : "SHORT"} {position.leverage}×
                    </span>
                  </td>
                  <td className="tnum px-4 py-3 text-right">{fmt(position.size)}</td>
                  <td className="tnum px-4 py-3 text-right">{fmt(position.entry)}</td>
                  <td className="tnum px-4 py-3 text-right">{fmt(position.mark)}</td>
                  <td className="tnum px-4 py-3 text-right text-warn">
                    {position.liq_price ? fmt(position.liq_price) : "—"}
                  </td>
                  <td className="tnum px-4 py-3 text-right">{fmt(position.equity)}</td>
                  <td
                    className={`tnum px-4 py-3 text-right font-medium ${
                      position.upnl >= 0 ? "text-up" : "text-down"
                    }`}
                  >
                    {position.upnl >= 0 ? "+" : ""}
                    {fmt(position.upnl)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <ClosePositionButton marketId={marketId} ticker={ticker} />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>No open position in {ticker}.</Empty>
        )
      ) : orders.length === 0 ? (
        <Empty>No open orders for {ticker}.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-faint">
                <Th>Side</Th>
                <Th>Type</Th>
                <Th right>Price</Th>
                <Th right>Remaining</Th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr
                  key={o.id}
                  className="border-b border-line/60 last:border-0 hover:bg-white/[0.02]"
                >
                  <td className={`px-4 py-3 font-medium ${o.side === "BUY" ? "text-up" : "text-down"}`}>
                    {o.side === "BUY" ? "Buy" : "Sell"}
                  </td>
                  <td className="px-4 py-3 text-muted">
                    {o.role === "OPEN" ? `Open ${o.leverage}×` : "Close"}
                  </td>
                  <td className="tnum px-4 py-3 text-right">
                    {o.price ? fmt(o.price) : "Market"}
                  </td>
                  <td className="tnum px-4 py-3 text-right">
                    {fmt(o.quantity - o.filled)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <CancelOrderButton orderId={o.id} ticker={ticker} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Th({ children, right }: { children?: React.ReactNode; right?: boolean }) {
  return (
    <th className={`px-4 py-2.5 font-medium ${right ? "text-right" : ""}`}>{children}</th>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="px-4 py-10 text-center text-sm text-muted">{children}</div>;
}

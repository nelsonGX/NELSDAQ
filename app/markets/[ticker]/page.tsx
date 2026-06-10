import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import {
  getCashBalance,
  getMarketByTicker,
  getOrderBook,
  getRecentTrades,
  getTradeSeries,
  getUserOpenOrders,
  getUserPositions,
} from "@/lib/exchange/queries";
import { credits, fmt, timeAgo } from "@/lib/format";
import { OrderForm } from "@/components/order-form";
import { CancelOrderButton } from "@/components/cancel-order-button";
import { ClosePositionButton } from "@/components/close-position-button";
import { CandleChart } from "@/components/candle-chart";

export default async function MarketPage(props: {
  params: Promise<{ ticker: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const { ticker } = await props.params;
  const market = getMarketByTicker(ticker);
  if (!market) notFound();

  const { bids, asks } = getOrderBook(market.id);
  const trades = getRecentTrades(market.id, 20);
  const series = getTradeSeries(market.id);
  const cash = getCashBalance(user.sub);
  const myOrders = getUserOpenOrders(user.sub, market.id);
  const position = getUserPositions(user.sub).find((p) => p.market_id === market.id) ?? null;

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-baseline gap-3">
          <h1 className="text-3xl font-bold text-emerald-300">{market.ticker}</h1>
          <span className="text-zinc-400">{market.name}</span>
        </div>
        <div className="mt-1 tnum text-base text-zinc-200">Mark: {fmt(market.mark_price)} cr</div>
        {market.description && (
          <p className="mt-2 max-w-2xl text-sm text-zinc-400">{market.description}</p>
        )}
      </div>

      {position && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-lg border border-white/10 bg-[#0d1117] px-4 py-3 text-sm">
          <span className={position.dir === 1 ? "text-emerald-400" : "text-rose-400"}>
            {position.dir === 1 ? "LONG" : "SHORT"} {fmt(position.size)}
          </span>
          <span className="tnum text-zinc-400">{position.leverage}× · entry {fmt(position.entry)}</span>
          <span className="tnum text-amber-300/80">liq {position.liq_price ? fmt(position.liq_price) : "—"}</span>
          <span className="tnum text-zinc-400">margin {fmt(position.equity)}</span>
          <span className={`tnum ${position.upnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
            uPnL {position.upnl >= 0 ? "+" : ""}{fmt(position.upnl)}
          </span>
          <span className="ml-auto">
            <ClosePositionButton marketId={market.id} ticker={market.ticker} />
          </span>
        </div>
      )}

      <CandleChart trades={series} />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-lg border border-white/10 bg-[#0d1117] p-4">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-400">Order book</h2>
          <Book title="Asks (shorts)" levels={asks} tone="rose" reverse />
          <div className="my-2 border-t border-white/10" />
          <Book title="Bids (longs)" levels={bids} tone="emerald" />
        </div>

        <div className="rounded-lg border border-white/10 bg-[#0d1117] p-4">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-400">Trade</h2>
          <OrderForm
            marketId={market.id}
            ticker={market.ticker}
            markPrice={market.mark_price}
            cash={cash}
            position={position ? { dir: position.dir, size: position.size } : null}
          />
        </div>

        <div className="rounded-lg border border-white/10 bg-[#0d1117] p-4">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-zinc-400">Recent trades</h2>
          {trades.length === 0 ? (
            <p className="text-sm text-zinc-500">No trades yet.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {trades.map((t) => (
                <li key={t.id} className="flex justify-between">
                  <span className="tnum text-zinc-200">{fmt(t.price)}</span>
                  <span className="tnum text-zinc-400">{fmt(t.quantity)}</span>
                  <span className="text-zinc-600">{timeAgo(t.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div>
        <h2 className="mb-3 text-lg font-semibold">Your open orders</h2>
        {myOrders.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/10 px-4 py-6 text-center text-sm text-zinc-500">
            No open orders for {market.ticker}.
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-white/10">
            <table className="w-full text-sm">
              <thead className="bg-white/5 text-left text-zinc-400">
                <tr>
                  <th className="px-4 py-2">Side</th>
                  <th className="px-4 py-2">Kind</th>
                  <th className="px-4 py-2 text-right">Price</th>
                  <th className="px-4 py-2 text-right">Remaining</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {myOrders.map((o) => (
                  <tr key={o.id} className="border-t border-white/5">
                    <td className={`px-4 py-2 ${o.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>
                      {o.side === "BUY" ? "Long/Buy" : "Short/Sell"}
                    </td>
                    <td className="px-4 py-2 text-zinc-400">
                      {o.role === "OPEN" ? `Open ${o.leverage}×` : "Close"}
                    </td>
                    <td className="tnum px-4 py-2 text-right">{o.price ? fmt(o.price) : "mkt"}</td>
                    <td className="tnum px-4 py-2 text-right">{fmt(o.quantity - o.filled)}</td>
                    <td className="px-4 py-2 text-right">
                      <CancelOrderButton orderId={o.id} ticker={market.ticker} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function Book({
  title,
  levels,
  tone,
  reverse,
}: {
  title: string;
  levels: { price: number; quantity: number; orders: number }[];
  tone: "rose" | "emerald";
  reverse?: boolean;
}) {
  const rows = reverse ? [...levels].reverse() : levels;
  const color = tone === "rose" ? "text-rose-400" : "text-emerald-400";
  return (
    <div>
      <div className="flex justify-between px-1 text-xs text-zinc-500">
        <span>{title}</span>
        <span>size</span>
      </div>
      {rows.length === 0 ? (
        <p className="px-1 py-2 text-xs text-zinc-600">— empty —</p>
      ) : (
        <ul className="mt-1 space-y-0.5 text-sm">
          {rows.map((l) => (
            <li key={l.price} className="flex justify-between px-1">
              <span className={`tnum ${color}`}>{fmt(l.price)}</span>
              <span className="tnum text-zinc-300">{fmt(l.quantity)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

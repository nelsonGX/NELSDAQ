import Link from "next/link";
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
import { fmt, timeAgo } from "@/lib/format";
import { TradePanel } from "@/components/trade-panel";
import { CancelOrderButton } from "@/components/cancel-order-button";
import { ClosePositionButton } from "@/components/close-position-button";
import { CandleChart } from "@/components/candle-chart";
import { LiveRefresh, LiveDot } from "@/components/live-refresh";

export default async function MarketPage(props: {
  params: Promise<{ ticker: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const { ticker } = await props.params;
  const market = getMarketByTicker(ticker);
  if (!market) notFound();

  const { bids, asks } = getOrderBook(market.id);
  const trades = getRecentTrades(market.id, 24);
  const series = getTradeSeries(market.id);
  const cash = getCashBalance(user.sub);
  const myOrders = getUserOpenOrders(user.sub, market.id);
  const position =
    getUserPositions(user.sub).find((p) => p.market_id === market.id) ?? null;

  return (
    <div className="space-y-6">
      <LiveRefresh intervalMs={3000} />

      {/* Market header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <Link href="/markets" className="text-sm text-muted hover:text-text">
            ←
          </Link>
          <h1 className="text-2xl font-bold tracking-tight">{market.ticker}</h1>
          <span className="text-muted">{market.name}</span>
          <LiveDot />
        </div>
        <div className="text-right">
          <p className="eyebrow">Mark price</p>
          <p className="tnum text-xl font-semibold">{fmt(market.mark_price)} cr</p>
        </div>
      </div>

      {market.description && (
        <p className="max-w-2xl text-sm text-muted">{market.description}</p>
      )}

      {/* Position banner */}
      {position && (
        <div className="card flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-sm">
          <span className={position.dir === 1 ? "badge badge-up" : "badge badge-down"}>
            {position.dir === 1 ? "LONG" : "SHORT"} {fmt(position.size)}
          </span>
          <Meta label="Leverage" value={`${position.leverage}×`} />
          <Meta label="Entry" value={fmt(position.entry)} />
          <Meta
            label="Liq."
            value={position.liq_price ? fmt(position.liq_price) : "—"}
            tone="warn"
          />
          <Meta label="Margin" value={fmt(position.equity)} />
          <Meta
            label="uPnL"
            value={`${position.upnl >= 0 ? "+" : ""}${fmt(position.upnl)}`}
            tone={position.upnl >= 0 ? "up" : "down"}
          />
          <span className="ml-auto">
            <ClosePositionButton marketId={market.id} ticker={market.ticker} />
          </span>
        </div>
      )}

      <CandleChart trades={series} />

      {/* Trading grid: book + ticket (reactive island) | recent trades */}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <TradePanel
            marketId={market.id}
            ticker={market.ticker}
            markPrice={market.mark_price}
            cash={cash}
            position={
              position
                ? {
                    dir: position.dir,
                    size: position.size,
                    entry: position.entry,
                    equity: position.equity,
                    leverage: position.leverage,
                    liq_price: position.liq_price,
                  }
                : null
            }
            bids={bids.map((b) => ({ price: b.price, quantity: b.quantity }))}
            asks={asks.map((a) => ({ price: a.price, quantity: a.quantity }))}
          />
        </div>

        <div className="card p-4">
          <h2 className="mb-3 eyebrow">Recent trades</h2>
          {trades.length === 0 ? (
            <p className="text-sm text-muted">No trades yet.</p>
          ) : (
            <>
              <div className="flex justify-between px-1 pb-1.5 text-xs text-faint">
                <span>Price</span>
                <span>Size</span>
                <span>Time</span>
              </div>
              <ul className="space-y-0.5 text-sm">
                {trades.map((t) => (
                  <li
                    key={t.id}
                    className="flex justify-between rounded px-1 py-0.5 hover:bg-white/[0.03]"
                  >
                    <span className="tnum">{fmt(t.price)}</span>
                    <span className="tnum text-muted">{fmt(t.quantity)}</span>
                    <span className="text-faint">{timeAgo(t.created_at)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>

      {/* Your open orders */}
      <div>
        <h2 className="mb-3 text-lg font-semibold tracking-tight">
          Your open orders
        </h2>
        {myOrders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">
            No open orders for {market.ticker}.
          </div>
        ) : (
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-faint">
                    <th className="px-4 py-2.5 font-medium">Side</th>
                    <th className="px-4 py-2.5 font-medium">Kind</th>
                    <th className="px-4 py-2.5 text-right font-medium">Price</th>
                    <th className="px-4 py-2.5 text-right font-medium">Remaining</th>
                    <th className="px-4 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {myOrders.map((o) => (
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
                        <CancelOrderButton orderId={o.id} ticker={market.ticker} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Meta({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: string;
  tone?: "neutral" | "up" | "down" | "warn";
}) {
  const toneClass =
    tone === "up"
      ? "text-up"
      : tone === "down"
        ? "text-down"
        : tone === "warn"
          ? "text-warn"
          : "text-text";
  return (
    <span className="flex flex-col leading-tight">
      <span className="text-xs text-faint">{label}</span>
      <span className={`tnum ${toneClass}`}>{value}</span>
    </span>
  );
}

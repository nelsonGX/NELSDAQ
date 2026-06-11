import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import {
  getCashBalance,
  getMarketByTicker,
  getMarketStats,
  getOrderBook,
  getRecentTrades,
  getTradeSeries,
  getUserOpenOrders,
  getUserPositions,
} from "@/lib/exchange/queries";
import { fmt } from "@/lib/format";
import { TradeTerminal } from "@/components/trade-terminal";
import { PositionsOrders } from "@/components/positions-orders";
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
  const trades = getRecentTrades(market.id, 40);
  const series = getTradeSeries(market.id);
  const cash = getCashBalance(user.sub);
  const myOrders = getUserOpenOrders(user.sub, market.id);
  const position =
    getUserPositions(user.sub).find((p) => p.market_id === market.id) ?? null;

  // ── 24h ticker stats (computed in the server-only query layer) ───
  const stats = getMarketStats(market.id, market.mark_price);
  const changeAbs = stats.change_24h;
  const changePct =
    stats.open_24h != null && stats.open_24h > 0
      ? (changeAbs! / stats.open_24h) * 100
      : null;
  const up = (changePct ?? 0) >= 0;

  return (
    <div className="space-y-4">
      <LiveRefresh intervalMs={3000} />

      {/* ── Ticker bar ── */}
      <div className="card flex flex-wrap items-center gap-x-8 gap-y-4 px-4 py-3.5">
        <div className="flex items-center gap-3">
          <Link
            href="/markets"
            className="text-muted transition-colors hover:text-text"
            aria-label="Back to markets"
          >
            ←
          </Link>
          <CoinIcon ticker={market.ticker} />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold tracking-tight">
                {market.ticker}
                <span className="text-faint">USDT</span>
              </h1>
              <LiveDot />
            </div>
            <p className="text-xs text-muted">{market.name} · Perpetual</p>
          </div>
        </div>

        <div className="flex flex-col">
          <span
            className={`tnum text-2xl font-bold ${up ? "text-up" : "text-down"}`}
          >
            {fmt(market.mark_price)}
          </span>
          <span className="text-[11px] text-faint">Last price (cr)</span>
        </div>

        <Stat
          label="24h Change"
          value={
            changePct == null
              ? "—"
              : `${up ? "+" : ""}${fmt(Math.round(changeAbs!))} / ${up ? "+" : ""}${changePct.toFixed(2)}%`
          }
          tone={changePct == null ? "neutral" : up ? "up" : "down"}
        />
        <Stat label="24h High" value={stats.high_24h != null ? fmt(stats.high_24h) : "—"} />
        <Stat label="24h Low" value={stats.low_24h != null ? fmt(stats.low_24h) : "—"} />
        <Stat label="24h Volume" value={fmt(stats.volume_24h)} />
        <Stat label="Open Interest" value={fmt(stats.open_interest)} />
      </div>

      {market.description && (
        <p className="max-w-3xl text-sm text-muted">{market.description}</p>
      )}

      {/* ── Main terminal: chart | book + ticket ── */}
      <div className="grid gap-4 xl:grid-cols-12">
        <div className="xl:col-span-7">
          <CandleChart trades={series} />
        </div>
        <div className="xl:col-span-5">
          <TradeTerminal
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
            trades={trades.map((t) => ({
              id: t.id,
              price: t.price,
              quantity: t.quantity,
              created_at: t.created_at,
            }))}
          />
        </div>
      </div>

      {/* ── Positions / open orders ── */}
      <PositionsOrders
        marketId={market.id}
        ticker={market.ticker}
        position={
          position
            ? {
                dir: position.dir,
                size: position.size,
                entry: position.entry,
                mark: position.mark,
                equity: position.equity,
                upnl: position.upnl,
                leverage: position.leverage,
                liq_price: position.liq_price,
              }
            : null
        }
        orders={myOrders.map((o) => ({
          id: o.id,
          side: o.side,
          role: o.role,
          price: o.price,
          leverage: o.leverage,
          quantity: o.quantity,
          filled: o.filled,
        }))}
      />
    </div>
  );
}

/** Gradient coin badge seeded by ticker — matches the markets list. */
function CoinIcon({ ticker }: { ticker: string }) {
  let h = 0;
  for (let i = 0; i < ticker.length; i++) h = (h * 31 + ticker.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  return (
    <span
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-black/85"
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

function Stat({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: string;
  tone?: "neutral" | "up" | "down";
}) {
  const c =
    tone === "up" ? "text-up" : tone === "down" ? "text-down" : "text-text";
  return (
    <div className="flex flex-col leading-tight">
      <span className="text-[11px] text-faint">{label}</span>
      <span className={`tnum text-sm font-medium ${c}`}>{value}</span>
    </div>
  );
}

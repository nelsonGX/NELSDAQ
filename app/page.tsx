import Link from "next/link";
import { getCurrentUser } from "@/lib/auth/session";
import {
  getCashBalance,
  getUserOpenOrders,
  getUserPositions,
} from "@/lib/exchange/queries";
import { credits, fmt } from "@/lib/format";
import { CancelOrderButton } from "@/components/cancel-order-button";
import { ClosePositionButton } from "@/components/close-position-button";

export default async function Home() {
  const user = await getCurrentUser();

  if (!user) {
    return (
      <div className="mx-auto max-w-2xl py-16 text-center">
        <h1 className="text-4xl font-bold tracking-tight">
          Welcome to <span className="text-emerald-400">NELSDAQ</span>
        </h1>
        <p className="mt-4 text-lg text-zinc-400">
          Go long or short with leverage on member-created perp markets. Top up with
          group credits and trade against your friends.
        </p>
        <Link
          href="/api/auth/login"
          className="mt-8 inline-block rounded bg-indigo-600 px-6 py-3 font-semibold text-white hover:bg-indigo-500"
        >
          Log in with Discord
        </Link>
      </div>
    );
  }

  const cash = getCashBalance(user.sub);
  const positions = getUserPositions(user.sub);
  const openOrders = getUserOpenOrders(user.sub);
  const positionEquity = positions.reduce((s, p) => s + p.equity, 0);
  const openUpnl = positions.reduce((s, p) => s + p.upnl, 0);

  return (
    <div className="space-y-8">
      <section className="grid gap-4 sm:grid-cols-3">
        <Card label="Cash" value={credits(cash)} accent="emerald" />
        <Card label="Position equity" value={credits(positionEquity)} />
        <Card label="Net worth" value={credits(cash + positionEquity)} />
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">
            Open positions{" "}
            {positions.length > 0 && (
              <span className={`tnum text-sm ${openUpnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                ({openUpnl >= 0 ? "+" : ""}
                {fmt(openUpnl)} cr uPnL)
              </span>
            )}
          </h2>
          <Link href="/markets" className="text-sm text-indigo-400 hover:text-indigo-300">
            Browse markets →
          </Link>
        </div>
        {positions.length === 0 ? (
          <Empty>
            No open positions.{" "}
            <Link href="/markets" className="text-indigo-400">Open one</Link>.
          </Empty>
        ) : (
          <div className="overflow-hidden rounded-lg border border-white/10">
            <table className="w-full text-sm">
              <thead className="bg-white/5 text-left text-zinc-400">
                <tr>
                  <th className="px-4 py-2">Market</th>
                  <th className="px-4 py-2">Side</th>
                  <th className="px-4 py-2 text-right">Size</th>
                  <th className="px-4 py-2 text-right">Entry</th>
                  <th className="px-4 py-2 text-right">Mark</th>
                  <th className="px-4 py-2 text-right">Liq.</th>
                  <th className="px-4 py-2 text-right">Margin</th>
                  <th className="px-4 py-2 text-right">uPnL</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {positions.map((p) => (
                  <tr key={p.market_id} className="border-t border-white/5">
                    <td className="px-4 py-2">
                      <Link href={`/markets/${p.ticker}`} className="font-medium text-emerald-300">
                        {p.ticker}
                      </Link>
                      <span className="ml-2 tnum text-xs text-zinc-500">{p.leverage}×</span>
                    </td>
                    <td className={`px-4 py-2 ${p.dir === 1 ? "text-emerald-400" : "text-rose-400"}`}>
                      {p.dir === 1 ? "LONG" : "SHORT"}
                    </td>
                    <td className="tnum px-4 py-2 text-right">{fmt(p.size)}</td>
                    <td className="tnum px-4 py-2 text-right">{fmt(p.entry)}</td>
                    <td className="tnum px-4 py-2 text-right">{fmt(p.mark)}</td>
                    <td className="tnum px-4 py-2 text-right text-amber-300/80">
                      {p.liq_price ? fmt(p.liq_price) : "—"}
                    </td>
                    <td className="tnum px-4 py-2 text-right text-zinc-400">{fmt(p.equity)}</td>
                    <td className={`tnum px-4 py-2 text-right ${p.upnl >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                      {p.upnl >= 0 ? "+" : ""}
                      {fmt(p.upnl)}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <ClosePositionButton marketId={p.market_id} ticker={p.ticker} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Open orders</h2>
        {openOrders.length === 0 ? (
          <Empty>No open orders.</Empty>
        ) : (
          <div className="overflow-hidden rounded-lg border border-white/10">
            <table className="w-full text-sm">
              <thead className="bg-white/5 text-left text-zinc-400">
                <tr>
                  <th className="px-4 py-2">Market</th>
                  <th className="px-4 py-2">Side</th>
                  <th className="px-4 py-2">Kind</th>
                  <th className="px-4 py-2 text-right">Price</th>
                  <th className="px-4 py-2 text-right">Remaining</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {openOrders.map((o) => (
                  <tr key={o.id} className="border-t border-white/5">
                    <td className="px-4 py-2">
                      <Link href={`/markets/${o.ticker}`} className="font-medium text-emerald-300">
                        {o.ticker}
                      </Link>
                    </td>
                    <td className={`px-4 py-2 ${o.side === "BUY" ? "text-emerald-400" : "text-rose-400"}`}>
                      {o.side === "BUY" ? "Long/Buy" : "Short/Sell"}
                    </td>
                    <td className="px-4 py-2 text-zinc-400">
                      {o.role === "OPEN" ? `Open ${o.leverage}×` : "Close"}
                    </td>
                    <td className="tnum px-4 py-2 text-right">{o.price ? fmt(o.price) : "mkt"}</td>
                    <td className="tnum px-4 py-2 text-right">{fmt(o.quantity - o.filled)}</td>
                    <td className="px-4 py-2 text-right">
                      <CancelOrderButton orderId={o.id} ticker={o.ticker} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Card({ label, value, accent }: { label: string; value: string; accent?: "emerald" }) {
  return (
    <div className="rounded-lg border border-white/10 bg-[#0d1117] p-4">
      <p className="text-xs uppercase tracking-wide text-zinc-500">{label}</p>
      <p className={`tnum mt-1 text-2xl font-semibold ${accent === "emerald" ? "text-emerald-400" : ""}`}>
        {value}
      </p>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-white/10 px-4 py-8 text-center text-sm text-zinc-500">
      {children}
    </div>
  );
}

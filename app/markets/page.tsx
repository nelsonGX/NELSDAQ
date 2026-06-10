import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { getInsuranceFund, listMarkets } from "@/lib/exchange/queries";
import { credits, fmt } from "@/lib/format";

export default async function MarketsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const markets = listMarkets();
  const fund = getInsuranceFund();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Markets</h1>
        <Link
          href="/markets/new"
          className="rounded bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
        >
          + New market
        </Link>
      </div>

      <p className="rounded border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200/90">
        ⚠ Leveraged perps on member-invented tickers. There&apos;s no underlying — price
        is whatever traders push it to, PnL is zero-sum between longs and shorts, and at
        up to 25× a small move can liquidate you. You can lose your whole margin. Trade
        for fun, with credits you&apos;re fine losing. Insurance fund: {credits(fund)}.
      </p>

      {markets.length === 0 ? (
        <div className="rounded-lg border border-dashed border-white/10 px-4 py-12 text-center text-zinc-500">
          No markets yet.{" "}
          <Link href="/markets/new" className="text-indigo-400">Create the first one.</Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-white/10">
          <table className="w-full text-sm">
            <thead className="bg-white/5 text-left text-zinc-400">
              <tr>
                <th className="px-4 py-2.5">Ticker</th>
                <th className="px-4 py-2.5">Name</th>
                <th className="px-4 py-2.5 text-right">Mark</th>
                <th className="px-4 py-2.5 text-right">24h</th>
                <th className="px-4 py-2.5 text-right">Open interest</th>
              </tr>
            </thead>
            <tbody>
              {markets.map((m) => (
                <tr key={m.id} className="border-t border-white/5 hover:bg-white/5">
                  <td className="px-4 py-2.5">
                    <Link href={`/markets/${m.ticker}`} className="font-semibold text-emerald-300">
                      {m.ticker}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 text-zinc-300">{m.name}</td>
                  <td className="tnum px-4 py-2.5 text-right">{fmt(m.mark_price)}</td>
                  <td
                    className={`tnum px-4 py-2.5 text-right ${
                      m.change_24h == null ? "text-zinc-500" : m.change_24h >= 0 ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {m.change_24h == null ? "—" : `${m.change_24h >= 0 ? "+" : ""}${fmt(m.change_24h)}`}
                  </td>
                  <td className="tnum px-4 py-2.5 text-right text-zinc-400">{fmt(m.open_interest)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

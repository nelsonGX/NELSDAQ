import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { getInsuranceFund, listMarkets } from "@/lib/exchange/queries";
import { credits } from "@/lib/format";
import { MarketsTable } from "@/components/markets-table";
import { LiveRefresh } from "@/components/live-refresh";

export default async function MarketsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const markets = listMarkets();
  const fund = getInsuranceFund();

  return (
    <div className="space-y-6">
      <LiveRefresh intervalMs={6000} />

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Markets</h1>
          <p className="mt-1 text-sm text-muted">
            Leveraged perps on member-invented tickers · {markets.length}{" "}
            {markets.length === 1 ? "market" : "markets"}
          </p>
        </div>
        <div className="flex items-center gap-4">
          <div className="hidden text-right sm:block">
            <p className="eyebrow">Insurance fund</p>
            <p className="tnum text-sm font-semibold text-brand">{credits(fund)}</p>
          </div>
          <Link href="/markets/new" className="btn btn-primary">
            <span aria-hidden>+</span> New market
          </Link>
        </div>
      </header>

      <div className="flex items-start gap-2.5 rounded-lg border border-warn/20 bg-warn/[0.06] px-3.5 py-2.5 text-xs text-warn/90">
        <span aria-hidden className="mt-px text-sm">⚠</span>
        <p>
          There&apos;s no underlying — price is whatever traders push it to, and
          PnL is zero-sum between longs and shorts. Trade for fun, with credits
          you&apos;re fine losing.
        </p>
      </div>

      {markets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line px-4 py-16 text-center text-muted">
          <p>No markets yet.</p>
          <Link href="/markets/new" className="mt-3 inline-block text-brand hover:underline">
            Create the first one →
          </Link>
        </div>
      ) : (
        <MarketsTable
          markets={markets.map((m) => ({
            id: m.id,
            ticker: m.ticker,
            name: m.name,
            mark_price: m.mark_price,
            change_24h: m.change_24h,
            open_interest: m.open_interest,
          }))}
        />
      )}
    </div>
  );
}

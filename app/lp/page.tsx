import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { getCashBalance } from "@/lib/exchange/queries";
import { getLpPoolView } from "@/lib/exchange/engine";
import { credits } from "@/lib/format";
import { LpDepositForm, LpWithdrawForm } from "@/components/wallet-forms";
import { LiveRefresh } from "@/components/live-refresh";

export default async function LpPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const cash = getCashBalance(user.sub);
  const lp = getLpPoolView(user.sub);
  const userSharePct = lp.totalShares > 0 ? (lp.userShares / lp.totalShares) * 100 : 0;

  return (
    <div className="space-y-6">
      <LiveRefresh intervalMs={6000} />

      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Market making</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Liquidity Provider</h1>
        </div>
        <div className="text-right">
          <p className="eyebrow">Your LP shares</p>
          <p className="tnum text-xl font-semibold text-brand">{credits(lp.userShares)}</p>
        </div>
      </header>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Pool value" value={credits(lp.poolValue)} emphasis />
        <Stat label="Free cash" value={credits(lp.freeCash)} />
        <Stat label="Reserved margin" value={credits(lp.reserved)} />
        <Stat label="Position equity" value={credits(lp.equity)} />
      </section>

      <section className="grid gap-5 lg:grid-cols-3">
        <div className="card p-6">
          <h2 className="mb-1 font-semibold text-brand">Your stake</h2>
          <dl className="mt-4 space-y-2 text-sm">
            <Row label="Available cash" value={credits(cash)} />
            <Row label="Your shares" value={credits(lp.userShares)} />
            <Row label="Total shares" value={credits(lp.totalShares)} />
            <Row label="Pool share" value={`${userSharePct.toFixed(2)}%`} />
            <Row label="Withdrawable now" value={credits(Math.min(lp.userShares, lp.withdrawable))} />
          </dl>
        </div>

        <div className="card p-6">
          <h2 className="mb-1 font-semibold">Deposit</h2>
          <p className="mb-4 text-xs text-faint">
            Moves NELSDAQ cash into the shared LP account used for automatic quotes.
          </p>
          <LpDepositForm />
        </div>

        <div className="card p-6">
          <h2 className="mb-1 font-semibold">Withdraw</h2>
          <p className="mb-4 text-xs text-faint">
            Withdraws free LP cash. Capital reserved for quotes or open LP positions stays locked.
          </p>
          <LpWithdrawForm />
        </div>
      </section>

      <section className="rounded-xl border border-warn/25 bg-warn/[0.07] px-4 py-3 text-xs text-warn/90">
        LP capital backs the internal quote account. It can be used as margin for fills and can lose money when
        traders trade against it.
      </section>
    </div>
  );
}

function Stat({
  label,
  value,
  emphasis,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
}) {
  return (
    <div className="card p-5">
      <p className="eyebrow">{label}</p>
      <p className={`tnum mt-2 font-semibold ${emphasis ? "text-3xl text-brand" : "text-2xl"}`}>
        {value}
      </p>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-faint">{label}</dt>
      <dd className="tnum text-right">{value}</dd>
    </div>
  );
}

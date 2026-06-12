import { redirect } from "next/navigation";
import { getCurrentUser, getLiveUserInfo } from "@/lib/auth/session";
import { getCashBalance, getInsuranceFund, getLedger } from "@/lib/exchange/queries";
import { getLpPoolView } from "@/lib/exchange/engine";
import { credits } from "@/lib/format";
import { CashoutForm, LpDepositForm, LpWithdrawForm, TopupForm } from "@/components/wallet-forms";

const TOPUP_BANNER: Record<string, { text: string; tone: "up" | "down" | "neutral" }> = {
  success: { text: "Top-up complete — your cash balance has been updated.", tone: "up" },
  cancelled: { text: "Top-up cancelled. No credits were charged.", tone: "neutral" },
  failed: { text: "Top-up didn't go through. No credits were charged.", tone: "down" },
  error: {
    text: "We couldn't confirm that payment. If you were charged, it will reconcile shortly.",
    tone: "down",
  },
};

const LABELS: Record<string, string> = {
  TOPUP: "Top-up",
  CASHOUT: "Cash-out",
  CASHOUT_REFUND: "Cash-out refund",
  ORDER_HOLD: "Margin posted",
  ORDER_REFUND: "Margin refund",
  LP_DEPOSIT: "LP deposit",
  LP_WITHDRAW: "LP withdrawal",
  LP_FUNDING: "LP funding",
  CLOSE_PNL: "Position closed",
  LIQUIDATION_ADL: "Auto-deleverage",
  LIQUIDATION: "Liquidation",
  LISTING_FEE: "Market listing fee",
};

export default async function WalletPage(props: {
  searchParams: Promise<{ topup?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const { topup } = await props.searchParams;
  const banner = topup ? TOPUP_BANNER[topup] : null;

  const cash = getCashBalance(user.sub);
  const info = await getLiveUserInfo();
  const ledger = getLedger(user.sub, 50);
  const lp = getLpPoolView(user.sub);
  const insuranceFund = getInsuranceFund();
  const userLpValue =
    lp.totalShares > 0 ? Math.floor((lp.poolValue * lp.userShares) / lp.totalShares) : 0;
  const accountedValue = cash + userLpValue;

  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow">Balances</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Wallet</h1>
      </header>

      {banner && (
        <p
          className={`rounded-xl border px-4 py-3 text-sm ${
            banner.tone === "up"
              ? "border-up/40 bg-up/10 text-up"
              : banner.tone === "down"
                ? "border-down/40 bg-down/10 text-down"
                : "border-line-strong bg-white/5 text-muted"
          }`}
        >
          {banner.text}
        </p>
      )}

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-5">
          <p className="eyebrow">NELSDAQ cash</p>
          <p className="tnum mt-2 text-3xl font-semibold text-brand">{credits(cash)}</p>
          <p className="mt-1 text-xs text-faint">Available to trade with</p>
        </div>
        <div className="card p-5">
          <p className="eyebrow">LP value</p>
          <p className="tnum mt-2 text-3xl font-semibold">{credits(userLpValue)}</p>
          <p className="mt-1 text-xs text-faint">{credits(lp.userShares)} shares</p>
        </div>
        <div className="card p-5">
          <p className="eyebrow">Account value</p>
          <p className="tnum mt-2 text-3xl font-semibold">{credits(accountedValue)}</p>
          <p className="mt-1 text-xs text-faint">Cash plus current LP value</p>
        </div>
        <div className="card p-5">
          <p className="eyebrow">Group credits</p>
          <p className="tnum mt-2 text-3xl font-semibold">
            {info ? credits(info.credits) : "—"}
          </p>
          <p className="mt-1 text-xs text-faint">Your balance outside NELSDAQ</p>
        </div>
      </section>

      <section className="grid gap-5 sm:grid-cols-2">
        <div className="card p-6">
          <h2 className="mb-1 font-semibold text-brand">Top up</h2>
          <p className="mb-4 text-xs text-faint">Move group credits into NELSDAQ.</p>
          <TopupForm />
        </div>
        <div className="card p-6">
          <h2 className="mb-1 font-semibold">Cash out</h2>
          <p className="mb-4 text-xs text-faint">Send NELSDAQ cash back to credits.</p>
          <CashoutForm />
        </div>
      </section>

      <section className="grid gap-5 lg:grid-cols-3">
        <div className="card p-6 lg:col-span-1">
          <h2 className="mb-1 font-semibold text-brand">Liquidity provider</h2>
          <dl className="mt-4 space-y-2 text-sm">
            <LpRow label="Pool value" value={credits(lp.poolValue)} />
            <LpRow label="Your LP value" value={credits(userLpValue)} />
            <LpRow label="Free cash" value={credits(lp.freeCash)} />
            <LpRow label="Reserved" value={credits(lp.reserved)} />
            <LpRow label="Position equity" value={credits(lp.equity)} />
            <LpRow label="Total shares" value={credits(lp.totalShares)} />
          </dl>
        </div>
        <div className="card p-6">
          <h2 className="mb-1 font-semibold text-brand">Insurance fund</h2>
          <p className="tnum mt-4 text-3xl font-semibold">{credits(insuranceFund)}</p>
          <p className="mt-2 text-xs text-faint">
            Liquidation margin held by the exchange to cover bad debt.
          </p>
        </div>
        <div className="card p-6">
          <h2 className="mb-1 font-semibold">Deposit to LP</h2>
          <p className="mb-4 text-xs text-faint">Moves available NELSDAQ cash into shared market-making capital.</p>
          <LpDepositForm />
        </div>
        <div className="card p-6">
          <h2 className="mb-1 font-semibold">Withdraw from LP</h2>
          <p className="mb-4 text-xs text-faint">Withdraws free LP cash. Capital in open LP positions stays locked.</p>
          <LpWithdrawForm />
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold tracking-tight">History</h2>
        {ledger.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">
            No transactions yet.
          </div>
        ) : (
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-faint">
                    <th className="px-4 py-2.5 font-medium">Type</th>
                    <th className="px-4 py-2.5 font-medium">Note</th>
                    <th className="px-4 py-2.5 text-right font-medium">Amount</th>
                    <th className="px-4 py-2.5 text-right font-medium">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((e) => (
                    <tr
                      key={e.id}
                      className="border-b border-line/60 last:border-0 hover:bg-white/[0.02]"
                    >
                      <td className="px-4 py-3 font-medium">{LABELS[e.type] ?? e.type}</td>
                      <td className="px-4 py-3 text-muted">{e.note}</td>
                      <td
                        className={`tnum px-4 py-3 text-right font-medium ${
                          e.amount >= 0 ? "text-up" : "text-down"
                        }`}
                      >
                        {e.amount >= 0 ? "+" : ""}
                        {e.amount.toLocaleString()}
                      </td>
                      <td className="tnum px-4 py-3 text-right text-muted">
                        {e.balance_after.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function LpRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-faint">{label}</dt>
      <dd className="tnum text-right">{value}</dd>
    </div>
  );
}

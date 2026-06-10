import { redirect } from "next/navigation";
import { getCurrentUser, getLiveUserInfo } from "@/lib/auth/session";
import { getCashBalance, getLedger } from "@/lib/exchange/queries";
import { credits } from "@/lib/format";
import { CashoutForm, TopupForm } from "@/components/wallet-forms";

const TOPUP_BANNER: Record<string, { text: string; tone: string }> = {
  success: { text: "Top-up complete — your cash balance has been updated.", tone: "emerald" },
  cancelled: { text: "Top-up cancelled. No credits were charged.", tone: "zinc" },
  failed: { text: "Top-up didn't go through. No credits were charged.", tone: "rose" },
  error: { text: "We couldn't confirm that payment. If you were charged, it will reconcile shortly.", tone: "rose" },
};

const LABELS: Record<string, string> = {
  TOPUP: "Top-up",
  CASHOUT: "Cash-out",
  CASHOUT_REFUND: "Cash-out refund",
  ORDER_HOLD: "Margin posted",
  ORDER_REFUND: "Margin refund",
  CLOSE_PNL: "Position closed",
  ADL: "Auto-deleverage",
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

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold">Wallet</h1>

      {banner && (
        <p
          className={`rounded border px-4 py-3 text-sm ${
            banner.tone === "emerald"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
              : banner.tone === "rose"
                ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                : "border-white/15 bg-white/5 text-zinc-300"
          }`}
        >
          {banner.text}
        </p>
      )}

      <section className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border border-white/10 bg-[#0d1117] p-4">
          <p className="text-xs uppercase tracking-wide text-zinc-500">NELSDAQ cash</p>
          <p className="tnum mt-1 text-2xl font-semibold text-emerald-400">{credits(cash)}</p>
        </div>
        <div className="rounded-lg border border-white/10 bg-[#0d1117] p-4">
          <p className="text-xs uppercase tracking-wide text-zinc-500">Group credits</p>
          <p className="tnum mt-1 text-2xl font-semibold">
            {info ? credits(info.credits) : "—"}
          </p>
        </div>
      </section>

      <section className="grid gap-6 sm:grid-cols-2">
        <div className="rounded-lg border border-white/10 bg-[#0d1117] p-6">
          <h2 className="mb-4 font-semibold text-emerald-300">Top up</h2>
          <TopupForm />
        </div>
        <div className="rounded-lg border border-white/10 bg-[#0d1117] p-6">
          <h2 className="mb-4 font-semibold">Cash out</h2>
          <CashoutForm />
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">History</h2>
        {ledger.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/10 px-4 py-8 text-center text-sm text-zinc-500">
            No transactions yet.
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-white/10">
            <table className="w-full text-sm">
              <thead className="bg-white/5 text-left text-zinc-400">
                <tr>
                  <th className="px-4 py-2">Type</th>
                  <th className="px-4 py-2">Note</th>
                  <th className="px-4 py-2 text-right">Amount</th>
                  <th className="px-4 py-2 text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((e) => (
                  <tr key={e.id} className="border-t border-white/5">
                    <td className="px-4 py-2 text-zinc-300">{LABELS[e.type] ?? e.type}</td>
                    <td className="px-4 py-2 text-zinc-500">{e.note}</td>
                    <td
                      className={`tnum px-4 py-2 text-right ${
                        e.amount >= 0 ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {e.amount >= 0 ? "+" : ""}
                      {e.amount.toLocaleString()}
                    </td>
                    <td className="tnum px-4 py-2 text-right text-zinc-300">
                      {e.balance_after.toLocaleString()}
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

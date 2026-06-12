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
import { LiveRefresh } from "@/components/live-refresh";

export default async function Home() {
  const user = await getCurrentUser();

  if (!user) return <Landing />;

  const cash = getCashBalance(user.sub);
  const positions = getUserPositions(user.sub);
  const openOrders = getUserOpenOrders(user.sub);
  const positionEquity = positions.reduce((s, p) => s + p.equity, 0);
  const openUpnl = positions.reduce((s, p) => s + p.upnl, 0);
  const netWorth = cash + positionEquity;
  const displayName = user.global_name || user.username || "Trader";

  return (
    <div className="space-y-10">
      <LiveRefresh intervalMs={5000} />
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Portfolio</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">
            Welcome back, {displayName}
          </h1>
        </div>
        <Link href="/markets" className="btn btn-primary">
          Trade markets
          <span aria-hidden>→</span>
        </Link>
      </header>

      <section className="grid gap-4 sm:grid-cols-3">
        <Stat label="Net worth" value={credits(netWorth)} emphasis index={0} />
        <Stat label="Available cash" value={credits(cash)} index={1} />
        <Stat
          label="Unrealized PnL"
          value={`${openUpnl >= 0 ? "+" : ""}${credits(openUpnl)}`}
          tone={positions.length === 0 ? "neutral" : openUpnl >= 0 ? "up" : "down"}
          index={2}
        />
      </section>

      <section>
        <SectionHead
          title="Open positions"
          right={
            positions.length > 0 ? (
              <span className="text-sm text-muted">
                {positions.length} position{positions.length === 1 ? "" : "s"} ·{" "}
                equity {credits(positionEquity)}
              </span>
            ) : null
          }
        />
        {positions.length === 0 ? (
          <Empty>
            No open positions yet.{" "}
            <Link href="/markets" className="text-brand hover:underline">
              Browse markets
            </Link>{" "}
            to open one.
          </Empty>
        ) : (
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-faint">
                    <Th>Market</Th>
                    <Th>Side</Th>
                    <Th right>Size</Th>
                    <Th right>Entry</Th>
                    <Th right>Mark</Th>
                    <Th right>Liq.</Th>
                    <Th right>Margin</Th>
                    <Th right>uPnL</Th>
                    <Th right> </Th>
                  </tr>
                </thead>
                <tbody>
                  {positions.map((p) => (
                    <tr
                      key={p.market_id}
                      className="border-b border-line/60 last:border-0 transition-colors hover:bg-white/[0.02]"
                    >
                      <td className="px-4 py-3">
                        <Link
                          href={`/markets/${p.ticker}`}
                          className="font-semibold hover:text-brand"
                        >
                          {p.ticker}
                        </Link>
                        <span className="ml-2 tnum text-xs text-faint">
                          {p.leverage}×
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={p.dir === 1 ? "badge badge-up" : "badge badge-down"}>
                          {p.dir === 1 ? "LONG" : "SHORT"}
                        </span>
                      </td>
                      <Td right>{fmt(p.size)}</Td>
                      <Td right>{fmt(p.entry)}</Td>
                      <Td right>{fmt(p.mark)}</Td>
                      <td className="tnum px-4 py-3 text-right text-warn">
                        {p.liq_price ? fmt(p.liq_price) : "—"}
                      </td>
                      <Td right muted>
                        {fmt(p.equity)}
                      </Td>
                      <td
                        className={`tnum px-4 py-3 text-right font-medium ${
                          p.upnl >= 0 ? "text-up" : "text-down"
                        }`}
                      >
                        {p.upnl >= 0 ? "+" : ""}
                        {fmt(p.upnl)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <ClosePositionButton
                          marketId={p.market_id}
                          ticker={p.ticker}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      <section>
        <SectionHead title="Open orders" />
        {openOrders.length === 0 ? (
          <Empty>No resting orders.</Empty>
        ) : (
          <div className="card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-faint">
                    <Th>Market</Th>
                    <Th>Side</Th>
                    <Th>Kind</Th>
                    <Th right>Price</Th>
                    <Th right>Remaining</Th>
                    <Th right> </Th>
                  </tr>
                </thead>
                <tbody>
                  {openOrders.map((o) => (
                    <tr
                      key={o.id}
                      className="border-b border-line/60 last:border-0 transition-colors hover:bg-white/[0.02]"
                    >
                      <td className="px-4 py-3">
                        <Link
                          href={`/markets/${o.ticker}`}
                          className="font-semibold hover:text-brand"
                        >
                          {o.ticker}
                        </Link>
                      </td>
                      <td className={`px-4 py-3 font-medium ${o.side === "BUY" ? "text-up" : "text-down"}`}>
                        {o.side === "BUY" ? "Buy" : "Sell"}
                      </td>
                      <td className="px-4 py-3 text-muted">
                        {o.role === "OPEN" ? `Open ${o.leverage}×` : "Close"}
                      </td>
                      <Td right>{o.price ? fmt(o.price) : "Market"}</Td>
                      <Td right>{fmt(o.quantity - o.filled)}</Td>
                      <td className="px-4 py-3 text-right">
                        <CancelOrderButton orderId={o.id} ticker={o.ticker} />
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

/* ── Landing (logged out) ───────────────────────────────────────── */
function Landing() {
  return (
    <div className="mx-auto max-w-3xl py-16 text-center sm:py-24">
      <span className="badge mb-6 inline-flex">Members only · Discord login</span>
      <h1 className="text-balance text-4xl font-bold tracking-tight sm:text-5xl">
        Go long or short on{" "}
        <span className="text-brand">your friends&apos; markets</span>
      </h1>
      <p className="mx-auto mt-5 max-w-xl text-balance text-lg text-muted">
        NELSDAQ is the group&apos;s private leveraged-perpetuals exchange. Post
        collateral, trade up to 25×, and settle PnL one-to-one with group credits.
      </p>
      <div className="mt-9 flex items-center justify-center gap-3">
        <Link href="/api/auth/login" className="btn btn-primary px-6 py-3 text-base">
          Log in with Discord
        </Link>
      </div>
      <dl className="mx-auto mt-16 grid max-w-2xl gap-4 text-left sm:grid-cols-3">
        <Feature index={0} title="Zero-sum" body="Nothing is minted. Every credit you win comes from another trader." />
        <Feature index={1} title="Up to 25×" body="Isolated margin, marked to market on every fill." />
        <Feature index={2} title="1:1 with credits" body="Top up and cash out against group credits anytime." />
      </dl>
    </div>
  );
}

function Feature({
  title,
  body,
  index = 0,
}: {
  title: string;
  body: string;
  index?: number;
}) {
  return (
    <div
      className="card card-hover animate-rise p-4"
      style={{ "--rise-delay": `${index * 70}ms` } as React.CSSProperties}
    >
      <p className="font-semibold text-brand">{title}</p>
      <p className="mt-1 text-sm text-muted">{body}</p>
    </div>
  );
}

/* ── Small building blocks ──────────────────────────────────────── */
function Stat({
  label,
  value,
  emphasis,
  tone = "neutral",
  index = 0,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
  tone?: "neutral" | "up" | "down";
  index?: number;
}) {
  const toneClass =
    tone === "up" ? "text-up" : tone === "down" ? "text-down" : emphasis ? "text-text" : "text-text";
  return (
    <div
      className="card card-hover animate-rise p-5"
      style={{ "--rise-delay": `${index * 70}ms` } as React.CSSProperties}
    >
      <p className="eyebrow">{label}</p>
      <p className={`tnum mt-2 font-semibold ${emphasis ? "text-3xl" : "text-2xl"} ${toneClass}`}>
        {value}
      </p>
    </div>
  );
}

function SectionHead({
  title,
  right,
}: {
  title: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {right}
    </div>
  );
}

function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return (
    <th className={`px-4 py-2.5 font-medium ${right ? "text-right" : ""}`}>
      {children}
    </th>
  );
}

function Td({
  children,
  right,
  muted,
}: {
  children: React.ReactNode;
  right?: boolean;
  muted?: boolean;
}) {
  return (
    <td
      className={`tnum px-4 py-3 ${right ? "text-right" : ""} ${muted ? "text-muted" : ""}`}
    >
      {children}
    </td>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">
      {children}
    </div>
  );
}

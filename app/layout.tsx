import type { Metadata } from "next";
import Link from "next/link";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { getCurrentUser } from "@/lib/auth/session";
import { getCashBalance } from "@/lib/exchange/queries";
import { credits } from "@/lib/format";
import { Nav } from "@/components/nav";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "NELSDAQ — leveraged perps",
  description: "A private leveraged perpetuals exchange for the group.",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const user = await getCurrentUser();
  const cash = user ? getCashBalance(user.sub) : 0;
  const displayName = user?.global_name || user?.username || "Trader";
  const initial = displayName.charAt(0).toUpperCase();

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <header className="sticky top-0 z-40 border-b border-line bg-bg/80 backdrop-blur-xl">
          <div className="mx-auto flex w-full items-center gap-3 px-4 py-3">
            <Link href="/" className="group flex items-center gap-2">
              <span className="grid h-7 w-7 place-items-center rounded-md bg-brand text-[13px] font-black text-[var(--brand-ink)]">
                N
              </span>
              <span className="text-[15px] font-bold tracking-tight">
                NELSDAQ
              </span>
            </Link>

            {user && (
              <div className="ml-4">
                <Nav />
              </div>
            )}

            <div className="ml-auto flex items-center gap-2.5 text-sm">
              {user ? (
                <>
                  <Link
                    href="/wallet"
                    className="hidden items-center gap-2 rounded-lg border border-line bg-surface px-3 py-1.5 transition-colors hover:border-line-strong sm:flex"
                    title="NELSDAQ cash balance"
                  >
                    <span className="eyebrow">Cash</span>
                    <span className="tnum font-semibold text-brand">
                      {credits(cash)}
                    </span>
                  </Link>
                  <div className="flex items-center gap-2 rounded-lg px-1.5 py-1">
                    <span className="grid h-7 w-7 place-items-center rounded-full bg-surface-3 text-xs font-semibold text-muted">
                      {initial}
                    </span>
                    <span className="hidden text-muted lg:block">{displayName}</span>
                  </div>
                  <form action="/api/auth/logout" method="post">
                    <button type="submit" className="btn btn-ghost px-3 py-1.5 text-sm">
                      Log out
                    </button>
                  </form>
                </>
              ) : (
                <Link href="/api/auth/login" className="btn btn-primary text-sm">
                  Log in with Discord
                </Link>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8">
          {children}
        </main>

        <footer className="border-t border-line">
          <div className="mx-auto w-full max-w-6xl px-4 py-5 text-center text-xs text-faint">
            NELSDAQ · leveraged perps on member markets · 1 credit = 1 TWD ·
            zero-sum &amp; maintenance-guarded — trade with money you can afford to lose
          </div>
        </footer>
      </body>
    </html>
  );
}

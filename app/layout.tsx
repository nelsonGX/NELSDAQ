import type { Metadata } from "next";
import Link from "next/link";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { getCurrentUser } from "@/lib/auth/session";
import { getCashBalance } from "@/lib/exchange/queries";
import { credits } from "@/lib/format";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "NELSDAQ",
  description: "A private stock exchange for the group.",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const user = await getCurrentUser();
  const cash = user ? getCashBalance(user.sub) : 0;
  const displayName = user?.global_name || user?.username || "Trader";

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <header className="border-b border-white/10 bg-[#0d1117]">
          <nav className="mx-auto flex w-full max-w-6xl items-center gap-6 px-4 py-3">
            <Link href="/" className="text-lg font-bold tracking-tight text-emerald-400">
              NELSDAQ
            </Link>
            {user && (
              <div className="flex items-center gap-5 text-sm text-zinc-300">
                <Link href="/markets" className="hover:text-white">Markets</Link>
                <Link href="/markets/new" className="hover:text-white">New market</Link>
                <Link href="/wallet" className="hover:text-white">Wallet</Link>
              </div>
            )}
            <div className="ml-auto flex items-center gap-4 text-sm">
              {user ? (
                <>
                  <Link href="/wallet" className="tnum text-emerald-300 hover:text-emerald-200">
                    {credits(cash)}
                  </Link>
                  <span className="text-zinc-400">{displayName}</span>
                  <form action="/api/auth/logout" method="post">
                    <button className="rounded border border-white/15 px-2.5 py-1 text-zinc-300 hover:bg-white/5">
                      Log out
                    </button>
                  </form>
                </>
              ) : (
                <Link
                  href="/api/auth/login"
                  className="rounded bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-500"
                >
                  Log in with Discord
                </Link>
              )}
            </div>
          </nav>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">{children}</main>
        <footer className="border-t border-white/10 px-4 py-4 text-center text-xs text-zinc-500">
          NELSDAQ · leveraged perps on member markets · 1 credit = 1 TWD · zero-sum &
          liquidatable — trade with money you can lose
        </footer>
      </body>
    </html>
  );
}

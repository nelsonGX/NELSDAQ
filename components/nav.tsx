"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Dashboard" },
  { href: "/markets", label: "Markets" },
  { href: "/lp", label: "LP" },
  { href: "/wallet", label: "Wallet" },
] as const;

export function Nav() {
  const pathname = usePathname();

  return (
    <nav className="hidden items-center gap-1 md:flex">
      {LINKS.map((l) => {
        const active =
          l.href === "/" ? pathname === "/" : pathname.startsWith(l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            data-active={active}
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-muted transition-colors hover:bg-white/5 hover:text-text data-[active=true]:bg-white/[0.06] data-[active=true]:text-text"
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}

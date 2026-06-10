"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Invisible poller that keeps server-rendered data fresh: it calls
 * router.refresh() on an interval (and on tab refocus), so prices, the order
 * book, trades, positions and PnL update live without a manual reload.
 * Pauses while the tab is hidden to avoid pointless churn.
 */
export function LiveRefresh({ intervalMs = 4000 }: { intervalMs?: number }) {
  const router = useRouter();

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;

    const start = () => {
      if (timer) return;
      timer = setInterval(() => {
        if (!document.hidden) router.refresh();
      }, intervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        router.refresh();
        start();
      }
    };

    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [router, intervalMs]);

  return null;
}

/** Small "live" status pill — pairs with <LiveRefresh/> for visible feedback. */
export function LiveDot({ label = "Live" }: { label?: string }) {
  const [pulse, setPulse] = useState(false);
  useEffect(() => {
    const id = setInterval(() => setPulse((p) => !p), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-faint">
      <span
        className="h-1.5 w-1.5 rounded-full bg-up transition-opacity duration-700"
        style={{ opacity: pulse ? 1 : 0.35 }}
      />
      {label}
    </span>
  );
}

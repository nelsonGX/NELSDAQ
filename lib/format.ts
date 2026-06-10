export function fmt(n: number): string {
  return n.toLocaleString("en-US");
}

/** Integer credits → "1,234 cr" (1 credit = 1 TWD). */
export function credits(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return `${fmt(n)} cr`;
}

export function timeAgo(ms: number): string {
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

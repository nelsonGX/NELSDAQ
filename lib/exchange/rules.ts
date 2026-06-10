// Perp trading parameters + math. Plain constants (no server-only) so both server
// code and client components can import them. Tune to taste.
//
// All amounts are integer credits (1 credit = 1 TWD). A "contract" tracks 1 unit of
// the market's price; notional = size × price.

export const RULES = {
  MAX_LEVERAGE: 25,
  /** Maintenance margin rate: liquidate when equity ≤ notional × MMR. */
  MMR: 0.02,
  /** A single trade's price can't move more than this fraction from the last mark. */
  PRICE_BAND: 0.2,
  /** Small anti-spam fee to open a market (nothing is minted, so this is just clutter control). */
  LISTING_FEE: 50,
  MIN_PRICE: 1,
  MAX_PRICE: 1_000_000,
} as const;

export type Dir = 1 | -1;

/** Cash collateral required to open `qty` contracts at `price` with `leverage`. */
export function initialMargin(qty: number, price: number, leverage: number): number {
  return Math.ceil((qty * price) / leverage);
}

/** Maintenance margin for `qty` contracts at `mark`. */
export function maintenanceMargin(qty: number, mark: number): number {
  return Math.ceil(qty * mark * RULES.MMR);
}

/** Inclusive price range a trade may execute in, given the previous mark. */
export function bandRange(prevMark: number): { lo: number; hi: number } {
  return {
    lo: Math.max(RULES.MIN_PRICE, Math.floor(prevMark * (1 - RULES.PRICE_BAND))),
    hi: Math.ceil(prevMark * (1 + RULES.PRICE_BAND)),
  };
}

/** Unrealized PnL of a position (dir +1 long / −1 short) at `mark`. */
export function unrealizedPnl(dir: Dir, qty: number, entry: number, mark: number): number {
  return dir * (mark - entry) * qty;
}

/**
 * Price at which a position's equity hits maintenance margin (≈ liquidation).
 * Derived from: equity + dir·(M−mark)·qty = qty·M·MMR.
 * Returns null when it can't be liquidated by an adverse move (shouldn't happen).
 */
export function liquidationPrice(
  dir: Dir,
  qty: number,
  mark: number,
  equity: number
): number | null {
  const denom = qty * (RULES.MMR - dir);
  if (denom === 0) return null;
  const m = (equity - dir * qty * mark) / denom;
  return m > 0 ? Math.round(m) : 0;
}

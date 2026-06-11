export type Side = "BUY" | "SELL";
/** OPEN adds/creates exposure (posts margin); CLOSE is reduce-only (releases margin+PnL). */
export type OrderRole = "OPEN" | "CLOSE";
export type OrderType = "LIMIT" | "MARKET";
export type OrderStatus = "OPEN" | "FILLED" | "CANCELLED";

export interface Market {
  id: number;
  ticker: string;
  name: string;
  description: string | null;
  creator_sub: string;
  mark_price: number;
  created_at: number;
}

/** A user's netted, one-directional position in a market. */
export interface Position {
  user_sub: string;
  market_id: number;
  size: number; // signed: + long / − short (0 ⇒ row removed)
  entry: number; // average entry price (for PnL/display)
  equity: number; // live collateral, marked-to-market on every trade
}

export interface Order {
  id: number;
  market_id: number;
  user_sub: string;
  side: Side;
  role: OrderRole;
  type: OrderType;
  price: number | null; // null for MARKET
  leverage: number;
  quantity: number;
  filled: number;
  status: OrderStatus;
  reserved: number; // cash escrow still held for the unfilled OPEN remainder
  created_at: number;
}

export interface Trade {
  id: number;
  market_id: number;
  price: number;
  quantity: number;
  buyer_sub: string;
  seller_sub: string;
  buy_order_id: number;
  sell_order_id: number;
  created_at: number;
}

export interface PlaceOrderInput {
  marketId: number;
  side: Side;
  role: OrderRole;
  type: OrderType;
  /** Required for OPEN; ignored for CLOSE. 1..MAX_LEVERAGE. */
  leverage?: number;
  /** Required for LIMIT; ignored for MARKET. */
  price?: number;
  quantity: number;
}

export interface PlaceOrderResult {
  orderId: number;
  filled: number;
  remaining: number;
  status: OrderStatus;
  avgPrice: number | null;
  trades: { price: number; quantity: number }[];
  liquidations: number; // reserved for a future liquidation engine; currently always 0
}

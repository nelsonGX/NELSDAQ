import "server-only";

// Friend Group Auth payments. 1 credit = 1 TWD, fixed across every app — `amount`
// (integer credits) is used verbatim with no conversion or markup. Server-side only.

const BASE = process.env.AUTH_BASE_URL!;
const CLIENT_ID = process.env.AUTH_CLIENT_ID!;
const CLIENT_SECRET = process.env.AUTH_CLIENT_SECRET!;
const PAYMENT_RETURN_URI = process.env.AUTH_PAYMENT_RETURN_URI!;

async function payRequest<T>(path: string, body: Record<string, string>): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      ...body,
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
    }).toString(),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = new Error(
      (data.error as string) || `pay request failed (${res.status})`
    ) as Error & { status?: number; code?: string };
    err.status = res.status;
    err.code = data.error as string;
    throw err;
  }
  return data as T;
}

export interface PayIntent {
  intent_id: string;
  url: string;
  amount: number;
  status: string;
  expires_at: string;
}

export function createPayIntent(opts: {
  amount: number;
  ref: string;
  description?: string;
  state?: string;
}): Promise<PayIntent> {
  return payRequest<PayIntent>("/api/pay/intent", {
    amount: String(opts.amount),
    ref: opts.ref,
    redirect_uri: PAYMENT_RETURN_URI,
    ...(opts.description ? { description: opts.description } : {}),
    ...(opts.state ? { state: opts.state } : {}),
  });
}

export interface PayVerification {
  intent_id: string;
  status: string;
  amount: number;
  ref: string;
  description: string | null;
  user_id: string;
  paid: boolean;
}

export function verifyPayIntent(intentId: string): Promise<PayVerification> {
  return payRequest<PayVerification>("/api/pay/verify", { intent_id: intentId });
}

export interface ReversePayResult {
  payout_id: string;
  status: string;
  amount: number;
  user_id: string;
  ref: string;
  duplicate: boolean;
  app_balance: number;
  paid: boolean;
}

export function reversePay(opts: {
  userId: string;
  amount: number;
  ref: string;
  description?: string;
}): Promise<ReversePayResult> {
  return payRequest<ReversePayResult>("/api/pay/reverse", {
    user_id: opts.userId,
    amount: String(opts.amount),
    ref: opts.ref,
    ...(opts.description ? { description: opts.description } : {}),
  });
}

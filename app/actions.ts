"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { createPayIntent } from "@/lib/auth/pay";
import {
  cancelOrder,
  closePositionMarket,
  createMarket,
  depositLp,
  ExchangeError,
  placeNetOrder,
  placeOrder,
  withdrawLp,
} from "@/lib/exchange/engine";
import { CashoutError, processCashout, recordPendingTopup } from "@/lib/wallet";
import type { OrderRole, OrderType, Side } from "@/lib/exchange/types";

export interface ActionState {
  error?: string;
  ok?: boolean;
  message?: string;
}

function friendly(e: unknown): string {
  if (e instanceof ExchangeError || e instanceof CashoutError) return e.message;
  return "Something went wrong. Please try again.";
}

async function requireUser() {
  const user = await getCurrentUser();
  if (!user) throw new Error("UNAUTHENTICATED");
  return user;
}

export async function createMarketAction(
  _prev: ActionState,
  formData: FormData
): Promise<ActionState> {
  let ticker: string;
  try {
    const user = await requireUser();
    const market = createMarket({
      creatorSub: user.sub,
      ticker: String(formData.get("ticker") ?? ""),
      name: String(formData.get("name") ?? ""),
      description: String(formData.get("description") ?? ""),
      startPrice: Number(formData.get("startPrice")),
    });
    ticker = market.ticker;
  } catch (e) {
    return { error: friendly(e) };
  }
  revalidatePath("/markets");
  redirect(`/markets/${ticker}`);
}

export async function placeOrderAction(
  _prev: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await requireUser();
    const ticker = String(formData.get("ticker") ?? "");
    const roleRaw = String(formData.get("role") ?? "");
    const role = (roleRaw === "OPEN" || roleRaw === "CLOSE" ? roleRaw : null) as OrderRole | null;
    const type = String(formData.get("type")) as OrderType;
    const priceRaw = (formData.get("price") as string)?.trim();
    const orderInput: Omit<Parameters<typeof placeNetOrder>[1], "role"> = {
      marketId: Number(formData.get("marketId")),
      side: String(formData.get("side")) as Side,
      type,
      leverage: role !== "CLOSE" ? Number(formData.get("leverage")) : undefined,
      price: type === "LIMIT" && priceRaw ? Number(priceRaw) : undefined,
      quantity: Number(formData.get("quantity")),
    };
    const result = role ? placeOrder(user.sub, { ...orderInput, role }) : placeNetOrder(user.sub, orderInput);
    revalidatePath(`/markets/${ticker}`);
    revalidatePath("/");

    const parts: string[] = [];
    parts.push(
      result.filled > 0
        ? `Filled ${result.filled} @ avg ${result.avgPrice}`
        : "No immediate fill"
    );
    if (result.status === "OPEN") parts.push(`${result.remaining} resting`);
    if (result.status === "CANCELLED" && result.filled === 0)
      parts.push("(nothing to match)");
    if (result.liquidations > 0)
      parts.push(`· ${result.liquidations} liquidation${result.liquidations === 1 ? "" : "s"} triggered`);
    return { ok: true, message: parts.join(" — ") + "." };
  } catch (e) {
    return { error: friendly(e) };
  }
}

export async function closePositionAction(
  _prev: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await requireUser();
    const ticker = String(formData.get("ticker") ?? "");
    const result = closePositionMarket(user.sub, Number(formData.get("marketId")));
    revalidatePath(`/markets/${ticker}`);
    revalidatePath("/");
    if (result.filled === 0) {
      return { error: "No liquidity to close against right now — try a limit order." };
    }
    return { ok: true, message: `Closed ${result.filled} @ avg ${result.avgPrice}.` };
  } catch (e) {
    return { error: friendly(e) };
  }
}

export async function cancelOrderAction(
  _prev: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await requireUser();
    cancelOrder(user.sub, Number(formData.get("orderId")));
    revalidatePath(`/markets/${String(formData.get("ticker") ?? "")}`);
    revalidatePath("/");
    return { ok: true, message: "Order cancelled." };
  } catch (e) {
    return { error: friendly(e) };
  }
}

export async function startTopupAction(
  _prev: ActionState,
  formData: FormData
): Promise<ActionState> {
  let url: string;
  try {
    const user = await requireUser();
    const amount = Number(formData.get("amount"));
    if (!Number.isInteger(amount) || amount < 1) {
      return { error: "Enter a whole number of credits ≥ 1." };
    }
    const ref = `topup-${user.sub}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const intent = await createPayIntent({
      amount,
      ref,
      description: `NELSDAQ top-up (${amount} credits)`,
    });
    recordPendingTopup(user.sub, intent.intent_id, amount, ref);
    url = intent.url;
  } catch (e) {
    return { error: friendly(e) };
  }
  redirect(url);
}

export async function cashoutAction(
  _prev: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await requireUser();
    await processCashout(user.sub, Number(formData.get("amount")));
    revalidatePath("/wallet");
    revalidatePath("/");
    return { ok: true, message: "Cash-out complete — credits returned to your group wallet." };
  } catch (e) {
    return { error: friendly(e) };
  }
}

export async function depositLpAction(
  _prev: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await requireUser();
    const amount = Number(formData.get("amount"));
    depositLp(user.sub, amount);
    revalidatePath("/wallet");
    revalidatePath("/markets");
    revalidatePath("/");
    return { ok: true, message: `Deposited ${amount.toLocaleString()} cr to LP.` };
  } catch (e) {
    return { error: friendly(e) };
  }
}

export async function withdrawLpAction(
  _prev: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await requireUser();
    const amount = Number(formData.get("amount"));
    withdrawLp(user.sub, amount);
    revalidatePath("/wallet");
    revalidatePath("/markets");
    revalidatePath("/");
    return { ok: true, message: `Withdrew ${amount.toLocaleString()} cr from LP.` };
  } catch (e) {
    return { error: friendly(e) };
  }
}

import { NextResponse } from "next/server";
import { verifyPayIntent } from "@/lib/auth/pay";
import { applyVerifiedTopup } from "@/lib/wallet";

// Provider redirects the user back here after a top-up. Always re-verify
// server-side before granting value.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const intentId = url.searchParams.get("intent_id");
  const wallet = (status: string) => {
    const u = new URL("/wallet", request.url);
    u.searchParams.set("topup", status);
    return NextResponse.redirect(u);
  };

  if (!intentId) return wallet("error");

  try {
    const verification = await verifyPayIntent(intentId);
    const outcome = applyVerifiedTopup(verification);
    if (outcome === "credited" || outcome === "already") return wallet("success");
    if (outcome === "not_paid") {
      return wallet(verification.status === "cancelled" ? "cancelled" : "failed");
    }
    return wallet("error");
  } catch {
    return wallet("error");
  }
}

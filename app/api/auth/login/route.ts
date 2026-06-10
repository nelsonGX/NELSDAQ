import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { buildAuthorizeUrl, generatePkce, randomState } from "@/lib/auth/oauth";

// Begin the OAuth Authorization Code + PKCE flow: stash the verifier and state
// in short-lived httpOnly cookies, then redirect to the provider.
export async function GET() {
  const { verifier, challenge } = generatePkce();
  const state = randomState();

  const store = await cookies();
  const opts = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 600,
  };
  store.set("nelsdaq_pkce", verifier, opts);
  store.set("nelsdaq_oauth_state", state, opts);

  return NextResponse.redirect(buildAuthorizeUrl(state, challenge));
}

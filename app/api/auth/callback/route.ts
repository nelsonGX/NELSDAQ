import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { exchangeCode, fetchUserInfo } from "@/lib/auth/oauth";
import { createSession } from "@/lib/auth/session";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");

  const store = await cookies();
  const expectedState = store.get("nelsdaq_oauth_state")?.value;
  const verifier = store.get("nelsdaq_pkce")?.value;
  store.delete("nelsdaq_pkce");
  store.delete("nelsdaq_oauth_state");

  const fail = (reason: string) => {
    const u = new URL("/login", request.url);
    u.searchParams.set("error", reason);
    return NextResponse.redirect(u);
  };

  if (oauthError) return fail(oauthError);
  if (!code || !state || !verifier || state !== expectedState) {
    return fail("invalid_request");
  }

  try {
    const tokens = await exchangeCode(code, verifier);
    const info = await fetchUserInfo(tokens.access_token);
    // Gate strictly on group membership.
    if (!info.allowed) return fail("not_allowed");
    await createSession(info, tokens);
  } catch {
    return fail("server_error");
  }

  return NextResponse.redirect(new URL("/", request.url));
}

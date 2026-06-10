import crypto from "node:crypto";

// Friend Group Auth — OAuth 2.0 + PKCE client. All endpoints come from reference.md.
// client_secret is used here only (server-side); never import this into client code.

const BASE = process.env.AUTH_BASE_URL!;
const CLIENT_ID = process.env.AUTH_CLIENT_ID!;
const CLIENT_SECRET = process.env.AUTH_CLIENT_SECRET!;
const REDIRECT_URI = process.env.AUTH_REDIRECT_URI!;

export const SCOPES = "identify roles credits";

function base64url(buf: Buffer): string {
  return buf.toString("base64url");
}

export function generatePkce(): { verifier: string; challenge: string } {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(
    crypto.createHash("sha256").update(verifier).digest()
  );
  return { verifier, challenge };
}

export function randomState(): string {
  return base64url(crypto.randomBytes(16));
}

export function buildAuthorizeUrl(state: string, challenge: string): string {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return `${BASE}/oauth/authorize?${params.toString()}`;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token: string;
  scope: string;
}

async function tokenRequest(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(`${BASE}/api/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      ...body,
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
    }).toString(),
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`token request failed (${res.status}): ${text}`);
  }
  return (await res.json()) as TokenResponse;
}

export function exchangeCode(code: string, verifier: string): Promise<TokenResponse> {
  return tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: verifier,
  });
}

export function refreshTokens(refreshToken: string): Promise<TokenResponse> {
  return tokenRequest({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
}

export interface UserInfo {
  sub: string;
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  discord_id: string;
  allowed: boolean;
  in_guild: boolean;
  credits: number;
}

export async function fetchUserInfo(accessToken: string): Promise<UserInfo> {
  const res = await fetch(`${BASE}/api/oauth/userinfo`, {
    headers: { authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`userinfo failed (${res.status}): ${text}`);
  }
  return (await res.json()) as UserInfo;
}

export async function revokeToken(token: string): Promise<void> {
  try {
    await fetch(`${BASE}/api/oauth/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
      }).toString(),
      cache: "no-store",
    });
  } catch {
    // Best-effort: revocation failing shouldn't block logout.
  }
}

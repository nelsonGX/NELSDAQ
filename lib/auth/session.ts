import "server-only";
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { db } from "@/lib/db";
import {
  fetchUserInfo,
  refreshTokens,
  revokeToken,
  type TokenResponse,
  type UserInfo,
} from "./oauth";

const COOKIE = "nelsdaq_session";
const SECRET = process.env.SESSION_SECRET!;
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days, matching refresh-token lifetime.

export interface User {
  sub: string;
  username: string | null;
  global_name: string | null;
  avatar: string | null;
  discord_id: string | null;
}

interface SessionRow {
  id: string;
  user_sub: string;
  access_token: string;
  refresh_token: string;
  access_expires_at: number;
}

function sign(id: string): string {
  const sig = crypto.createHmac("sha256", SECRET).update(id).digest("base64url");
  return `${id}.${sig}`;
}

function unsign(value: string): string | null {
  const dot = value.lastIndexOf(".");
  if (dot < 0) return null;
  const id = value.slice(0, dot);
  const sig = value.slice(dot + 1);
  const expected = crypto.createHmac("sha256", SECRET).update(id).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return id;
}

/**
 * Persist a freshly authenticated user: upsert the user + balance, store tokens
 * in a new session row, and set the signed session cookie. Call from a Route
 * Handler / Server Action (it writes a cookie).
 */
export async function createSession(info: UserInfo, tokens: TokenResponse): Promise<void> {
  const now = Date.now();
  db.prepare(
    `INSERT INTO users (sub, username, global_name, avatar, discord_id, created_at)
     VALUES (@sub, @username, @global_name, @avatar, @discord_id, @now)
     ON CONFLICT(sub) DO UPDATE SET
       username=excluded.username, global_name=excluded.global_name,
       avatar=excluded.avatar, discord_id=excluded.discord_id`
  ).run({
    sub: info.sub,
    username: info.username,
    global_name: info.global_name,
    avatar: info.avatar,
    discord_id: info.discord_id,
    now,
  });
  db.prepare(
    `INSERT INTO balances (user_sub, cash) VALUES (?, 0)
     ON CONFLICT(user_sub) DO NOTHING`
  ).run(info.sub);

  const id = crypto.randomBytes(24).toString("base64url");
  db.prepare(
    `INSERT INTO sessions (id, user_sub, access_token, refresh_token, access_expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    info.sub,
    tokens.access_token,
    tokens.refresh_token,
    now + tokens.expires_in * 1000,
    now
  );

  const store = await cookies();
  store.set(COOKIE, sign(id), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE,
  });
}

function loadSession(id: string): SessionRow | undefined {
  return db
    .prepare("SELECT * FROM sessions WHERE id = ?")
    .get(id) as SessionRow | undefined;
}

/**
 * Resolve the current session, transparently refreshing (and rotating) the
 * access/refresh tokens when the access token has expired. Returns null if there
 * is no valid session. Safe to call from Server Components (reads cookie only).
 */
export async function getSession(): Promise<SessionRow | null> {
  const store = await cookies();
  const raw = store.get(COOKIE)?.value;
  if (!raw) return null;
  const id = unsign(raw);
  if (!id) return null;

  let session = loadSession(id);
  if (!session) return null;

  // Refresh slightly ahead of expiry to avoid racing the clock.
  if (session.access_expires_at <= Date.now() + 30_000) {
    try {
      const tokens = await refreshTokens(session.refresh_token);
      db.prepare(
        `UPDATE sessions SET access_token=?, refresh_token=?, access_expires_at=? WHERE id=?`
      ).run(
        tokens.access_token,
        tokens.refresh_token,
        Date.now() + tokens.expires_in * 1000,
        id
      );
      session = loadSession(id);
    } catch {
      // Refresh failed (rotated/expired/revoked) — drop the session.
      db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
      return null;
    }
  }
  return session ?? null;
}

export async function getCurrentUser(): Promise<User | null> {
  const session = await getSession();
  if (!session) return null;
  const user = db
    .prepare("SELECT sub, username, global_name, avatar, discord_id FROM users WHERE sub = ?")
    .get(session.user_sub) as User | undefined;
  return user ?? null;
}

/** Live userinfo for the current session (credits balance, allowed status). */
export async function getLiveUserInfo(): Promise<UserInfo | null> {
  const session = await getSession();
  if (!session) return null;
  try {
    return await fetchUserInfo(session.access_token);
  } catch {
    return null;
  }
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const raw = store.get(COOKIE)?.value;
  if (raw) {
    const id = unsign(raw);
    if (id) {
      const session = loadSession(id);
      if (session) await revokeToken(session.refresh_token);
      db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
    }
  }
  store.delete(COOKIE);
}

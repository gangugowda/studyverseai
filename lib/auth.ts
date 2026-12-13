import crypto from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { one, run, nowIso, uid } from "./db";
import type { Profile, User } from "./types";

const COOKIE = "sv_session";
const SESSION_DAYS = 30;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [scheme, salt, hash] = stored.split("$");
    if (scheme !== "scrypt" || !salt || !hash) return false;
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hash, "hex");
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function createSession(userId: string): Promise<void> {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000);
  await run(
    "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)",
    hashToken(token),
    userId,
    expires.toISOString(),
    nowIso(),
  );
  const store = await cookies();
  const requestHeaders = await headers();
  store.set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: requestHeaders.get("x-forwarded-proto")?.split(",")[0].trim() === "https" ||
      requestHeaders.get("origin")?.startsWith("https://") === true ||
      process.env.APP_URL?.startsWith("https://") === true,
    path: "/",
    expires,
  });
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (token) await run("DELETE FROM sessions WHERE token_hash = ?", hashToken(token));
  store.delete(COOKIE);
}

export const getCurrentUser = cache(async (): Promise<{ user: User; profile: Profile } | null> => {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (!token) return null;
  const row = await one<User & Profile & { expires_at: string }>(
    `SELECT u.id, u.email, u.name, u.created_at, s.expires_at, p.*
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     JOIN profiles p ON p.user_id = u.id
     WHERE s.token_hash = ?`,
    hashToken(token),
  );
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await run("DELETE FROM sessions WHERE token_hash = ?", hashToken(token));
    return null;
  }
  const { expires_at, ...rest } = row;
  void expires_at;
  const user: User = { id: rest.id, email: rest.email, name: rest.name, created_at: rest.created_at };
  const profile = rest as unknown as Profile;
  return { user, profile };
});

export async function requireUser() {
  const current = await getCurrentUser();
  if (!current) redirect("/login");
  return current;
}

export async function requireOnboarded() {
  const current = await requireUser();
  if (!current.profile.onboarded) redirect("/onboarding");
  return current;
}

/** Simple DB-backed login throttle. Returns false when the caller is locked out. */
export async function checkLoginRate(key: string, limit = 8, windowMinutes = 15): Promise<boolean> {
  const now = Date.now();
  const row = await one<{ key: string; count: number; reset_at: string }>("SELECT * FROM login_attempts WHERE key = ?", key);
  if (!row || new Date(row.reset_at).getTime() < now) {
    await run(
      "INSERT INTO login_attempts (key, count, reset_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at",
      key,
      1,
      new Date(now + windowMinutes * 60000).toISOString(),
    );
    return true;
  }
  if (row.count >= limit) return false;
  await run("UPDATE login_attempts SET count = count + 1 WHERE key = ?", key);
  return true;
}

export async function clearLoginRate(key: string) {
  await run("DELETE FROM login_attempts WHERE key = ?", key);
}

export async function createUser(email: string, password: string, name: string): Promise<string> {
  const id = uid("u_");
  const at = nowIso();
  await run("INSERT INTO users (id, email, password_hash, name, created_at) VALUES (?,?,?,?,?)", id, email.toLowerCase(), hashPassword(password), name, at);
  await run(
    `INSERT INTO profiles (user_id, language, created_at, updated_at, onboarded)
     VALUES (?, 'English', ?, ?, 0)`,
    id,
    at,
    at,
  );
  return id;
}

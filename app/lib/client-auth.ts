/**
 * Phase 4-5 client access (pure helpers, unit-tested).
 *
 * The online dashboard and the mobile app have no login of their own. A
 * merchant who is already signed in to Shopify admin opens the embedded app and
 * asks for a one-time code there:
 *   - "web": a link that signs this browser in to the dashboard (2 minutes)
 *   - "mobile": an 8-character code typed into the phone app (10 minutes)
 * Redeeming a code creates a client session with a random bearer token. Only
 * SHA-256 hashes of codes and tokens are stored.
 *
 * This file has no relative imports so it can run on its own in tests.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";

export type ClientKind = "web" | "mobile";

/** How long a one-time code stays valid. */
export const CODE_TTL_MS: Record<ClientKind, number> = {
  web: 2 * 60_000,
  mobile: 10 * 60_000,
};

/**
 * How long a session lasts without use. Activity extends it (sliding), so a
 * phone that opens the app at least once a quarter stays paired.
 * TODO(open decision): session lifetimes.
 */
export const SESSION_TTL_MS: Record<ClientKind, number> = {
  web: 30 * 86400_000,
  mobile: 90 * 86400_000,
};

/** lastUsedAt / expiresAt are written at most this often per session. */
export const TOUCH_INTERVAL_MS = 10 * 60_000;

/** Active sessions allowed per store and kind; the oldest is revoked past it. */
export const MAX_SESSIONS_PER_KIND = 20;

export const WEB_COOKIE_NAME = "sat_dash";

/** No 0/O, 1/I/L, so a code read off a screen can't be mistyped. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** 8 characters, shown as XXXX-XXXX (31^8 ≈ 8.5e11 combinations). */
export function generatePairingCode(): string {
  let out = "";
  for (let i = 0; i < 8; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

/** Long random code for dashboard links (never typed by hand). */
export function generateLinkCode(): string {
  return randomBytes(24).toString("base64url");
}

/** Bearer token for a client session. */
export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Uppercase and drop spaces and dashes. */
export function normalizeCode(input: string): string {
  return input.trim().toUpperCase().replace(/[\s-]/g, "");
}

/** Whether a typed code has the pairing-code shape (after normalizing). */
export function isPairingCodeShape(input: string): boolean {
  const n = normalizeCode(input);
  return n.length === 8 && [...n].every((c) => CODE_ALPHABET.includes(c));
}

export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

/** Pairing codes are hashed in normalized form, so "abcd efgh" matches "ABCD-EFGH". */
export function hashPairingCode(code: string): string {
  return hashSecret(`pair:${normalizeCode(code)}`);
}

export function hashLinkCode(code: string): string {
  return hashSecret(`link:${code}`);
}

export function hashSessionToken(token: string): string {
  return hashSecret(`session:${token}`);
}

/** "Authorization: Bearer <token>" → token, or null. */
export function parseBearer(header: string | null | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,200})\s*$/.exec(header);
  return m ? m[1] : null;
}

/** Reads one cookie from a Cookie header. */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      const v = part.slice(i + 1).trim();
      try {
        return decodeURIComponent(v);
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Set-Cookie value for the dashboard session (httpOnly, Secure unless on http://localhost). */
export function sessionCookie(token: string, maxAgeMs: number, secure = true): string {
  return [
    `${WEB_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export function clearSessionCookie(secure = true): string {
  return [`${WEB_COOKIE_NAME}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0", ...(secure ? ["Secure"] : [])].join(
    "; ",
  );
}

export interface SessionState {
  revokedAt: Date | null;
  expiresAt: Date;
}

export function isSessionActive(s: SessionState, now = new Date()): boolean {
  return !s.revokedAt && s.expiresAt.getTime() > now.getTime();
}

/** Whether to write lastUsedAt / extend expiresAt on this request. */
export function shouldTouch(lastUsedAt: Date, now = new Date()): boolean {
  return now.getTime() - lastUsedAt.getTime() >= TOUCH_INTERVAL_MS;
}

/** A short, safe label from what the client sends (device name, user agent). */
export function cleanLabel(input: unknown, max = 60): string | null {
  if (typeof input !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const s = input.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return s ? s.slice(0, max) : null;
}

/** "Chrome on macOS" style label from a User-Agent (best effort). */
export function labelFromUserAgent(ua: string | null | undefined): string {
  if (!ua) return "Web browser";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Web browser";
  const os = /iPhone|iPad/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? `${browser} on ${os}` : browser;
}

/** Expo push tokens look like ExponentPushToken[xxxx] or ExpoPushToken[xxxx]. */
export function isExpoPushToken(token: unknown): token is string {
  return typeof token === "string" && /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/.test(token);
}

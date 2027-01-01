import { describe, expect, it } from "vitest";
import {
  CODE_TTL_MS,
  TOUCH_INTERVAL_MS,
  WEB_COOKIE_NAME,
  cleanLabel,
  clearSessionCookie,
  generateLinkCode,
  generatePairingCode,
  generateSessionToken,
  hashLinkCode,
  hashPairingCode,
  hashSessionToken,
  isExpoPushToken,
  isPairingCodeShape,
  isSessionActive,
  labelFromUserAgent,
  normalizeCode,
  parseBearer,
  readCookie,
  sessionCookie,
  shouldTouch,
} from "../app/lib/client-auth";

describe("client access codes", () => {
  it("makes 8-character pairing codes without look-alike characters", () => {
    for (let i = 0; i < 200; i++) {
      const code = generatePairingCode();
      expect(code).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
      expect(isPairingCodeShape(code)).toBe(true);
    }
  });

  it("accepts a code typed in lower case, with spaces or without the dash", () => {
    expect(normalizeCode(" abcd efgh ")).toBe("ABCDEFGH");
    expect(isPairingCodeShape("abcd-efgh")).toBe(true);
    expect(hashPairingCode("abcd efgh")).toBe(hashPairingCode("ABCD-EFGH"));
  });

  it("rejects codes with the wrong length or characters", () => {
    expect(isPairingCodeShape("ABCD-EFG")).toBe(false);
    expect(isPairingCodeShape("ABCD-EFG0")).toBe(false); // 0 is not in the alphabet
    expect(isPairingCodeShape("")).toBe(false);
  });

  it("hashes codes and tokens into separate namespaces", () => {
    const secret = "same-secret-value-123456";
    const hashes = new Set([hashPairingCode(secret), hashLinkCode(secret), hashSessionToken(secret)]);
    expect(hashes.size).toBe(3);
    expect(hashSessionToken(secret)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("makes unguessable link codes and session tokens", () => {
    const a = generateLinkCode();
    const b = generateLinkCode();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(32);
    expect(generateSessionToken().length).toBeGreaterThanOrEqual(43);
  });

  it("keeps link codes shorter-lived than pairing codes", () => {
    expect(CODE_TTL_MS.web).toBeLessThan(CODE_TTL_MS.mobile);
  });
});

describe("tokens in requests", () => {
  it("reads a bearer token", () => {
    const t = generateSessionToken();
    expect(parseBearer(`Bearer ${t}`)).toBe(t);
    expect(parseBearer(`bearer ${t}`)).toBeNull();
    expect(parseBearer("Bearer short")).toBeNull();
    expect(parseBearer(null)).toBeNull();
  });

  it("reads the dashboard cookie among others", () => {
    expect(readCookie(`a=1; ${WEB_COOKIE_NAME}=abc%2Ddef; b=2`, WEB_COOKIE_NAME)).toBe("abc-def");
    expect(readCookie("a=1", WEB_COOKIE_NAME)).toBeNull();
    expect(readCookie(null, WEB_COOKIE_NAME)).toBeNull();
  });

  it("builds an httpOnly, SameSite=Lax cookie, Secure on https", () => {
    const c = sessionCookie("tok", 30 * 86400_000);
    expect(c).toContain(`${WEB_COOKIE_NAME}=tok`);
    expect(c).toContain("HttpOnly");
    expect(c).toContain("SameSite=Lax");
    expect(c).toContain("Secure");
    expect(c).toContain("Max-Age=2592000");
    expect(sessionCookie("tok", 1000, false)).not.toContain("Secure");
    expect(clearSessionCookie()).toContain("Max-Age=0");
  });
});

describe("session state", () => {
  const now = new Date("2027-01-10T12:00:00Z");
  it("is active until it expires or is revoked", () => {
    expect(isSessionActive({ revokedAt: null, expiresAt: new Date("2027-01-11T00:00:00Z") }, now)).toBe(true);
    expect(isSessionActive({ revokedAt: null, expiresAt: new Date("2027-01-10T11:59:59Z") }, now)).toBe(false);
    expect(isSessionActive({ revokedAt: now, expiresAt: new Date("2027-02-01T00:00:00Z") }, now)).toBe(false);
  });

  it("writes last-used at most every few minutes", () => {
    expect(shouldTouch(new Date(now.getTime() - TOUCH_INTERVAL_MS + 1000), now)).toBe(false);
    expect(shouldTouch(new Date(now.getTime() - TOUCH_INTERVAL_MS), now)).toBe(true);
  });
});

describe("client details", () => {
  it("cleans device labels", () => {
    expect(cleanLabel("  Chohdi's iPhone\n")).toBe("Chohdi's iPhone");
    expect(cleanLabel("x".repeat(100))).toHaveLength(60);
    expect(cleanLabel(42)).toBeNull();
    expect(cleanLabel("   ")).toBeNull();
  });

  it("names the browser from the user agent", () => {
    const mac =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
    expect(labelFromUserAgent(mac)).toBe("Chrome on macOS");
    expect(labelFromUserAgent(null)).toBe("Web browser");
  });

  it("accepts only Expo push tokens", () => {
    expect(isExpoPushToken("ExponentPushToken[abcdefghijklmnop]")).toBe(true);
    expect(isExpoPushToken("ExpoPushToken[abcdefghijklmnop]")).toBe(true);
    expect(isExpoPushToken("https://evil.example/x")).toBe(false);
    expect(isExpoPushToken(undefined)).toBe(false);
  });
});

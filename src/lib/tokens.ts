import { createHmac, timingSafeEqual } from "node:crypto";

export type ActionToken = { b: string; a: "manage" | "claim" | "join_team" | "leave_team"; m?: string; exp: number };

const b64url = (buf: Buffer) => buf.toString("base64url");

/** Signed, expiring token for one-click links in emails (no login needed). */
export function signToken(payload: ActionToken, secret: string): string {
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  const sig = b64url(createHmac("sha256", secret).update(body).digest());
  return `${body}.${sig}`;
}

export function verifyToken(token: string, secret: string, now = Date.now()): ActionToken | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret).update(body).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as ActionToken;
    const validAction =
      payload.a === "manage" || payload.a === "claim" || payload.a === "join_team" || payload.a === "leave_team";
    if (typeof payload.b !== "string" || !validAction || typeof payload.exp !== "number") return null;
    if (payload.a === "leave_team" && typeof payload.m !== "string") return null;
    if (payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}

/** One-way hash used for rate-limit keys, so no raw email or IP is stored. */
export function hashKey(value: string, secret: string): string {
  return createHmac("sha256", secret).update(value).digest("hex").slice(0, 32);
}

export type CalendarFeedToken = { u: string; p: string; exp: number };

const calScope = (version: string) => `cal:v${version}:`;

/** Signed token for a student's read-only webcal:// calendar subscription feed (no login cookie needed). */
export function signCalendarFeedToken(
  userId: string,
  projectId: string,
  secret: string,
  ttlDays = 180,
  now = Date.now(),
  version = process.env.CALENDAR_TOKEN_VERSION?.trim() || "1",
): string {
  const payload: CalendarFeedToken = { u: userId, p: projectId, exp: now + ttlDays * 86_400_000 };
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  const sig = b64url(createHmac("sha256", secret).update(`${calScope(version)}${body}`).digest());
  return `${body}.${sig}`;
}

export function verifyCalendarFeedToken(
  token: string,
  secret: string,
  now = Date.now(),
  version = process.env.CALENDAR_TOKEN_VERSION?.trim() || "1",
): CalendarFeedToken | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", secret).update(`${calScope(version)}${body}`).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as CalendarFeedToken;
    if (typeof payload.u !== "string" || typeof payload.p !== "string" || typeof payload.exp !== "number") return null;
    if (payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}

import { createHmac, timingSafeEqual } from "node:crypto";

// Owner dashboard login. The password lives in the DASHBOARD_PASSWORD environment
// variable; a successful login sets a signed, HttpOnly cookie valid for 30 days.
const COOKIE = "hs_owner";
const MAX_AGE = 60 * 60 * 24 * 30;

function secret() {
  return process.env.DASHBOARD_PASSWORD || "";
}

function sign(value: string) {
  return createHmac("sha256", "hillshire-owner:" + secret()).update(value).digest("hex");
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function isConfigured() {
  return secret().length > 0;
}

export function checkPassword(input: string) {
  return isConfigured() && safeEqual(sign(String(input || "")), sign(secret()));
}

export function sessionCookie() {
  const exp = String(Math.floor(Date.now() / 1000) + MAX_AGE);
  return `${COOKIE}=${exp}.${sign(exp)}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Strict`;
}

export function clearCookie() {
  return `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;
}

export function isOwner(req: Request) {
  if (!isConfigured()) return false;
  const match = (req.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!match) return false;
  const [exp, sig] = match[1].split(".");
  if (!exp || !sig || Number(exp) * 1000 < Date.now()) return false;
  return safeEqual(sig, sign(exp));
}

import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

// Member accounts (guests). Passwords are scrypt-hashed; the session is a signed, HttpOnly cookie.
export const COOKIE = "hs_member";
const MAX_AGE = 60 * 60 * 24 * 30;

export const secret = () => process.env.MEMBER_SECRET || process.env.STRIPE_SECRET_KEY || process.env.DASHBOARD_PASSWORD || "";
const sign = (v: string) => createHmac("sha256", "hillshire-member:" + secret()).update(v).digest("hex");
const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function hashPassword(pw: string) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(pw, salt, 64).toString("hex")}`;
}
export function verifyPassword(pw: string, stored: string) {
  const [t, salt, h] = String(stored || "").split("$");
  if (t !== "scrypt" || !salt || !h) return false;
  return same(scryptSync(pw, salt, 64).toString("hex"), h);
}

export function sessionCookie(id: number) {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  const v = `${id}.${exp}`;
  return `${COOKIE}=${v}.${sign(v)}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}
export const clearCookie = () => `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

export function memberIdFromCookie(header: string): number | null {
  const m = (header || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m || !secret()) return null;
  const [id, exp, sig] = m[1].split(".");
  if (!id || !exp || !sig || Number(exp) * 1000 < Date.now()) return null;
  return same(sig, sign(`${id}.${exp}`)) ? Number(id) : null;
}

// One-hour reset link. It embeds a fingerprint of the current password hash, so it stops working once used.
const fp = (pwHash: string) => createHash("sha256").update(pwHash).digest("hex").slice(0, 12);
export function resetToken(id: number, pwHash: string) {
  const body = `${id}.${Date.now() + 3600000}.${fp(pwHash)}`;
  return `${body}.${sign("reset:" + body)}`;
}
export function readResetToken(token: string): { id: number; fp: string } | null {
  const [id, exp, f, sig] = String(token || "").split(".");
  if (!id || !exp || !f || !sig || Number(exp) < Date.now()) return null;
  return same(sig, sign(`reset:${id}.${exp}.${f}`)) ? { id: Number(id), fp: f } : null;
}
export const resetMatches = (pwHash: string, f: string) => fp(pwHash) === f;

export const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 160;

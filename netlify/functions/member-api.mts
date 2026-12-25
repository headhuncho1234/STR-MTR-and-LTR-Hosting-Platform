import type { Config } from "@netlify/functions";
import { sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { loyaltyFor, type Stay } from "../../lib/loyalty.js";
import { mailConfigured, sendMail } from "../../lib/mail.js";
import { clearCookie, hashPassword, memberIdFromCookie, readResetToken, resetMatches, resetToken, secret, sessionCookie, validEmail, verifyPassword } from "../../lib/memberAuth.js";

/**
 * Guest accounts: /api/member/{signup,login,logout,me,dashboard,password,forgot,reset}
 * Stays are matched to a member by the email used at checkout (checkout locks the email for signed-in members).
 * The members table is created on first use, so no separate migration is needed.
 */
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
function rowsOf<T>(r: unknown): T[] {
  return (Array.isArray(r) ? r : ((r as { rows?: T[] }).rows ?? [])) as T[];
}
const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
const todayET = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Member = { id: number; email: string; name: string; pw_hash: string; fails: number; locked_until: string | null };

let ready: Promise<unknown> | null = null;
function ensureTables() {
  // one shared promise, so simultaneous first requests don't race to create the table
  ready ??= db
    .execute(sql`create table if not exists members (
      id serial primary key, email text not null unique, name text not null default '', pw_hash text not null,
      fails integer not null default 0, locked_until timestamptz, created_at timestamptz not null default now())`)
    .catch((e) => { ready = null; throw e; });
  return ready;
}
async function byEmail(email: string) {
  return rowsOf<Member>(await db.execute(sql`select id, email, name, pw_hash, fails, locked_until from members where email = ${email}`))[0];
}
async function byId(id: number) {
  return rowsOf<Member>(await db.execute(sql`select id, email, name, pw_hash, fails, locked_until from members where id = ${id}`))[0];
}
async function staysFor(email: string): Promise<Stay[]> {
  const rows = rowsOf<{ id: number; source: string; checkin: string; checkout: string; nights: number; guests: number; gross_cents: number; notes: string }>(
    await db.execute(sql`select id, source, checkin::text as checkin, checkout::text as checkout, nights, guests, gross_cents, notes
      from bookings where lower(guest_email) = ${email} and status = 'confirmed' order by checkin desc`),
  );
  return rows.map((r) => ({ id: r.id, source: r.source, checkin: r.checkin, checkout: r.checkout, nights: r.nights, guests: r.guests, grossCents: r.gross_cents, notes: r.notes }));
}
async function pricing(origin: string) {
  try {
    return await (await fetch(origin + "/pricing.json", { cache: "no-store" })).json();
  } catch {
    return {};
  }
}
const publicMember = (m: Member) => ({ name: m.name, email: m.email });

export default async (req: Request) => {
  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/api\/member\/?/, "");
  if (!secret()) return json({ loggedIn: false, configured: false, error: "Accounts are not set up yet." }, route === "me" ? 200 : 503);
  await ensureTables();
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};

  if (route === "signup" && req.method === "POST") {
    const email = clip(body.email, 160).toLowerCase(), name = clip(body.name, 80), pw = String(body.password || "");
    if (!name) return json({ error: "Please enter your name." }, 400);
    if (!validEmail(email)) return json({ error: "Please enter a valid email." }, 400);
    if (pw.length < 8) return json({ error: "Password must be at least 8 characters." }, 400);
    if (await byEmail(email)) return json({ error: "An account with that email already exists. Please sign in." }, 409);
    const [row] = rowsOf<{ id: number }>(await db.execute(sql`insert into members (email, name, pw_hash) values (${email}, ${name}, ${hashPassword(pw)}) returning id`));
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(row.id) });
  }

  if (route === "login" && req.method === "POST") {
    const email = clip(body.email, 160).toLowerCase(), pw = String(body.password || "");
    const m = await byEmail(email);
    const bad = () => json({ error: "Incorrect email or password." }, 401);
    if (!m) { await wait(400); return bad(); }
    if (m.locked_until && new Date(m.locked_until).getTime() > Date.now()) return json({ error: "Too many attempts. Please try again in 15 minutes." }, 429);
    if (!verifyPassword(pw, m.pw_hash)) {
      const fails = (m.fails || 0) + 1;
      await db.execute(sql`update members set fails = ${fails >= 5 ? 0 : fails}, locked_until = ${fails >= 5 ? new Date(Date.now() + 15 * 60000).toISOString() : null} where id = ${m.id}`);
      await wait(400);
      return bad();
    }
    await db.execute(sql`update members set fails = 0, locked_until = null where id = ${m.id}`);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(m.id) });
  }

  if (route === "logout") return json({ ok: true }, 200, { "set-cookie": clearCookie() });

  if (route === "forgot" && req.method === "POST") {
    const m = await byEmail(clip(body.email, 160).toLowerCase());
    if (m && mailConfigured()) {
      const link = `${url.origin}/login.html?reset=${encodeURIComponent(resetToken(m.id, m.pw_hash))}`;
      await sendMail(m.email, "Reset your Hillshire Retreat password", `<p>Hi ${m.name.replace(/[<>&]/g, "")},</p><p>Use this link to choose a new password (valid for 1 hour):</p><p><a href="${link}">${link}</a></p><p>If you didn't ask for this, you can ignore this email.</p>`);
    }
    return json({ ok: true, emailEnabled: mailConfigured() });
  }

  if (route === "reset" && req.method === "POST") {
    const t = readResetToken(String(body.token || "")), pw = String(body.password || "");
    if (pw.length < 8) return json({ error: "Password must be at least 8 characters." }, 400);
    const m = t ? await byId(t.id) : undefined;
    if (!t || !m || !resetMatches(m.pw_hash, t.fp)) return json({ error: "This reset link is invalid or has expired." }, 400);
    await db.execute(sql`update members set pw_hash = ${hashPassword(pw)}, fails = 0, locked_until = null where id = ${m.id}`);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(m.id) });
  }

  // ---- everything below needs a signed-in member ----
  const id = memberIdFromCookie(req.headers.get("cookie") || "");
  const m = id ? await byId(id) : undefined;
  if (!m) return route === "me" ? json({ loggedIn: false, configured: true }) : json({ error: "unauthorized" }, 401);

  const P = await pricing(url.origin);
  const L = P.loyalty || {};
  const loy = loyaltyFor(await staysFor(m.email), todayET(), L.everyNthStay || 3, L.percent || 25);

  if (route === "me") return json({ loggedIn: true, configured: true, ...publicMember(m), reward: { available: loy.available, percent: loy.percent } });

  if (route === "password" && req.method === "POST") {
    const pw = String(body.newPassword || "");
    if (!verifyPassword(String(body.currentPassword || ""), m.pw_hash)) return json({ error: "Current password is incorrect." }, 400);
    if (pw.length < 8) return json({ error: "New password must be at least 8 characters." }, 400);
    await db.execute(sql`update members set pw_hash = ${hashPassword(pw)} where id = ${m.id}`);
    return json({ ok: true });
  }

  if (route === "dashboard") {
    const today = todayET();
    const stays = await staysFor(m.email);
    const fmt = (s: Stay) => ({ ...s, spent: s.grossCents / 100, loyaltyUsed: /loyalty reward/i.test(s.notes || "") });
    const upcoming = stays.filter((s) => s.checkout >= today).sort((a, b) => a.checkin.localeCompare(b.checkin)).map(fmt);
    const past = stays.filter((s) => s.checkout < today).map(fmt);
    return json({
      member: { ...publicMember(m), memberCode: P.memberCode || "", memberPct: P.memberDiscountPercent || 0 },
      today,
      upcoming,
      past,
      stats: { stays: past.length, nights: past.reduce((a, s) => a + s.nights, 0), spent: past.reduce((a, s) => a + s.spent, 0) },
      loyalty: loy,
    });
  }
  return json({ error: "Not found" }, 404);
};

export const config: Config = { path: ["/api/member", "/api/member/*"] };

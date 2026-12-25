import type { Config } from "@netlify/functions";
import { desc, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { bookings, expenses, settings, type OwnerSettings } from "../../db/schema.js";
import { checkPassword, clearCookie, isConfigured, isOwner, sessionCookie } from "../../lib/auth.js";
import { computeMetrics, DEFAULT_SETTINGS, getSettings } from "../../lib/metrics.js";
import { syncBookings } from "../../lib/sync.js";
import { sql } from "drizzle-orm";
import { ensureReviews, headline, listReviews, listSummary, reviewInput } from "../../lib/reviews.js";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const cents = (v: unknown) => Math.round((Number(v) || 0) * 100);
const nightsBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const SOURCES = ["direct", "airbnb", "vrbo", "furnished_finder", "other"];

function bookingInput(b: Record<string, unknown>) {
  if (!isDate(b.checkin) || !isDate(b.checkout) || b.checkout <= b.checkin) return null;
  return {
    source: SOURCES.includes(String(b.source)) ? String(b.source) : "other",
    guestName: String(b.guestName || "").slice(0, 120),
    guestEmail: String(b.guestEmail || "").toLowerCase().slice(0, 160),
    checkin: b.checkin,
    checkout: b.checkout,
    nights: nightsBetween(b.checkin, b.checkout),
    guests: Math.max(0, parseInt(String(b.guests || 0), 10) || 0),
    grossCents: cents(b.gross),
    taxCents: cents(b.tax),
    feeCents: cents(b.fee),
    status: b.status === "cancelled" ? "cancelled" : "confirmed",
    notes: String(b.notes || "").slice(0, 1000),
    bookedAt: isDate(b.bookedAt) ? new Date(b.bookedAt + "T12:00:00Z") : null,
  };
}

export default async (req: Request) => {
  const route = new URL(req.url).pathname.replace(/^\/api\/owner\/?/, "").split("/");
  const [resource, idPart] = route;
  const id = Number(idPart);

  if (resource === "login" && req.method === "POST") {
    if (!isConfigured()) return json({ error: "not_configured" }, 503);
    const { password } = await req.json().catch(() => ({}));
    if (!checkPassword(password)) return json({ error: "Incorrect password." }, 401);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie() });
  }
  if (resource === "logout") return json({ ok: true }, 200, { "set-cookie": clearCookie() });
  if (resource === "session") return json({ configured: isConfigured(), owner: isOwner(req) });

  if (!isOwner(req)) return json({ error: "unauthorized" }, 401);

  if (resource === "metrics") {
    const u = new URL(req.url);
    const from = u.searchParams.get("from"), to = u.searchParams.get("to");
    if (!isDate(from) || !isDate(to) || to <= from) return json({ error: "Invalid date range" }, 400);
    return json(await computeMetrics(from, to));
  }

  if (resource === "sync" && req.method === "POST") return json(await syncBookings());

  if (resource === "bookings") {
    if (req.method === "GET") return json(await db.select().from(bookings).orderBy(desc(bookings.checkin)).limit(500));
    if (req.method === "DELETE" && id) {
      await db.delete(bookings).where(eq(bookings.id, id));
      return json({ ok: true });
    }
    const input = bookingInput(await req.json().catch(() => ({})));
    if (!input) return json({ error: "Check-in and check-out dates are required (check-out after check-in)." }, 400);
    if (req.method === "POST") return json((await db.insert(bookings).values(input).returning())[0], 201);
    if (req.method === "PUT" && id) return json((await db.update(bookings).set(input).where(eq(bookings.id, id)).returning())[0]);
  }

  if (resource === "expenses") {
    if (req.method === "GET") return json(await db.select().from(expenses).orderBy(desc(expenses.spentOn)).limit(500));
    if (req.method === "DELETE" && id) {
      await db.delete(expenses).where(eq(expenses.id, id));
      return json({ ok: true });
    }
    if (req.method === "POST") {
      const b = await req.json().catch(() => ({}));
      if (!isDate(b.spentOn) || !(Number(b.amount) > 0)) return json({ error: "Date and a positive amount are required." }, 400);
      const [row] = await db
        .insert(expenses)
        .values({ spentOn: b.spentOn, category: String(b.category || "Other").slice(0, 60), description: String(b.description || "").slice(0, 300), amountCents: cents(b.amount) })
        .returning();
      return json(row, 201);
    }
  }

  if (resource === "reviews") {
    await ensureReviews();
    if (req.method === "GET") { const [reviews, summary] = await Promise.all([listReviews(), listSummary()]); return json({ reviews, summary, headline: headline(reviews, summary) }); }
    if (req.method === "DELETE" && id) { await db.execute(sql`delete from reviews where id = ${id}`); return json({ ok: true }); }
    if (req.method === "POST") {
      const body = await req.json().catch(() => null);
      const list = Array.isArray(body) ? body : [body];
      let added = 0, skipped = 0;
      for (const b of list) {
        const r = b && typeof b === "object" ? reviewInput(b as Record<string, unknown>) : null;
        if (!r) { skipped++; continue; }
        const res: any = await db.execute(sql`insert into reviews (platform, author, place, stayed, reviewed_on, rating, body, verified)
          values (${r.platform}, ${r.author}, ${r.place}, ${r.stayed}, ${r.reviewed_on}, ${r.rating}, ${r.body}, ${r.verified}) on conflict do nothing returning id`);
        (Array.isArray(res) ? res.length : res.rows?.length) ? added++ : skipped++;
      }
      if (!added && skipped) return json({ error: "Nothing added — a review needs a name, rating 1–5 and text (or it already exists).", added, skipped }, 400);
      return json({ ok: true, added, skipped }, 201);
    }
  }
  if (resource === "review-summary" && req.method === "PUT") {
    await ensureReviews();
    const b = await req.json().catch(() => ({}));
    const platform = String(b.platform), rating = Number(b.rating), count = Math.round(Number(b.count));
    if (!["airbnb", "vrbo"].includes(platform) || !(rating >= 1 && rating <= 5) || !(count >= 0)) return json({ error: "Platform, rating (1–5) and review count are required." }, 400);
    await db.execute(sql`insert into review_summary (platform, rating, count) values (${platform}, ${rating}, ${count})
      on conflict (platform) do update set rating = excluded.rating, count = excluded.count, updated_at = now()`);
    return json({ ok: true });
  }

  if (resource === "settings") {
    if (req.method === "GET") return json(await getSettings());
    if (req.method === "PUT") {
      const b = await req.json().catch(() => ({}));
      const current = await getSettings();
      const data = Object.fromEntries(
        (Object.keys(DEFAULT_SETTINGS) as (keyof OwnerSettings)[]).map((k) => [
          k,
          k in b && b[k] !== "" ? Math.max(0, Number(b[k]) || 0) : current[k],
        ]),
      ) as OwnerSettings;
      await db.insert(settings).values({ id: 1, data }).onConflictDoUpdate({ target: settings.id, set: { data, updatedAt: new Date() } });
      return json(data);
    }
  }

  return json({ error: "Not found" }, 404);
};

export const config: Config = { path: ["/api/owner", "/api/owner/*"] };

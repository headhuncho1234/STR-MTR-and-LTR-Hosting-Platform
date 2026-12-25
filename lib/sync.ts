import { and, eq, gt, notInArray, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { bookings } from "../db/schema.js";

// Same calendar feeds the public availability calendar reads.
const FEEDS = [
  { source: "airbnb", url: "https://www.airbnb.com/calendar/ical/1685765484119508371.ics?t=14111e2a945048d388240df7b88c9cb2&locale=en" },
  { source: "vrbo", url: "https://www.vrbo.com/icalendar/400eddb0bcb4407a88bce616829777db.ics?nonTentative" },
];

const nightsBetween = (from: string, to: string) =>
  Math.round((Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86400000);

const ymd = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

type FeedEvent = { uid: string; from: string; to: string; summary: string };

function parseICS(text: string): FeedEvent[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const out: FeedEvent[] = [];
  for (const ev of unfolded.split("BEGIN:VEVENT").slice(1)) {
    const s = /DTSTART[^:]*:(\d{8})/.exec(ev);
    const e = /DTEND[^:]*:(\d{8})/.exec(ev);
    const uid = /\nUID:(.+)/.exec(ev);
    const summary = /\nSUMMARY:(.*)/.exec(ev);
    if (!s || !e || !uid) continue;
    out.push({ uid: uid[1].trim(), from: ymd(s[1]), to: ymd(e[1]), summary: (summary?.[1] || "").trim() });
  }
  return out;
}

// Owner blocks ("Not available", "Blocked") are not guest stays.
const isReservation = (summary: string) => !/not available|blocked|unavailable/i.test(summary);

async function syncCalendars() {
  let imported = 0;
  const today = new Date().toISOString().slice(0, 10);
  for (const feed of FEEDS) {
    let events: FeedEvent[];
    try {
      const res = await fetch(feed.url, { headers: { "User-Agent": "hillshire-owner-sync/1.0" } });
      if (!res.ok) continue;
      events = parseICS(await res.text()).filter((e) => isReservation(e.summary));
    } catch {
      continue; // skip a feed that fails — never cancel stays based on a failed fetch
    }

    // On the very first import we can't know when existing stays were booked.
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(bookings)
      .where(eq(bookings.source, feed.source));
    const bookedAt = count > 0 ? new Date() : null;

    const rows = events.map((e) => ({
      source: feed.source,
      externalId: `${feed.source}:${e.uid}`,
      guestName: e.summary.replace(/^reserved\s*-?\s*/i, ""),
      checkin: e.from,
      checkout: e.to,
      nights: nightsBetween(e.from, e.to),
      bookedAt,
    }));
    if (rows.length) {
      const inserted = await db.insert(bookings).values(rows).onConflictDoNothing().returning({ id: bookings.id });
      imported += inserted.length;
      // Dates can move on the platform; keep them in step without touching owner edits.
      for (const r of rows) {
        await db
          .update(bookings)
          .set({ checkin: r.checkin, checkout: r.checkout, nights: r.nights, status: "confirmed" })
          .where(eq(bookings.externalId, r.externalId));
      }
    }

    // A future stay that vanished from the feed was cancelled.
    const ids = rows.map((r) => r.externalId);
    await db
      .update(bookings)
      .set({ status: "cancelled" })
      .where(
        and(
          eq(bookings.source, feed.source),
          gt(bookings.checkin, today),
          sql`${bookings.externalId} is not null`,
          ids.length ? notInArray(bookings.externalId, ids) : sql`true`,
        ),
      );
  }
  return imported;
}

type StripeLine = { description: string; amount_total: number };
type StripeSession = {
  id: string;
  created: number;
  amount_total: number;
  payment_status: string;
  metadata: Record<string, string>;
  customer_details?: { name?: string; email?: string };
  line_items?: { data: StripeLine[] };
  payment_intent?: { latest_charge?: { amount_refunded?: number } } | null;
};

async function syncStripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return 0;
  let imported = 0;
  let startingAfter = "";
  for (let page = 0; page < 20; page++) {
    const qs = new URLSearchParams({ limit: "100", status: "complete" });
    qs.append("expand[]", "data.line_items");
    qs.append("expand[]", "data.payment_intent.latest_charge");
    if (startingAfter) qs.set("starting_after", startingAfter);
    const res = await fetch("https://api.stripe.com/v1/checkout/sessions?" + qs, {
      headers: { Authorization: "Bearer " + key },
    });
    const data = await res.json();
    if (!res.ok || !Array.isArray(data.data)) break;

    for (const s of data.data as StripeSession[]) {
      const md = s.metadata || {};
      if (s.payment_status !== "paid" || !md.checkin || !md.checkout) continue;
      const lines = s.line_items?.data || [];
      const tax = lines.filter((l) => /^taxes/i.test(l.description)).reduce((a, l) => a + l.amount_total, 0);
      const refunded = s.payment_intent?.latest_charge?.amount_refunded || 0;
      const row = {
        source: "direct",
        externalId: s.id,
        guestName: s.customer_details?.name || "",
        guestEmail: (s.customer_details?.email || "").toLowerCase(),
        checkin: md.checkin,
        checkout: md.checkout,
        nights: Number(md.nights) || nightsBetween(md.checkin, md.checkout),
        guests: Number(md.guests) || 0,
        grossCents: s.amount_total - refunded,
        taxCents: refunded >= s.amount_total ? 0 : tax,
        visitorId: md.visitor_id || null,
        status: refunded >= s.amount_total ? "cancelled" : "confirmed",
        notes: [md.timed_offer === "applied" ? "10-minute offer (5% off) applied" : "", md.loyalty === "applied" ? "Loyalty reward (25% off) applied" : ""].filter(Boolean).join("; "),
        bookedAt: new Date(s.created * 1000),
      };
      const inserted = await db.insert(bookings).values(row).onConflictDoNothing().returning({ id: bookings.id });
      if (inserted.length) imported++;
      else
        await db
          .update(bookings)
          .set({ grossCents: row.grossCents, taxCents: row.taxCents, status: row.status })
          .where(eq(bookings.externalId, s.id));
    }
    if (!data.has_more || !data.data.length) break;
    startingAfter = data.data[data.data.length - 1].id;
  }
  return imported;
}

export async function syncBookings() {
  const [stripe, calendars] = await Promise.all([syncStripe(), syncCalendars()]);
  return { stripe, calendars };
}

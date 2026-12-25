/**
 * Netlify function: /.netlify/functions/availability
 * Returns every unavailable date range as JSON for the booking calendar. It merges:
 *   1. the Airbnb + VRBO iCal feeds (fetched server-side, no browser CORS limits), and
 *   2. every confirmed booking in the owner dashboard — direct (Stripe) bookings, plus anything
 *      added by hand (Furnished Finder, a long-term tenant, ...), since those have no calendar feed.
 * Cached 5 min for visitors; checkout calls it with ?fresh=1 to re-check right before charging.
 */
import { and, eq, gte } from "drizzle-orm";
import { db } from "../../db/index.js";
import { bookings } from "../../db/schema.js";

const FEEDS = [
  "https://www.airbnb.com/calendar/ical/1685765484119508371.ics?t=14111e2a945048d388240df7b88c9cb2&locale=en",
  "https://www.vrbo.com/icalendar/400eddb0bcb4407a88bce616829777db.ics?nonTentative",
];

type Range = { from: string; to: string };

function parseICS(text: string): Range[] {
  const out: Range[] = [];
  for (const ev of text.split("BEGIN:VEVENT").slice(1)) {
    const s = /DTSTART[^:]*:(\d{8})/.exec(ev);
    const e = /DTEND[^:]*:(\d{8})/.exec(ev);
    if (!s || !e) continue;
    const f = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    out.push({ from: f(s[1]), to: f(e[1]) });
  }
  return out;
}

function merge(ranges: Range[]): Range[] {
  ranges.sort((a, b) => a.from.localeCompare(b.from));
  const m: Range[] = [];
  for (const r of ranges) {
    const last = m[m.length - 1];
    if (last && r.from <= last.to) {
      if (r.to > last.to) last.to = r.to;
    } else m.push({ ...r });
  }
  return m;
}

export default async (req: Request) => {
  const fresh = new URL(req.url).searchParams.has("fresh");
  const today = new Date().toISOString().slice(0, 10);
  let all: Range[] = [];

  for (const url of FEEDS) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "availability-sync/1.0" } });
      all = all.concat(parseICS(await res.text()));
    } catch {
      /* skip a feed that fails */
    }
  }
  try {
    const rows = await db
      .select({ from: bookings.checkin, to: bookings.checkout })
      .from(bookings)
      .where(and(eq(bookings.status, "confirmed"), gte(bookings.checkout, today)));
    all = all.concat(rows.map((r) => ({ from: String(r.from), to: String(r.to) })));
  } catch {
    /* database not reachable: fall back to the calendar feeds only */
  }

  const merged = merge(all).filter((r) => r.to >= today);
  return Response.json(merged, {
    headers: {
      "cache-control": fresh ? "no-store" : "public, max-age=300",
      "access-control-allow-origin": "*",
    },
  });
};

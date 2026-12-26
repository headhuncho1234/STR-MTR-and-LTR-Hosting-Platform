import { and, gte, lt, sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { midtermForMetrics } from "./midterm.js";
import { bookings, expenses, settings, type OwnerSettings } from "../db/schema.js";

export const DEFAULT_SETTINGS: OwnerSettings = {
  investment: 0,
  monthlyFixed: 0,
  cleaningPerStay: 0,
  stripeFeePct: 2.9,
  airbnbFeePct: 15.5,
  vrboFeePct: 8,
};

const DAY = 86400000;
const toMs = (d: string) => Date.parse(d + "T00:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

// Works whether the driver returns an array or a { rows } result.
const rowsOf = <T>(r: unknown): T[] => (Array.isArray(r) ? r : ((r as { rows?: T[] }).rows ?? [])) as T[];

export async function getSettings(): Promise<OwnerSettings> {
  const [row] = await db.select().from(settings).limit(1);
  return { ...DEFAULT_SETTINGS, ...(row?.data || {}) };
}

function estimatedFeeCents(b: typeof bookings.$inferSelect, s: OwnerSettings) {
  if (b.feeCents) return b.feeCents;
  const room = b.grossCents - b.taxCents;
  if (b.source === "direct") return Math.round(b.grossCents * (s.stripeFeePct / 100)) + (b.grossCents ? 30 : 0);
  if (b.source === "airbnb") return Math.round(room * (s.airbnbFeePct / 100));
  if (b.source === "vrbo") return Math.round(room * (s.vrboFeePct / 100));
  return 0;
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export async function computeMetrics(from: string, to: string) {
  const fromMs = toMs(from), toMsEx = toMs(to);
  const days = Math.max(1, Math.round((toMsEx - fromMs) / DAY));
  const s = await getSettings();
  const start = new Date(fromMs), end = new Date(toMsEx);

  // ---------- Stays ----------
  const all = await db.select().from(bookings);
  const confirmed = all.filter((b) => b.status === "confirmed");
  const overlapping = confirmed.filter((b) => b.checkin < to && b.checkout > from);
  const arrivals = confirmed.filter((b) => b.checkin >= from && b.checkin < to);
  const cancelledArrivals = all.filter((b) => b.status === "cancelled" && b.checkin >= from && b.checkin < to);

  let nightsBooked = 0, grossCents = 0, taxCents = 0, feeCents = 0;
  const weekdayBooked = [0, 0, 0, 0, 0, 0, 0];
  const weekdayAvail = [0, 0, 0, 0, 0, 0, 0];
  for (let t = fromMs; t < toMsEx; t += DAY) weekdayAvail[new Date(t).getUTCDay()]++;
  const monthly = new Map<string, { revenueCents: number; nights: number; available: number }>();
  for (let t = fromMs; t < toMsEx; t += DAY) {
    const k = iso(t).slice(0, 7);
    const m = monthly.get(k) || { revenueCents: 0, nights: 0, available: 0 };
    m.available++;
    monthly.set(k, m);
  }
  const bySource: Record<string, { stays: number; nights: number; revenueCents: number }> = {};

  // Mid-term stays: rent counts in the period it COVERS (each rent period spread over its own nights). The security
  // deposit lives only in stay_terms and is never revenue, a fee or a tax. Short-term stays below are unchanged.
  const mid = await midtermForMetrics();
  const midRent = new Map<number, { s: number; e: number; perNight: number }[]>();
  for (const p of mid.pays) {
    const n = Math.max(1, Math.round((toMs(p.period_end) - toMs(p.period_start)) / DAY));
    const arr = midRent.get(p.booking_id) || [];
    arr.push({ s: toMs(p.period_start), e: toMs(p.period_end), perNight: p.amount_cents / n });
    midRent.set(p.booking_id, arr);
  }
  const rentOn = (id: number, t: number) => (midRent.get(id) || []).reduce((a, r) => a + (t >= r.s && t < r.e ? r.perNight : 0), 0);

  // Revenue is spread evenly over each stay's nights so a period only counts the nights inside it.
  for (const b of overlapping) {
    const isMid = mid.terms.has(b.id);
    const perNightGross = !isMid && b.nights ? b.grossCents / b.nights : 0;
    const perNightTax = !isMid && b.nights ? b.taxCents / b.nights : 0;
    const perNightFee = b.nights ? estimatedFeeCents(b, s) / (isMid && mid.terms.get(b.id) ? 30 : b.nights) : 0;
    const src = (bySource[b.source] ||= { stays: 0, nights: 0, revenueCents: 0 });
    if (b.checkin >= from) src.stays++;
    for (let t = Math.max(toMs(b.checkin), fromMs); t < Math.min(toMs(b.checkout), toMsEx); t += DAY) {
      const dayGross = isMid ? rentOn(b.id, t) : perNightGross;
      nightsBooked++;
      grossCents += dayGross;
      taxCents += perNightTax;
      feeCents += perNightFee;
      weekdayBooked[new Date(t).getUTCDay()]++;
      src.nights++;
      src.revenueCents += dayGross - perNightTax;
      const m = monthly.get(iso(t).slice(0, 7));
      if (m) { m.nights++; m.revenueCents += dayGross - perNightTax; }
    }
  }
  const roomRevenueCents = grossCents - taxCents;
  const netRevenueCents = roomRevenueCents - feeCents;

  const guestKeys = new Set(arrivals.map((b) => (b.guestEmail || b.guestName || `#${b.id}`).toLowerCase()));
  // Lead time is measured for guests arriving in the period.
  const leadTimes = arrivals
    .filter((b) => b.bookedAt)
    .map((b) => Math.max(0, Math.round((toMs(b.checkin) - b.bookedAt!.getTime()) / DAY)));
  const leadBuckets = [
    { label: "0–7 days", min: 0, max: 7 },
    { label: "8–30 days", min: 8, max: 30 },
    { label: "31–60 days", min: 31, max: 60 },
    { label: "61–90 days", min: 61, max: 90 },
    { label: "90+ days", min: 91, max: Infinity },
  ].map((bk) => ({ label: bk.label, count: leadTimes.filter((d) => d >= bk.min && d <= bk.max).length }));
  const madeInPeriod = all.filter((b) => b.bookedAt && b.bookedAt >= start && b.bookedAt < end);

  // ---------- Costs & ROI ----------
  const [{ total: loggedCents }] = await db
    .select({ total: sql<number>`coalesce(sum(${expenses.amountCents}), 0)::int` })
    .from(expenses)
    .where(and(gte(expenses.spentOn, from), lt(expenses.spentOn, to)));
  const fixedCents = Math.round(s.monthlyFixed * 100 * (days / 30.4375));
  const cleaningCents = Math.round(s.cleaningPerStay * 100 * arrivals.length);
  const expenseCents = loggedCents + fixedCents + cleaningCents;
  const profitCents = netRevenueCents - expenseCents;
  const investmentCents = s.investment * 100;
  const roiPct = investmentCents > 0 ? (profitCents / investmentCents) * 100 : null;

  // ---------- Website traffic ----------
  const range = sql`created_at >= ${start.toISOString()} and created_at < ${end.toISOString()}`;
  const [traffic] = rowsOf<{ views: number; visitors: number; sessions: number }>(
    await db.execute(sql`select count(*)::int as views, count(distinct visitor_id)::int as visitors,
      count(distinct session_id)::int as sessions from page_views where ${range}`),
  );
  const [sess] = rowsOf<{ bounces: number; avg_ms: number }>(
    await db.execute(sql`select count(*) filter (where n = 1)::int as bounces, coalesce(avg(ms), 0)::float as avg_ms
      from (select session_id, count(*) as n, sum(duration_ms) as ms from page_views where ${range} group by session_id) s`),
  );
  const daily = rowsOf<{ day: string; visitors: number; views: number }>(
    await db.execute(sql`select to_char(date_trunc('day', created_at at time zone 'America/New_York'), 'YYYY-MM-DD') as day,
      count(distinct visitor_id)::int as visitors, count(*)::int as views
      from page_views where ${range} group by 1 order by 1`),
  );
  const pages = rowsOf<{ path: string; views: number; visitors: number; avg_ms: number }>(
    await db.execute(sql`select path, count(*)::int as views, count(distinct visitor_id)::int as visitors,
      coalesce(avg(duration_ms) filter (where duration_ms > 0), 0)::float as avg_ms
      from page_views where ${range} group by path order by views desc limit 20`),
  );
  const sections = rowsOf<{ section: string; total_ms: number; avg_ms: number; views: number }>(
    await db.execute(sql`select key as section, sum(value::int)::float as total_ms, avg(value::int)::float as avg_ms, count(*)::int as views
      from page_views, jsonb_each_text(sections) where ${range} group by key order by total_ms desc`),
  );
  const sources = rowsOf<{ source: string; visitors: number }>(
    await db.execute(sql`select source, count(distinct visitor_id)::int as visitors from page_views where ${range}
      group by source order by visitors desc limit 10`),
  );
  const devices = rowsOf<{ device: string; visitors: number }>(
    await db.execute(sql`select device, count(distinct visitor_id)::int as visitors from page_views where ${range}
      group by device order by visitors desc`),
  );
  const countries = rowsOf<{ country: string; visitors: number }>(
    await db.execute(sql`select country, count(distinct visitor_id)::int as visitors from page_views
      where ${range} and country <> '' group by country order by visitors desc limit 8`),
  );
  const funnelRows = rowsOf<{ name: string; visitors: number }>(
    await db.execute(sql`select name, count(distinct visitor_id)::int as visitors from events where ${range} group by name`),
  );
  const ev = Object.fromEntries(funnelRows.map((r) => [r.name, r.visitors]));
  const directMade = madeInPeriod.filter((b) => b.source === "direct" && b.status === "confirmed").length;

  const today = iso(Date.now());
  const upcoming = confirmed
    .filter((b) => b.checkout >= today)
    .sort((a, b) => a.checkin.localeCompare(b.checkin))
    .slice(0, 8)
    .map((b) => ({ id: b.id, source: b.source, guestName: b.guestName, checkin: b.checkin, checkout: b.checkout, nights: b.nights, guests: b.guests, grossCents: b.grossCents }));

  return {
    period: { from, to, days },
    stays: {
      arrivals: arrivals.length,
      uniqueGuests: guestKeys.size,
      reservationsMade: madeInPeriod.length,
      cancellations: cancelledArrivals.length,
      cancellationRatePct: arrivals.length + cancelledArrivals.length ? (cancelledArrivals.length / (arrivals.length + cancelledArrivals.length)) * 100 : 0,
      nightsBooked,
      nightsAvailable: days,
      occupancyPct: (nightsBooked / days) * 100,
      avgLengthOfStay: arrivals.filter((b) => !mid.terms.get(b.id)).length ? arrivals.filter((b) => !mid.terms.get(b.id)).reduce((a, b) => a + b.nights, 0) / arrivals.filter((b) => !mid.terms.get(b.id)).length : 0,
      avgGuests: arrivals.filter((b) => b.guests).length
        ? arrivals.filter((b) => b.guests).reduce((a, b) => a + b.guests, 0) / arrivals.filter((b) => b.guests).length
        : 0,
      leadTimeAvg: leadTimes.length ? leadTimes.reduce((a, b) => a + b, 0) / leadTimes.length : null,
      leadTimeMedian: leadTimes.length ? median(leadTimes) : null,
      leadSample: leadTimes.length,
      leadBuckets,
      weekday: weekdayBooked.map((n, i) => ({ day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][i], occupancyPct: weekdayAvail[i] ? (n / weekdayAvail[i]) * 100 : 0 })),
      bySource,
      upcoming,
    },
    money: {
      grossCents: Math.round(grossCents),
      taxCents: Math.round(taxCents),
      roomRevenueCents: Math.round(roomRevenueCents),
      feeCents: Math.round(feeCents),
      netRevenueCents: Math.round(netRevenueCents),
      adrCents: nightsBooked ? Math.round(roomRevenueCents / nightsBooked) : 0,
      revparCents: Math.round(roomRevenueCents / days),
      expenseCents,
      expenseBreakdown: { loggedCents, fixedCents, cleaningCents },
      profitCents: Math.round(profitCents),
      roiPct,
      roiAnnualizedPct: roiPct === null ? null : roiPct * (365 / days),
      marginPct: netRevenueCents > 0 ? (profitCents / netRevenueCents) * 100 : null,
      monthly: [...monthly.entries()].map(([month, m]) => ({ month, revenueCents: Math.round(m.revenueCents), nights: m.nights, occupancyPct: (m.nights / m.available) * 100 })),
    },
    traffic: {
      visitors: traffic?.visitors || 0,
      sessions: traffic?.sessions || 0,
      pageViews: traffic?.views || 0,
      bounceRatePct: traffic?.sessions ? ((sess?.bounces || 0) / traffic.sessions) * 100 : 0,
      avgSessionMs: sess?.avg_ms || 0,
      conversionPct: traffic?.visitors ? (directMade / traffic.visitors) * 100 : 0,
      daily,
      pages,
      sections,
      sources,
      devices,
      countries,
      funnel: [
        { step: "Visited the site", visitors: traffic?.visitors || 0 },
        { step: "Opened booking", visitors: ev.book_open || 0 },
        { step: "Picked dates", visitors: ev.reserve_click || 0 },
        { step: "Started checkout", visitors: ev.checkout_start || 0 },
        { step: "Booked direct", visitors: directMade },
      ],
      outbound: { airbnb: ev.airbnb_click || 0, vrbo: ev.vrbo_click || 0, inquiry: ev.inquiry || 0 },
      offer: { started: ev.offer_start || 0, atCheckout: ev.offer_checkout || 0 },
    },
    settings: s,
  };
}

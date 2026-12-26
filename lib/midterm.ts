import { sql } from "drizzle-orm";
import { db } from "../db/index.js";

/**
 * Mid-term stays (lease-based, billed monthly). A booking is "mid-term" when it has a row in stay_terms;
 * every booking without one is a short-term stay and is never touched by this module.
 *
 *  - rent_payments: the rent schedule. One row per rent period; revenue is recognised in the period it COVERS.
 *  - stay_terms:    lease terms, security deposit, late-fee rules. The deposit lives ONLY here — it is never revenue.
 *  - lease_files:   the uploaded lease, stored in the database (bytea). No public URL ever exists for it; the only
 *                   way to read it is the owner-authenticated download endpoint.
 * Tables are created on first use, like the members/reviews tables.
 */
export const OPEN_END = "2099-12-31"; // checkout stored for a month-to-month stay with no end date yet (keeps dates blocked)
const rowsOf = <T,>(r: unknown): T[] => (Array.isArray(r) ? r : ((r as { rows?: T[] }).rows ?? [])) as T[];

// ---------------------------------------------------------------- pure helpers (no I/O, unit-tested)
const pad = (n: number) => String(n).padStart(2, "0");
const dim = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
const ms = (d: string) => Date.parse(d + "T00:00:00Z");
export const nightsBetween = (a: string, b: string) => Math.round((ms(b) - ms(a)) / 86400000);
export function addDays(d: string, n: number) { return new Date(ms(d) + n * 86400000).toISOString().slice(0, 10); }
/** same day-of-month k months later, clamped to the month's length (Jan 31 + 1 = Feb 28) */
export function addMonths(d: string, k: number) {
  const [y, m, day] = d.split("-").map(Number);
  const t = m - 1 + k, yy = y + Math.floor(t / 12), mm = ((t % 12) + 12) % 12;
  return `${yy}-${pad(mm + 1)}-${pad(Math.min(day, dim(yy, mm)))}`;
}
const firstOfNextMonth = (d: string) => { const [y, m] = d.split("-").map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`; };
const daysInMonthOf = (d: string) => { const [y, m] = d.split("-").map(Number); return dim(y, m - 1); };

export type Period = { start: string; end: string; amountCents: number; dueOn: string | null; partial: boolean };

/**
 * Rent schedule. `end` is exclusive (the next period starts on it). A partial first/last period is prorated by
 * nights ÷ days in the month the period starts in. The first payment is "due at signing" (dueOn = null).
 *  basis "anniversary": periods run from the move-in day (Jan 20 → Feb 19, Feb 20 → Mar 19 …)
 *  basis "calendar":    a partial first month, then whole calendar months, then a partial last month
 * checkout = null → no end date: generates whole months until `through`.
 */
export function buildSchedule(o: { checkin: string; checkout: string | null; rentCents: number; basis: "anniversary" | "calendar"; through?: string }): Period[] {
  const out: Period[] = [];
  const { checkin, checkout, rentCents, basis } = o;
  const prorate = (s: string, e: string) => Math.round((rentCents * nightsBetween(s, e)) / daysInMonthOf(s));
  const limit = checkout ?? (o.through && o.through > checkin ? o.through : checkin);   // open-ended: always the first period, then each month as it comes due
  for (let k = 0; k < 600; k++) {
    let s: string, e: string, full: boolean;
    if (basis === "anniversary") { s = addMonths(checkin, k); e = addMonths(checkin, k + 1); full = true; }
    else if (k === 0) { s = checkin; e = firstOfNextMonth(checkin); full = checkin.endsWith("-01"); }
    else { s = out[k - 1].end; e = firstOfNextMonth(s); full = true; }
    if (checkout ? s >= checkout : s > limit) break;
    let partial = !full;
    if (checkout && e > checkout) { e = checkout; partial = true; }
    out.push({ start: s, end: e, partial, amountCents: partial ? prorate(s, e) : rentCents, dueOn: k === 0 ? null : s });
  }
  return out;
}

export type PayStatus = "paid" | "partial" | "late" | "due";
export function payStatus(p: { amount_cents: number; paid_on: string | null; paid_cents: number | null; due_on: string | null }, graceDays: number, today: string): PayStatus {
  if (p.paid_on) return (p.paid_cents ?? p.amount_cents) < p.amount_cents ? "partial" : "paid";
  if (p.due_on && today > addDays(p.due_on, graceDays)) return "late";
  return "due";
}

// ---------------------------------------------------------------- storage
let ready: Promise<unknown> | null = null;
export function ensureMidterm() {
  ready ??= (async () => {
    await db.execute(sql`create table if not exists stay_terms (
      booking_id integer primary key, lease_type text not null default 'fixed', notice_days integer, open_ended boolean not null default false,
      occupants integer, rent_cents integer not null default 0, basis text not null default 'anniversary',
      deposit_cents integer not null default 0, deposit_received_on date, deposit_returned_on date, deposit_returned_cents integer,
      late_fee_cents integer not null default 0, grace_days integer not null default 0, utilities_included boolean not null default false,
      lease_name text, lease_mime text, lease_size integer, updated_at timestamptz not null default now())`);
    await db.execute(sql`create table if not exists rent_payments (
      id serial primary key, booking_id integer not null, period_start date not null, period_end date not null, due_on date,
      amount_cents integer not null, paid_on date, paid_cents integer, note text not null default '')`);
    await db.execute(sql`create index if not exists rent_payments_booking_idx on rent_payments (booking_id)`);
    await db.execute(sql`create table if not exists lease_files (booking_id integer primary key, data bytea not null)`);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export type Terms = {
  booking_id: number; lease_type: "fixed" | "month_to_month"; notice_days: number | null; open_ended: boolean; occupants: number | null;
  rent_cents: number; basis: "anniversary" | "calendar"; deposit_cents: number; deposit_received_on: string | null;
  deposit_returned_on: string | null; deposit_returned_cents: number | null; late_fee_cents: number; grace_days: number;
  utilities_included: boolean; lease_name: string | null; lease_mime: string | null; lease_size: number | null;
};
const TERM_COLS = sql`booking_id, lease_type, notice_days, open_ended, occupants, rent_cents, basis, deposit_cents,
  deposit_received_on::text as deposit_received_on, deposit_returned_on::text as deposit_returned_on, deposit_returned_cents,
  late_fee_cents, grace_days, utilities_included, lease_name, lease_mime, lease_size`;
export type Payment = { id: number; booking_id: number; period_start: string; period_end: string; due_on: string | null; amount_cents: number; paid_on: string | null; paid_cents: number | null; note: string };

export async function getTerms(id: number): Promise<Terms | undefined> {
  await ensureMidterm();
  return rowsOf<Terms>(await db.execute(sql`select ${TERM_COLS} from stay_terms where booking_id = ${id}`))[0];
}
export async function getPayments(id: number): Promise<Payment[]> {
  await ensureMidterm();
  return rowsOf<Payment>(await db.execute(sql`select id, booking_id, period_start::text as period_start, period_end::text as period_end, due_on::text as due_on,
    amount_cents, paid_on::text as paid_on, paid_cents, note from rent_payments where booking_id = ${id} order by period_start`));
}
async function booking(id: number) {
  return rowsOf<{ id: number; checkin: string; checkout: string }>(await db.execute(sql`select id, checkin::text as checkin, checkout::text as checkout from bookings where id = ${id}`))[0];
}

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const cents = (v: unknown) => Math.max(0, Math.round((Number(v) || 0) * 100));
const dOrNull = (v: unknown) => (isDate(v) ? v : null);

export function termsInput(b: Record<string, unknown>) {
  const lease = b.lease_type === "month_to_month" ? "month_to_month" : "fixed";
  const rent = cents(b.rent);
  if (!rent) return { error: "Monthly rent is required." };
  return {
    lease_type: lease as "fixed" | "month_to_month",
    notice_days: lease === "month_to_month" ? Math.max(0, parseInt(String(b.notice_days || 30), 10) || 0) : null,
    occupants: Math.max(0, parseInt(String(b.occupants || 0), 10) || 0) || null,
    rent_cents: rent,
    basis: (b.basis === "calendar" ? "calendar" : "anniversary") as "anniversary" | "calendar",
    deposit_cents: cents(b.deposit),
    deposit_received_on: dOrNull(b.deposit_received_on),
    deposit_returned_on: dOrNull(b.deposit_returned_on),
    deposit_returned_cents: b.deposit_returned === "" || b.deposit_returned == null ? null : cents(b.deposit_returned),
    late_fee_cents: cents(b.late_fee),
    grace_days: Math.max(0, parseInt(String(b.grace_days || 0), 10) || 0),
    utilities_included: b.utilities_included === true || b.utilities_included === "on" || b.utilities_included === "true",
  };
}

/** Create/update the lease terms and (re)build the rent schedule. Paid rows are kept as-is; unpaid rows are regenerated. */
export async function saveTerms(id: number, t: NonNullable<ReturnType<typeof termsInput>> & { error?: undefined }, today: string) {
  await ensureMidterm();
  const bk = await booking(id);
  if (!bk) throw new Error("Booking not found.");
  const openEnded = bk.checkout === OPEN_END;
  if (openEnded && t.lease_type !== "month_to_month") throw new Error("A fixed-term lease needs a move-out date.");
  await db.execute(sql`insert into stay_terms (booking_id, lease_type, notice_days, open_ended, occupants, rent_cents, basis, deposit_cents, deposit_received_on,
      deposit_returned_on, deposit_returned_cents, late_fee_cents, grace_days, utilities_included)
    values (${id}, ${t.lease_type}, ${t.notice_days}, ${openEnded}, ${t.occupants}, ${t.rent_cents}, ${t.basis}, ${t.deposit_cents}, ${t.deposit_received_on},
      ${t.deposit_returned_on}, ${t.deposit_returned_cents}, ${t.late_fee_cents}, ${t.grace_days}, ${t.utilities_included})
    on conflict (booking_id) do update set lease_type = excluded.lease_type, notice_days = excluded.notice_days, open_ended = excluded.open_ended,
      occupants = excluded.occupants, rent_cents = excluded.rent_cents, basis = excluded.basis, deposit_cents = excluded.deposit_cents,
      deposit_received_on = excluded.deposit_received_on, deposit_returned_on = excluded.deposit_returned_on, deposit_returned_cents = excluded.deposit_returned_cents,
      late_fee_cents = excluded.late_fee_cents, grace_days = excluded.grace_days, utilities_included = excluded.utilities_included, updated_at = now()`);
  await rebuildSchedule(id, today);
}

/** Keep every payment that has been recorded as paid; regenerate the unpaid remainder from the latest paid period onward. */
export async function rebuildSchedule(id: number, today: string) {
  const [bk, t, pays] = await Promise.all([booking(id), getTerms(id), getPayments(id)]);
  if (!bk || !t) return;
  const openEnded = bk.checkout === OPEN_END;
  const kept = pays.filter((p) => p.paid_on);
  await db.execute(sql`delete from rent_payments where booking_id = ${id} and paid_on is null`);
  const sched = buildSchedule({ checkin: bk.checkin, checkout: openEnded ? null : bk.checkout, rentCents: t.rent_cents, basis: t.basis, through: addDays(today, 45) });
  for (const p of sched) {
    if (kept.some((k) => k.period_start < p.end && k.period_end > p.start)) continue; // already paid: leave it alone
    await db.execute(sql`insert into rent_payments (booking_id, period_start, period_end, due_on, amount_cents) values (${id}, ${p.start}, ${p.end}, ${p.dueOn}, ${p.amountCents})`);
  }
  // the booking's "total" is the contracted rent — never the deposit
  const [{ s }] = rowsOf<{ s: number }>(await db.execute(sql`select coalesce(sum(amount_cents), 0)::int as s from rent_payments where booking_id = ${id}`));
  await db.execute(sql`update bookings set gross_cents = ${s}, tax_cents = 0, nights = ${openEnded ? 30 : nightsBetween(bk.checkin, bk.checkout)} where id = ${id}`);
}

/** Month-to-month with no end date: make sure the next unpaid period exists (called when the dashboard loads). */
export async function extendOpenEnded(today: string) {
  await ensureMidterm();
  const ids = rowsOf<{ booking_id: number }>(await db.execute(sql`select t.booking_id from stay_terms t join bookings b on b.id = t.booking_id
    where t.open_ended and b.status = 'confirmed'`));
  for (const { booking_id } of ids) {
    const [{ last }] = rowsOf<{ last: string | null }>(await db.execute(sql`select max(period_end)::text as last from rent_payments where booking_id = ${booking_id}`));
    if (!last || last > addDays(today, 30)) continue;
    await rebuildSchedule(booking_id, today);
  }
}

export async function updatePayment(pid: number, b: Record<string, unknown>) {
  await ensureMidterm();
  const amount = b.amount === "" || b.amount == null ? null : cents(b.amount);
  const paidOn = dOrNull(b.paid_on);
  const paid = b.paid === "" || b.paid == null ? null : cents(b.paid);
  await db.execute(sql`update rent_payments set paid_on = ${paidOn}, paid_cents = ${paidOn ? paid : null},
    due_on = ${dOrNull(b.due_on)}, amount_cents = coalesce(${amount}, amount_cents), note = ${String(b.note ?? "").slice(0, 200)} where id = ${pid}`);
  const r = rowsOf<{ booking_id: number }>(await db.execute(sql`select booking_id from rent_payments where id = ${pid}`))[0];
  if (r) {
    const [{ s }] = rowsOf<{ s: number }>(await db.execute(sql`select coalesce(sum(amount_cents), 0)::int as s from rent_payments where booking_id = ${r.booking_id}`));
    await db.execute(sql`update bookings set gross_cents = ${s} where id = ${r.booking_id}`);
  }
  return r?.booking_id;
}

export async function removeMidterm(id: number) {
  await ensureMidterm();
  await db.execute(sql`delete from lease_files where booking_id = ${id}`);
  await db.execute(sql`delete from rent_payments where booking_id = ${id}`);
  await db.execute(sql`delete from stay_terms where booking_id = ${id}`);
}

// ---------------------------------------------------------------- lease file (private)
const MAX_LEASE = 4 * 1024 * 1024;
const OK = { pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" } as const;
export function checkLease(name: string, b64: string) {
  const ext = (name.split(".").pop() || "").toLowerCase() as keyof typeof OK;
  if (!OK[ext]) return { error: "The lease must be a PDF or Word file (.pdf, .doc, .docx)." };
  const buf = Buffer.from(b64, "base64");
  if (!buf.length) return { error: "That file is empty." };
  if (buf.length > MAX_LEASE) return { error: "The lease is over 4 MB. Please compress it." };
  const magic = buf.subarray(0, 4).toString("latin1");
  const good = ext === "pdf" ? magic === "%PDF" : ext === "docx" ? magic.startsWith("PK") : buf.subarray(0, 4).toString("hex") === "d0cf11e0";
  if (!good) return { error: "That file's contents don't match its type." };
  return { buf, mime: OK[ext], name: name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) };
}
export async function saveLease(id: number, f: { buf: Buffer; mime: string; name: string }) {
  await ensureMidterm();
  if (!(await getTerms(id))) throw new Error("Save the mid-term details first.");
  await db.execute(sql`insert into lease_files (booking_id, data) values (${id}, ${f.buf}) on conflict (booking_id) do update set data = excluded.data`);
  await db.execute(sql`update stay_terms set lease_name = ${f.name}, lease_mime = ${f.mime}, lease_size = ${f.buf.length}, updated_at = now() where booking_id = ${id}`);
}
export async function readLease(id: number) {
  await ensureMidterm();
  const t = await getTerms(id);
  const r = rowsOf<{ data: Buffer | Uint8Array }>(await db.execute(sql`select data from lease_files where booking_id = ${id}`))[0];
  if (!t || !r) return null;
  return { data: Buffer.from(r.data), mime: t.lease_mime || "application/octet-stream", name: t.lease_name || "lease" };
}
export async function deleteLease(id: number) {
  await ensureMidterm();
  await db.execute(sql`delete from lease_files where booking_id = ${id}`);
  await db.execute(sql`update stay_terms set lease_name = null, lease_mime = null, lease_size = null where booking_id = ${id}`);
}

// ---------------------------------------------------------------- summaries used by the dashboard + metrics
export async function summaryFor(today: string) {
  await ensureMidterm();
  const terms = rowsOf<Terms>(await db.execute(sql`select ${TERM_COLS} from stay_terms`));
  const pays = rowsOf<Payment>(await db.execute(sql`select id, booking_id, period_start::text as period_start, period_end::text as period_end, due_on::text as due_on,
    amount_cents, paid_on::text as paid_on, paid_cents, note from rent_payments`));
  const out: Record<number, { openEnded: boolean; leaseType: string; rentCents: number; scheduledCents: number; collectedCents: number; lateCents: number; nextDue: string | null; depositHeldCents: number; hasLease: boolean }> = {};
  for (const t of terms) {
    const mine = pays.filter((p) => p.booking_id === t.booking_id);
    const collected = mine.reduce((a, p) => a + (p.paid_on ? (p.paid_cents ?? p.amount_cents) : 0), 0);
    const late = mine.filter((p) => payStatus(p, t.grace_days, today) === "late").reduce((a, p) => a + p.amount_cents, 0);
    const next = mine.filter((p) => !p.paid_on).map((p) => p.due_on).filter(Boolean).sort()[0] ?? null;
    const held = t.deposit_received_on ? Math.max(0, t.deposit_cents - (t.deposit_returned_cents ?? 0)) : 0;
    out[t.booking_id] = { openEnded: t.open_ended, leaseType: t.lease_type, rentCents: t.rent_cents, scheduledCents: mine.reduce((a, p) => a + p.amount_cents, 0), collectedCents: collected, lateCents: late, nextDue: next, depositHeldCents: held, hasLease: !!t.lease_name };
  }
  return out;
}

/** For metrics: which bookings are mid-term, their rent periods, and whether they are open-ended. */
export async function midtermForMetrics() {
  await ensureMidterm();
  const terms = new Map(rowsOf<{ booking_id: number; open_ended: boolean }>(await db.execute(sql`select booking_id, open_ended from stay_terms`)).map((t) => [t.booking_id, t.open_ended]));
  const pays = rowsOf<{ booking_id: number; period_start: string; period_end: string; amount_cents: number }>(await db.execute(
    sql`select booking_id, period_start::text as period_start, period_end::text as period_end, amount_cents from rent_payments`));
  return { terms, pays };
}

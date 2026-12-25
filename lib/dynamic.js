/**
 * Dynamic pricing + real-demand urgency engine. Pure functions, no I/O.
 * Used by: netlify/functions/market.mts (public rates + banners) and create-checkout.js (authoritative
 * price at payment), so the number a guest sees is the number Stripe charges.
 *
 * Inputs are REAL data only: merged busy ranges (Airbnb + VRBO + direct + hand-entered Furnished Finder /
 * tenant bookings) and the owner's blocked ranges. Nothing here is random or invented.
 *
 * Rate for an open night = static rate (pricing.json: rule > weekend > base) adjusted by
 *   + demand:      how full the surrounding +/- `window` days already are
 *   - last-minute: still-open nights 0-14 days out get stepped discounts
 *   - orphan gap:  an open run shorter than the minimum stay, sandwiched between bookings
 * then clamped to maxSwingPct around the static rate, and to [floor, ceiling].
 * Owner "rules" (holidays) are never touched. Set dynamic.enabled=false to turn it all off.
 */
const DAY = 86400000;
const dn = (s) => Math.floor(Date.parse(s + 'T00:00:00Z') / DAY);
const ds = (n) => new Date(n * DAY).toISOString().slice(0, 10);

function settings(P) {
  const d = (P && P.dynamic) || {};
  return {
    enabled: d.enabled !== false,
    floor: d.floor == null ? 129 : d.floor,
    ceiling: d.ceiling == null ? 399 : d.ceiling,
    maxSwingPct: d.maxSwingPct == null ? 25 : d.maxSwingPct,
    window: d.window == null ? 10 : d.window,
    hot: d.hot || [{ occ: 75, pct: 10 }, { occ: 55, pct: 5 }],
    cold: d.cold || { occ: 20, minDaysOut: 21, pct: -5 },
    lastMinute: d.lastMinute || [{ days: 3, pct: -15 }, { days: 7, pct: -10 }, { days: 14, pct: -5 }],
    gapFill: d.gapFill || { enabled: true, pct: -10 },
    urgency: Object.assign({ monthBookedPct: 65, maxNightsLeft: 10, soonDays: 10, max: 3 }, d.urgency || {}),
  };
}

function staticRate(P, s) {
  for (const r of P.rules || []) if (s >= r.from && s < r.to) return { rate: r.nightly, rule: true };
  const dow = new Date(s + 'T00:00:00Z').getUTCDay();
  if ((P.weekendDays || []).includes(dow)) return { rate: P.weekend, rule: false };
  return { rate: P.base, rule: false };
}

/** busy: [{from,to}] reservations (to exclusive). Returns { rates, gaps, urgency }. */
function buildMarket(P, busy, today, horizon) {
  const S = settings(P), H = horizon || 365, t0 = dn(today);
  const minN = P.minNights || 1;
  const st = new Uint8Array(H); // 0 open, 1 booked, 2 owner-blocked
  const mark = (list, v) => (list || []).forEach((r) => {
    for (let d = Math.max(dn(r.from), t0); d < Math.min(dn(r.to), t0 + H); d++) if (st[d - t0] !== 1 || v === 1) st[d - t0] = v;
  });
  mark(P.blockedRanges, 2); mark(busy, 1);

  // open runs bounded on both sides by a booking/block (and not starting today) = orphan gaps
  const gaps = [];
  for (let i = 0; i < H;) {
    if (st[i] !== 0) { i++; continue; }
    let j = i; while (j < H && st[j] === 0) j++;
    const len = j - i;
    if (i > 0 && j < H && len < minN && len >= 1) gaps.push({ from: ds(t0 + i), to: ds(t0 + j), nights: len });
    i = j;
  }
  const inGap = new Set(); gaps.forEach((g) => { for (let d = dn(g.from); d < dn(g.to); d++) inGap.add(d); });

  // prefix sums for window occupancy (booked / (booked+open); owner-blocked nights excluded)
  const pb = [0], ps = [0];
  for (let i = 0; i < H; i++) { pb.push(pb[i] + (st[i] === 1 ? 1 : 0)); ps.push(ps[i] + (st[i] === 2 ? 0 : 1)); }

  // month-level booked share, so we never discount a night inside a month we are advertising as filling up
  const mShare = {};
  { const bk = {}, op = {};
    for (let i = 0; i < H; i++) { const k = ds(t0 + i).slice(0, 7); if (st[i] === 1) bk[k] = (bk[k] || 0) + 1; else if (st[i] === 0) op[k] = (op[k] || 0) + 1; }
    Object.keys(Object.assign({}, bk, op)).forEach((k) => { const t = (bk[k] || 0) + (op[k] || 0); mShare[k] = t ? ((bk[k] || 0) / t) * 100 : 0; }); }

  const rates = {};
  for (let i = 0; i < H; i++) {
    const s = ds(t0 + i), b = staticRate(P, s), tags = [];
    let pct = 0;
    if (S.enabled && !b.rule && st[i] === 0) {
      const lo = Math.max(0, i - S.window), hi = Math.min(H, i + S.window + 1);
      const sell = ps[hi] - ps[lo], occ = sell ? ((pb[hi] - pb[lo]) / sell) * 100 : 0;
      const hot = S.hot.slice().sort((a, c) => c.occ - a.occ).find((h) => occ >= h.occ);
      if (hot) { pct += hot.pct; tags.push('demand'); }
      else if (occ <= S.cold.occ && i >= S.cold.minDaysOut && (mShare[s.slice(0, 7)] || 0) < S.urgency.monthBookedPct) { pct += S.cold.pct; tags.push('slow'); }
      const lm = S.lastMinute.slice().sort((a, c) => a.days - c.days).find((x) => i <= x.days);
      if (lm) { pct += lm.pct; tags.push('last-minute'); }
      if (S.gapFill.enabled && inGap.has(t0 + i)) { pct += S.gapFill.pct; tags.push('gap'); }
      pct = Math.max(-S.maxSwingPct, Math.min(S.maxSwingPct, pct));
    }
    let r = Math.round(b.rate * (1 + pct / 100));
    if (S.enabled && !b.rule) r = Math.min(S.ceiling, Math.max(S.floor, r));
    rates[s] = { rate: r, base: b.rate, tags, state: st[i] === 1 ? 'booked' : st[i] === 2 ? 'blocked' : 'open' };
  }

  // ---- urgency: only statements that are literally true of the calendar right now ----
  const U = S.urgency, out = [];
  const runFrom = (a, b) => { // first open run >= minNights (or an exact gap) inside [a,b)
    for (let i = a; i < b;) {
      if (st[i - t0] !== 0) { i++; continue; }
      let j = i; while (j < b && st[j - t0] === 0) j++;
      if (j - i >= minN) return { from: ds(i), to: ds(Math.min(j, i + minN)) };
      i = j;
    }
    return null;
  };
  const avg = (a, b) => { let s = 0, n = 0; for (let d = dn(a); d < dn(b); d++) { s += rates[ds(d)].rate; n++; } return Math.round(s / n); };
  // 1) soon-open stays with a real discount
  const soonEnd = Math.min(t0 + H, t0 + U.soonDays + minN);
  const soon = runFrom(t0, soonEnd);
  if (soon) {
    let b = 0, r = 0; for (let d = dn(soon.from); d < dn(soon.to); d++) { b += rates[ds(d)].base; r += rates[ds(d)].rate; }
    if (r < b) out.push({ kind: 'last-minute', ci: soon.from, co: soon.to, rate: avg(soon.from, soon.to), savePct: Math.round((1 - r / b) * 100) });
  }
  // 2) months that are genuinely filling up
  const d0 = new Date(t0 * DAY);
  for (let m = 0; m < 5; m++) {
    const y = d0.getUTCFullYear(), mo = d0.getUTCMonth() + m;
    const a = Math.max(t0, Math.floor(Date.UTC(y, mo, 1) / DAY)), z = Math.min(t0 + H, Math.floor(Date.UTC(y, mo + 1, 1) / DAY));
    let bk = 0, op = 0;
    for (let d = a; d < z; d++) { const v = st[d - t0]; if (v === 1) bk++; else if (v === 0) op++; }
    if (bk + op < 7 || op === 0 || op > U.maxNightsLeft) continue;
    const share = Math.round((bk / (bk + op)) * 100);
    if (share < U.monthBookedPct) continue;
    const run = runFrom(a, z); if (!run) continue; // don't advertise nights nobody can actually book
    const name = new Date(Date.UTC(y, mo, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
    out.push({ kind: 'filling', month: name, share, left: op, ci: run.from, co: run.to, rate: avg(run.from, run.to) });
  }
  // 3) orphan gap short stays
  gaps.filter((g) => dn(g.from) - t0 <= 45).slice(0, 1).forEach((g) =>
    out.push({ kind: 'gap', ci: g.from, co: g.to, nights: g.nights, rate: avg(g.from, g.to) }));
  return { rates, gaps, urgency: out.slice(0, U.max), floor: S.floor, ceiling: S.ceiling, generated: new Date().toISOString() };
}

/** Minimum nights allowed for a given stay: P.minNights, unless it exactly fills an orphan gap. */
function minNightsFor(P, gaps, ci, co) {
  const g = (gaps || []).find((x) => x.from === ci && x.to === co);
  return g ? g.nights : (P.minNights || 1);
}

module.exports = { buildMarket, minNightsFor, staticRate, settings };

/**
 * Netlify serverless function: /.netlify/functions/create-checkout
 * Computes the exact dynamic total (from pricing.json) for the requested dates
 * and guests — weekday/weekend/seasonal nightly + per-guest fee + length-of-stay
 * discount + service fee + Cartersville taxes — and creates a Stripe Checkout
 * Session for that amount. Returns { url }.
 *
 * REQUIRES a Netlify environment variable:  STRIPE_SECRET_KEY = sk_live_...
 * Uses Stripe's REST API via fetch — no npm packages, so manual deploys work.
 */
function priceForNight(dateStr, P){
  for (const r of (P.rules || [])) { if (dateStr >= r.from && dateStr < r.to) return r.nightly; }
  const day = new Date(dateStr + 'T00:00:00').getDay();
  if ((P.weekendDays || []).includes(day)) return P.weekend;
  return P.base;
}
function compute(ci, co, guests, memberCode, P){
  let acc = 0, n = 0;
  for (let d = new Date(ci + 'T00:00:00'); d < new Date(co + 'T00:00:00'); d.setDate(d.getDate() + 1)){
    acc += priceForNight(d.toISOString().slice(0,10), P); n++;
  }
  const g = Math.max(1, parseInt(guests || '1', 10));
  const extraG = Math.max(0, g - (P.guestsIncluded || 1));
  const extraSub = extraG * (P.extraGuestFee || 0) * n;
  const sub = acc + extraSub;
  let discPct = 0, discLabel = 'Discount';
  (P.discounts || []).forEach(d => { if (n >= d.minNights && d.percent > discPct){ discPct = d.percent; discLabel = d.label || discLabel; } });
  const disc = Math.round(sub * discPct) / 100;
  const memberOk = memberCode && P.memberCode && String(memberCode).trim().toUpperCase() === String(P.memberCode).toUpperCase();
  const memberDisc = memberOk ? Math.round(sub * (P.memberDiscountPercent || 0)) / 100 : 0;
  const dsub = sub - disc - memberDisc;
  const clean = P.cleaningFee || 0;
  const svc = Math.round((dsub + clean) * (P.serviceFeePct || 0)) / 100;
  const taxPct = ((P.hotelExciseTaxPct || 0) + (P.salesTaxPct || 0)) / 100;
  const tax = Math.round(((dsub + clean) * taxPct + (P.stateNightFee || 0) * n) * 100) / 100;
  return { n, g, acc, extraSub, extraG, disc, memberDisc, discLabel, dsub, clean, svc, tax };
}
function json(code, obj){
  return { statusCode: code, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: JSON.stringify(obj) };
}

exports.handler = async (event) => {
  try{
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) return json(400, { error: 'Payments are not configured yet (missing STRIPE_SECRET_KEY).' });

    const p = event.httpMethod === 'POST' ? JSON.parse(event.body || '{}') : (event.queryStringParameters || {});
    const checkin = p.checkin, checkout = p.checkout, guests = p.guests || '1', memberCode = p.memberCode || '';
    if (!checkin || !checkout) return json(400, { error: 'Missing check-in / check-out dates.' });

    const origin = `https://${event.headers.host}`;
    const P = await (await fetch(origin + '/pricing.json', { cache: 'no-store' })).json();
    const c = compute(checkin, checkout, guests, memberCode, P);
    if (c.n < (P.minNights || 1)) return json(400, { error: 'Minimum stay is ' + (P.minNights || 1) + ' nights.' });

    const factor = (c.acc + c.extraSub) > 0 ? (c.dsub / (c.acc + c.extraSub)) : 1;
    const accLabel = 'Accommodation · ' + c.n + ' night' + (c.n > 1 ? 's' : '') +
      ((c.disc > 0 || c.memberDisc > 0) ? ' (discount applied)' : '') + ' (' + checkin + ' → ' + checkout + ')';
    const lines = [
      [accLabel, Math.round(c.acc * factor * 100)],
      ['Additional guests (' + c.extraG + ')', Math.round(c.extraSub * factor * 100)],
      ['Service fee', Math.round(c.svc * 100)],
      ['Taxes & fees (Cartersville, GA)', Math.round(c.tax * 100)]
    ].filter(l => l[1] > 0);

    const body = new URLSearchParams();
    body.append('mode', 'payment');
    body.append('success_url', origin + '/welcome.html?session_id={CHECKOUT_SESSION_ID}');
    body.append('cancel_url', origin + '/#book');
    body.append('phone_number_collection[enabled]', 'true');
    body.append('billing_address_collection', 'auto');
    lines.forEach(([name, amt], i) => {
      body.append(`line_items[${i}][price_data][currency]`, 'usd');
      body.append(`line_items[${i}][price_data][product_data][name]`, name);
      body.append(`line_items[${i}][price_data][unit_amount]`, String(amt));
      body.append(`line_items[${i}][quantity]`, '1');
    });
    body.append('metadata[checkin]', checkin);
    body.append('metadata[checkout]', checkout);
    body.append('metadata[guests]', String(guests));
    body.append('metadata[nights]', String(c.n));
    body.append('metadata[lease_agreed]', p.leaseAgreed ? 'yes' : 'no');
    body.append('metadata[lease_agreed_at]', String(p.leaseAgreedAt || ''));
    body.append('metadata[visitor_id]', String(p.visitorId || '').slice(0, 64));

    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    const data = await res.json();
    if (data.error) return json(400, { error: data.error.message });
    return json(200, { url: data.url });
  } catch (e){
    return json(500, { error: e.message });
  }
};

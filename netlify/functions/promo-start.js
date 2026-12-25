/**
 * Netlify function: /.netlify/functions/promo-start  (POST)
 * Starts a visitor's timed offer (length + percent come from pricing.json "timedOffer").
 * Returns a signed token; create-checkout re-verifies it, so the discount is only
 * granted for checkouts genuinely started inside the window.
 * If no secret is configured, no offer is issued (so the site never shows a timer it can't honor).
 */
const { issue, secret } = require('../../lib/promo.js');
function json(code, obj){ return { statusCode: code, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(obj) }; }
exports.handler = async (event) => {
  try{
    if (event.httpMethod !== 'POST') return json(405, { error: 'POST only' });
    if (!secret()) return json(200, { enabled: false });
    const origin = `https://${event.headers.host}`;
    const P = await (await fetch(origin + '/pricing.json', { cache: 'no-store' })).json();
    const o = P.timedOffer;
    if (!o || !o.percent) return json(200, { enabled: false });
    return json(200, { enabled: true, percent: o.percent, ...issue(o.minutes || 10) });
  }catch(e){ return json(500, { error: e.message }); }
};

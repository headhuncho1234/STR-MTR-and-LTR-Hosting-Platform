/**
 * Netlify serverless function: /.netlify/functions/verify-booking?session_id=cs_...
 * Confirms a Stripe Checkout session is PAID before returning the private
 * check-in details. Because this data lives here (server-side) and is only
 * returned for a paid session, the Wi-Fi password and door code are never
 * exposed on the public page.
 *
 * Uses the same STRIPE_SECRET_KEY env var already set in Netlify.
 *
 * ====================================================================
 * ✦ EDIT YOUR PRIVATE CHECK-IN DETAILS HERE (safe — only paid guests see them)
 * ==================================================================== */
const GUIDE = {
  address:   "11 Hillshire Dr, Cartersville, GA 30120",
  parking:   "Free driveway parking for up to 3 cars; street parking also available.",
  checkin:   "3:00 PM",
  checkout:  "1:00 PM",
  entrySteps: [
    "Use the covered patio entrance on the side of the home (follow the 'hello / goodbye' mat).",
    "Enter the code on the keypad lock, then turn the handle.",
    "The unit is the private 4-bedroom section — make yourself at home!"
  ],
  doorCode:  "",                      // now safe to fill in — only paid guests can load this
  wifiName:  "M&M Stays Guest",
  wifiPass:  "CHANGE-ME",
  rules: [
    "No smoking anywhere inside the home.",
    "No parties or events; quiet hours 10 PM – 8 AM.",
    "Pets only if pre-approved in writing.",
    "Max occupancy is the number on your reservation.",
    "Please treat the space like your own — it's a shared home."
  ],
  checkoutTasks: [
    "Start the dishwasher if you used dishes.",
    "Bag trash and place it in the outdoor bin.",
    "Turn off lights and set the thermostat to 74°.",
    "Leave keys/fobs where you found them and lock up."
  ],
  hostPhone: "(470) 857-0425",
  hostEmail: "missmailnews@gmail.com"
};
/* ==================================================================== */

function json(code, obj){
  return { statusCode: code, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(obj) };
}

exports.handler = async (event) => {
  try{
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) return json(400, { error: 'not_configured' });
    const id = (event.queryStringParameters || {}).session_id;
    if (!id || !/^cs_/.test(id)) return json(400, { error: 'missing_session' });

    const res = await fetch('https://api.stripe.com/v1/checkout/sessions/' + encodeURIComponent(id), {
      headers: { 'Authorization': 'Bearer ' + key }
    });
    const s = await res.json();
    if (s.error) return json(404, { error: 'not_found' });
    if (s.payment_status !== 'paid' && s.status !== 'complete') return json(403, { error: 'not_paid' });

    const md = s.metadata || {};
    return json(200, Object.assign({}, GUIDE, {
      guestName: (s.customer_details && s.customer_details.name) || '',
      checkinDate: md.checkin || '',
      checkoutDate: md.checkout || '',
      guests: md.guests || ''
    }));
  } catch (e){
    return json(500, { error: e.message });
  }
};

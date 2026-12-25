/**
 * /.netlify/functions/market — public, cached 5 min.
 * Live nightly rates + real-demand urgency messages, computed from the same merged calendar the booking
 * page uses (Airbnb + VRBO + direct + hand-entered bookings + owner blocks). See lib/dynamic.js.
 */
import dyn from "../../lib/dynamic.js";

export default async (req: Request) => {
  const origin = new URL(req.url).origin;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  try {
    const P = await (await fetch(origin + "/pricing.json")).json();
    let busy: { from: string; to: string }[] = [];
    const av = await fetch(origin + "/.netlify/functions/availability");
    if (!av.ok) throw new Error("availability unavailable"); // never publish urgency/rates from a calendar we couldn't read
    busy = await av.json();
    const m = dyn.buildMarket(P, busy, today, 365);
    return Response.json(m, { headers: { "cache-control": "public, max-age=300", "access-control-allow-origin": "*" } });
  } catch (e) {
    return Response.json({ error: "market unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
};

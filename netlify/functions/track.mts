import type { Config, Context } from "@netlify/functions";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { events, pageViews } from "../../db/schema.js";

// Receives beacons from /track.js on the public pages.
const BOTS = /bot|crawl|spider|slurp|preview|facebookexternalhit|lighthouse|headless|monitor/i;
const EVENTS = new Set(["book_open", "reserve_click", "checkout_start", "inquiry", "airbnb_click", "vrbo_click", "offer_start", "offer_checkout"]);
const clip = (v: unknown, n = 200) => String(v ?? "").slice(0, n);

function sourceFrom(ref: string, utm: string, host: string) {
  if (utm) return utm.toLowerCase();
  if (!ref) return "direct";
  try {
    const h = new URL(ref).hostname.replace(/^www\./, "");
    if (h === host.replace(/^www\./, "")) return "direct";
    if (/google\./.test(h)) return "google";
    if (/facebook|fb\.com|instagram/.test(h)) return h.includes("instagram") ? "instagram" : "facebook";
    if (/airbnb/.test(h)) return "airbnb";
    if (/vrbo|homeaway/.test(h)) return "vrbo";
    if (/bing|duckduckgo|yahoo/.test(h)) return h.split(".")[0];
    return h;
  } catch {
    return "direct";
  }
}

export default async (req: Request, context: Context) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const ua = req.headers.get("user-agent") || "";
  if (BOTS.test(ua) || /(?:^|;\s*)hs_owner=/.test(req.headers.get("cookie") || "")) return new Response(null, { status: 204 });

  let b: Record<string, unknown>;
  try {
    b = JSON.parse(await req.text());
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const vid = clip(b.vid, 64), sid = clip(b.sid, 64);
  if (!vid || !sid) return new Response("Bad request", { status: 400 });

  if (b.t === "pv") {
    const host = new URL(req.url).hostname;
    await db
      .insert(pageViews)
      .values({
        id: clip(b.id, 64),
        visitorId: vid,
        sessionId: sid,
        path: clip(b.path, 120) || "/",
        referrer: clip(b.ref, 300),
        source: sourceFrom(clip(b.ref, 300), clip(b.utm, 60), host),
        device: /mobi|android|iphone/i.test(ua) ? "mobile" : /ipad|tablet/i.test(ua) ? "tablet" : "desktop",
        country: context.geo?.country?.name || "",
      })
      .onConflictDoNothing();
  } else if (b.t === "dur") {
    const ms = Math.min(Math.max(0, Number(b.ms) || 0), 60 * 60 * 1000); // cap at 1 hour per view
    const sections: Record<string, number> = {};
    for (const [k, v] of Object.entries((b.sections as Record<string, number>) || {}).slice(0, 20)) {
      sections[clip(k, 40)] = Math.min(Math.max(0, Math.round(Number(v) || 0)), 60 * 60 * 1000);
    }
    await db
      .update(pageViews)
      .set({ durationMs: Math.round(ms), sections })
      .where(and(eq(pageViews.id, clip(b.id, 64)), eq(pageViews.visitorId, vid)));
  } else if (b.t === "ev" && EVENTS.has(String(b.name))) {
    await db.insert(events).values({ visitorId: vid, sessionId: sid, name: String(b.name), path: clip(b.path, 120) || "/" });
  }
  return new Response(null, { status: 204 });
};

export const config: Config = { path: "/api/track" };

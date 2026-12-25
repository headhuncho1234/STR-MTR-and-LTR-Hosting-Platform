import type { Config } from "@netlify/functions";
import { headline, listReviews, listSummary } from "../../lib/reviews.js";

/** Public: GET /api/reviews — the reviews the owner has recorded from Airbnb / VRBO / direct guests. */
export default async () => {
  try {
    const [reviews, summary] = await Promise.all([listReviews(), listSummary()]);
    return Response.json(
      { headline: headline(reviews, summary), summary, reviews: reviews.map(({ id, ...r }) => r) },
      { headers: { "cache-control": "public, max-age=300", "access-control-allow-origin": "*" } },
    );
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
};
export const config: Config = { path: "/api/reviews" };

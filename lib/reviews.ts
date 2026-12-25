import { sql } from "drizzle-orm";
import { db } from "../db/index.js";

/**
 * Guest reviews. Airbnb and VRBO offer no public/host API for reading reviews, so the owner records them
 * (dashboard → Reviews) and the public site renders ONLY what is stored here — nothing is generated or invented.
 * Tables are created on first use; the four reviews that were already on the site are seeded once.
 */
export type Review = {
  id: number; platform: string; author: string; place: string; stayed: string;
  reviewed_on: string | null; rating: number; body: string; verified: boolean;
};
export type Summary = { platform: string; rating: number; count: number };

const rowsOf = <T,>(r: unknown): T[] => (Array.isArray(r) ? r : ((r as { rows?: T[] }).rows ?? [])) as T[];

const SEED: Omit<Review, "id">[] = [
  { platform: "", author: "Maureen R.", place: "", stayed: "Stayed 5 nights · Jun 2026", reviewed_on: "2026-06-30", rating: 5, verified: true,
    body: "Monica was a great host. The property was as described — very secure and a great size. A lot of work went into the creation of the space. Monica's communication was top notch and she responded quickly to all questions. It was perfect for a LakePoint tournament stay!! Thank you!!" },
  { platform: "", author: "Latoya W.", place: "", stayed: "Stayed 2 nights · Jul 2026", reviewed_on: "2026-07-31", rating: 5, verified: true,
    body: "This property was everything and more!! The host was one in a million. The home was clean from top to bottom and very easy to find. The hospitality made you feel right at home! I'd recommend this home when traveling in Cartersville — she went overboard for my family's stay. If I could give 10 stars I would!!" },
  { platform: "", author: "J. Vernon", place: "Anderson, SC", stayed: "Jun 2026", reviewed_on: "2026-06-30", rating: 5, verified: true,
    body: "We were in town for a baseball tournament at LakePoint and it was excellent for two teenagers and their moms! Very comfortable and relaxing. Would absolutely stay again." },
  { platform: "", author: "Cindi", place: "Sammamish, WA", stayed: "Group trip", reviewed_on: null, rating: 5, verified: true,
    body: "Perfect if you're playing at LakePoint Sports!" },
];

let ready: Promise<unknown> | null = null;
export function ensureReviews() {
  ready ??= (async () => {
    await db.execute(sql`create table if not exists reviews (
      id serial primary key, platform text not null default '', author text not null, place text not null default '',
      stayed text not null default '', reviewed_on date, rating integer not null, body text not null,
      verified boolean not null default false, created_at timestamptz not null default now())`);
    await db.execute(sql`create unique index if not exists reviews_dedupe on reviews (platform, author, md5(body))`);
    await db.execute(sql`create table if not exists review_summary (
      platform text primary key, rating numeric(3,2) not null, count integer not null, updated_at timestamptz not null default now())`);
    const n = rowsOf<{ c: number }>(await db.execute(sql`select count(*)::int as c from reviews`))[0]?.c ?? 0;
    if (n === 0 && SEED.length) {
      for (const r of SEED)
        await db.execute(sql`insert into reviews (platform, author, place, stayed, reviewed_on, rating, body, verified)
          values (${r.platform}, ${r.author}, ${r.place}, ${r.stayed}, ${r.reviewed_on}, ${r.rating}, ${r.body}, ${r.verified}) on conflict do nothing`);
    }
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export async function listReviews(): Promise<Review[]> {
  await ensureReviews();
  return rowsOf<Review>(await db.execute(sql`select id, platform, author, place, stayed, reviewed_on::text as reviewed_on, rating, body, verified
    from reviews order by reviewed_on desc nulls last, id desc limit 200`));
}
export async function listSummary(): Promise<Summary[]> {
  await ensureReviews();
  return rowsOf<{ platform: string; rating: string; count: number }>(await db.execute(sql`select platform, rating::text as rating, count from review_summary order by platform`))
    .map((r) => ({ platform: r.platform, rating: Number(r.rating), count: r.count }));
}

/** Headline score: if the owner entered each platform's own rating+count, combine those (review-weighted);
 *  otherwise average the stored reviews. */
export function headline(reviews: Review[], summary: Summary[]) {
  const s = summary.filter((x) => x.count > 0);
  if (s.length) {
    const count = s.reduce((a, x) => a + x.count, 0);
    return { rating: Math.round((s.reduce((a, x) => a + x.rating * x.count, 0) / count) * 10) / 10, count, source: "platforms" };
  }
  if (!reviews.length) return { rating: 0, count: 0, source: "none" };
  return { rating: Math.round((reviews.reduce((a, x) => a + x.rating, 0) / reviews.length) * 10) / 10, count: reviews.length, source: "reviews" };
}

const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
export function reviewInput(b: Record<string, unknown>) {
  const rating = Math.round(Number(b.rating));
  const author = clip(b.author, 60), body = clip(b.body, 2000);
  if (!author || !body || !(rating >= 1 && rating <= 5)) return null;
  const platform = ["airbnb", "vrbo", "direct"].includes(String(b.platform)) ? String(b.platform) : "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(b.reviewed_on || "")) ? String(b.reviewed_on) : null;
  return { platform, author, place: clip(b.place, 80), stayed: clip(b.stayed, 80), reviewed_on: d, rating, body, verified: platform !== "" };
}

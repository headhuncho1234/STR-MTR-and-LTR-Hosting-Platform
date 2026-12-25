// Loyalty: every Nth completed stay earns one reward (percent off a later booking).
export type Stay = { id: number; source: string; checkin: string; checkout: string; nights: number; guests: number; grossCents: number; notes: string };

export function loyaltyFor(stays: Stay[], today: string, every = 3, percent = 25) {
  const completed = stays.filter((s) => s.checkout < today).length;
  const used = stays.filter((s) => /loyalty reward/i.test(s.notes || "")).length;
  const earned = Math.floor(completed / every);
  const available = Math.max(0, earned - used);
  const intoCycle = completed % every;
  return { every, percent, completed, earned, used, available: available > 0, toNext: available > 0 ? 0 : every - intoCycle, intoCycle };
}

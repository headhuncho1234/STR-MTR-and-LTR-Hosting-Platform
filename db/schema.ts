import { pgTable, serial, text, timestamp, integer, date, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";

// One row per page load. duration_ms is filled in when the visitor leaves the page.
export const pageViews = pgTable(
  "page_views",
  {
    id: text().primaryKey(), // random id generated in the browser
    visitorId: text("visitor_id").notNull(),
    sessionId: text("session_id").notNull(),
    path: text().notNull(),
    referrer: text().notNull().default(""),
    source: text().notNull().default("direct"),
    device: text().notNull().default("desktop"),
    country: text().notNull().default(""),
    durationMs: integer("duration_ms").notNull().default(0),
    sections: jsonb().$type<Record<string, number>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("page_views_created_idx").on(t.createdAt), index("page_views_visitor_idx").on(t.visitorId)],
);

// Funnel interactions: book_open, reserve_click, checkout_start, inquiry, airbnb_click, vrbo_click
export const events = pgTable(
  "events",
  {
    id: serial().primaryKey(),
    visitorId: text("visitor_id").notNull(),
    sessionId: text("session_id").notNull(),
    name: text().notNull(),
    path: text().notNull().default("/"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("events_created_idx").on(t.createdAt)],
);

// Stays from every channel. Money is stored in cents.
export const bookings = pgTable(
  "bookings",
  {
    id: serial().primaryKey(),
    source: text().notNull(), // direct | airbnb | vrbo | other
    externalId: text("external_id"), // Stripe session id or iCal UID
    guestName: text("guest_name").notNull().default(""),
    guestEmail: text("guest_email").notNull().default(""),
    checkin: date().notNull(),
    checkout: date().notNull(),
    nights: integer().notNull(),
    guests: integer().notNull().default(0),
    grossCents: integer("gross_cents").notNull().default(0), // everything the guest paid
    taxCents: integer("tax_cents").notNull().default(0), // taxes collected & remitted
    feeCents: integer("fee_cents").notNull().default(0), // platform / payment processing fees
    visitorId: text("visitor_id"),
    status: text().notNull().default("confirmed"), // confirmed | cancelled
    notes: text().notNull().default(""),
    bookedAt: timestamp("booked_at", { withTimezone: true }), // null = unknown (e.g. imported from a calendar feed)
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("bookings_external_idx").on(t.externalId), index("bookings_checkin_idx").on(t.checkin)],
);

export const expenses = pgTable("expenses", {
  id: serial().primaryKey(),
  spentOn: date("spent_on").notNull(),
  category: text().notNull(),
  description: text().notNull().default(""),
  amountCents: integer("amount_cents").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Single-row owner settings used for ROI math.
export const settings = pgTable("settings", {
  id: integer().primaryKey().default(1),
  data: jsonb().$type<OwnerSettings>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type OwnerSettings = {
  investment: number; // dollars: down payment + furnishing + setup
  monthlyFixed: number; // dollars: mortgage, utilities, insurance, internet...
  cleaningPerStay: number; // dollars paid to the cleaner per turnover
  stripeFeePct: number; // e.g. 2.9
  airbnbFeePct: number; // host-side fee, e.g. 3 or 15
  vrboFeePct: number; // e.g. 8
};

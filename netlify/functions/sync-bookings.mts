import type { Config } from "@netlify/functions";
import { syncBookings } from "../../lib/sync.js";

// Pulls new Stripe payments and Airbnb/VRBO reservations every hour, so the
// dashboard is current and lead times for platform bookings are accurate.
export default async () => {
  const result = await syncBookings();
  console.log("Booking sync", result);
};

export const config: Config = { schedule: "@hourly" };

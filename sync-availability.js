#!/usr/bin/env node
/**
 * sync-availability.js
 * -----------------------------------------------------------------------------
 * Fetches the Airbnb + VRBO iCal feeds, merges every booked date range, and
 * writes them to availability.json — which the website reads to grey out taken
 * nights in the booking calendar.
 *
 * WHY THIS RUNS SERVER-SIDE:
 *   Browsers can't fetch Airbnb/VRBO .ics feeds directly (they block cross-origin
 *   requests). So this script must run on a server or scheduler — not in the page.
 *
 * HOW TO RUN IT AUTOMATICALLY (pick one):
 *   • Netlify / Cloudflare scheduled function (recommended when the site is hosted)
 *   • A cron job / GitHub Action every few hours:   node sync-availability.js
 *   • Manually whenever you want to refresh:         node sync-availability.js
 *
 * No external packages required — plain Node.js (v18+).
 */

const https = require('https');
const fs = require('fs');
const path = require('path');

const FEEDS = [
  "https://www.airbnb.com/calendar/ical/1685765484119508371.ics?t=14111e2a945048d388240df7b88c9cb2&locale=en",
  "https://www.vrbo.com/icalendar/400eddb0bcb4407a88bce616829777db.ics?nonTentative"
];
const OUT = path.join(__dirname, 'availability.json');

function get(url){
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'availability-sync/1.0' } }, res => {
      if (res.statusCode >= 300 && res.headers.location) return resolve(get(res.headers.location));
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

// Parse VEVENT blocks -> [{from:'YYYY-MM-DD', to:'YYYY-MM-DD'}]  (to = checkout, exclusive)
function parseICS(text){
  const out = [];
  const events = text.split('BEGIN:VEVENT').slice(1);
  for (const ev of events){
    const s = /DTSTART[^:]*:(\d{8})/.exec(ev);
    const e = /DTEND[^:]*:(\d{8})/.exec(ev);
    if (!s || !e) continue;
    const f = d => `${d.slice(0,4)}-${d.slice(4,6)}-${d.slice(6,8)}`;
    out.push({ from: f(s[1]), to: f(e[1]) });
  }
  return out;
}

// Merge overlapping/adjacent ranges
function merge(ranges){
  ranges.sort((a,b) => a.from.localeCompare(b.from));
  const merged = [];
  for (const r of ranges){
    const last = merged[merged.length-1];
    if (last && r.from <= last.to) { if (r.to > last.to) last.to = r.to; }
    else merged.push({ ...r });
  }
  return merged;
}

(async () => {
  try {
    let all = [];
    for (const url of FEEDS){
      try { all = all.concat(parseICS(await get(url))); }
      catch (e) { console.error('Feed failed:', url, e.message); }
    }
    // keep only future-relevant ranges (ending today or later)
    const today = new Date().toISOString().slice(0,10);
    const merged = merge(all).filter(r => r.to >= today);
    fs.writeFileSync(OUT, JSON.stringify(merged, null, 2));
    console.log(`Wrote ${merged.length} booked ranges to availability.json`);
  } catch (err) {
    console.error('Sync failed:', err);
    process.exit(1);
  }
})();

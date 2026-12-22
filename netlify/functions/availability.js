/**
 * Netlify serverless function: /.netlify/functions/availability
 * Fetches the Airbnb + VRBO iCal feeds server-side (no browser CORS limits),
 * merges booked date ranges, and returns them as JSON for the booking calendar.
 * Runs on every request, cached 30 min — so availability stays current automatically.
 */
const FEEDS = [
  "https://www.airbnb.com/calendar/ical/1685765484119508371.ics?t=14111e2a945048d388240df7b88c9cb2&locale=en",
  "https://www.vrbo.com/icalendar/400eddb0bcb4407a88bce616829777db.ics?nonTentative"
];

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
function merge(ranges){
  ranges.sort((a,b)=>a.from.localeCompare(b.from));
  const m=[];
  for(const r of ranges){
    const last=m[m.length-1];
    if(last && r.from<=last.to){ if(r.to>last.to) last.to=r.to; }
    else m.push({...r});
  }
  return m;
}

exports.handler = async () => {
  try{
    let all=[];
    for(const url of FEEDS){
      try{
        const res=await fetch(url,{headers:{'User-Agent':'availability-sync/1.0'}});
        all=all.concat(parseICS(await res.text()));
      }catch(e){ /* skip a feed that fails */ }
    }
    const today=new Date().toISOString().slice(0,10);
    const merged=merge(all).filter(r=>r.to>=today);
    return {
      statusCode:200,
      headers:{'content-type':'application/json','cache-control':'public, max-age=1800','access-control-allow-origin':'*'},
      body:JSON.stringify(merged)
    };
  }catch(err){
    return { statusCode:200, headers:{'content-type':'application/json'}, body:'[]' };
  }
};

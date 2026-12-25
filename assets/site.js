const gid=id=>document.getElementById(id)||document.createElement('div');   // missing elements (other pages) become harmless dummies
/* =====================================================================
   ✦ CONFIG — EDIT THESE VALUES. Everything else updates automatically.
   ===================================================================== */
const CONFIG = {
  name:        "The Hillshire Retreat", // property name (also update <title> if you like)
  city:        "Cartersville, GA",      // shown in hero + footer
  nightlyRate: 450,                     // price per night, USD
  cleaningFee: 100,                     // one-time cleaning fee, USD (you collect this)
  serviceFeePct: 5,                     // card service fee (Stripe charges you 2.9% + $0.30)
  // ---- Cartersville, GA lodging taxes (you collect & remit these) ----
  hotelExciseTaxPct: 8,                 // City of Cartersville hotel/motel excise tax
  salesTaxPct:       7,                 // GA state sales 4% + Bartow County 3%
  stateNightFee:     5,                 // GA $5/night state hotel-motel fee
  minNights:   3,                       // minimum nights
  bathrooms:   2,                       // shown in stats bar
  sleeps:      12,                      // shown in stats bar
  email:       "missmailnews@gmail.com",// your booking email
  phone:       "(470) 857-0425",        // your phone (display)

  // Stripe: create a Payment Link in your Stripe Dashboard for the nightly rate,
  // enable "Let customers adjust quantity", then paste the link URL below.
  // Leave "" to hide the pay button and use email inquiries only for now.
  stripeLink:  "",

  // Paste your listing URLs on each platform. Leave "" and that button is hidden.
  platforms: {
    airbnb:  "https://www.airbnb.com/rooms/1685765484119508371",
    vrbo:    "https://www.vrbo.com/5285658",
    booking: ""    // e.g. https://www.booking.com/hotel/us/xxxxx.html
  },

  // AVAILABILITY SYNC (calendar feed URLs live only in the server functions, never in this public page)
  // The site reads booked dates from this file/URL (produced by sync-availability.js,
  // which merges the two iCal feeds below). Booked dates are greyed out in the calendar.
  availabilityUrl: "/.netlify/functions/availability",  // live sync once hosted; falls back to availability.json
};
/* ===================================================================== */

// ---- Gallery images grouped by category ----
const IMAGES = [
  {f:"img09.jpg",c:"living"},{f:"img08.jpg",c:"living"},
  {f:"img10.jpg",c:"living"},{f:"img11.jpg",c:"living"},
  {f:"img05.jpg",c:"kitchen"},{f:"img06.jpg",c:"kitchen"},{f:"img07.jpg",c:"kitchen"},
  {f:"img12.jpg",c:"kitchen"},{f:"img04.jpg",c:"kitchen"},
  {f:"img14.jpg",c:"bed"},{f:"img15.jpg",c:"bed"},{f:"img24.jpg",c:"bed"},
  {f:"img22.jpg",c:"bed"},{f:"img21.jpg",c:"bed"},{f:"img23.jpg",c:"bed"},
  {f:"img16.jpg",c:"bed"},{f:"img17.jpg",c:"bed"},
  {f:"img28.jpg",c:"bed"},{f:"img29.jpg",c:"bed"},{f:"img30.jpg",c:"living"},
  {f:"img18.jpg",c:"bath"},{f:"img03.jpg",c:"bath"},{f:"img13.jpg",c:"bath"},
  {f:"img02.jpg",c:"bath"},{f:"img20.jpg",c:"bath"},{f:"img19.jpg",c:"bath"},
  {f:"img27.jpg",c:"patio"},{f:"img26.jpg",c:"patio"},{f:"img25.jpg",c:"patio"}
];

// ---- Apply config to the page ----
gid('yr').textContent = new Date().getFullYear();
document.title = CONFIG.name + " · Private Luxury Stay";
gid('heroLoc').textContent = CONFIG.city;
gid('footLoc').textContent = CONFIG.city;
gid('statBath').textContent = CONFIG.bathrooms;
gid('statSleeps').textContent = CONFIG.sleeps;
gid('rateDisp').textContent = CONFIG.nightlyRate;
(gid('svcPct')||{}).textContent = CONFIG.serviceFeePct;
gid('minN').textContent = CONFIG.minNights;
const emailA = gid('footEmail');
emailA.textContent = CONFIG.email; emailA.href = "mailto:"+CONFIG.email;
const phoneA = gid('footPhone');
phoneA.textContent = CONFIG.phone; phoneA.href = "tel:"+CONFIG.phone.replace(/[^0-9+]/g,'');
// brand names
[...document.querySelectorAll('.brand,.foot-brand')].forEach(el=>{
  const parts = CONFIG.name.split(' ');
  const last = parts.pop();
  el.innerHTML = parts.join(' ')+' <span>'+last+'</span>';
});

// ---- Platform buttons ----
const PLATS=[
  {key:'airbnb', name:'Airbnb',      color:'#FF5A5F'},
  {key:'vrbo',   name:'VRBO',        color:'#3D67FF'},
  {key:'booking',name:'Booking.com', color:'#00398a'}
];
const platBox=gid('platBtns');
PLATS.forEach(pl=>{
  const url=CONFIG.platforms[pl.key];
  const a=document.createElement('a');
  if(url){
    a.href=url; a.target='_blank'; a.rel='noopener'; a.className='plat-btn';
    a.innerHTML=`<span class="plat-name"><span class="plat-dot" style="background:${pl.color}"></span>${pl.name}</span><span class="arw">View listing →</span>`;
  }else{
    a.className='plat-btn disabled';
    a.innerHTML=`<span class="plat-name"><span class="plat-dot" style="background:${pl.color}"></span>${pl.name}</span><span class="arw">Coming soon</span>`;
  }
  platBox.appendChild(a);
});

// ---- Nav ----
const nav=gid('nav');
addEventListener('scroll',()=>nav.classList.toggle('scrolled',scrollY>60));
gid('burger').onclick=()=>gid('navlinks').classList.toggle('show');
document.querySelectorAll('#navlinks a').forEach(a=>a.addEventListener('click',()=>gid('navlinks').classList.remove('show')));

// ---- Booking pop-up ----
gid('bookClose').onclick=closeBook;
gid('bookModal').addEventListener('click',e=>{ if(e.target.id==='bookModal') closeBook(); });

// ---- Members club signup ----
gid('memberCode').addEventListener('input',()=>calc());
(function(){
  const f=gid('memberForm');
  f.addEventListener('submit',e=>{
    e.preventDefault();
    const body=new URLSearchParams(new FormData(f)).toString();
    fetch('/',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body}).catch(()=>{});
    gid('memberCodeReveal').textContent=(PRICING.memberCode||'YOUR CODE');
    f.classList.add('hide');
    gid('memberSuccess').classList.add('show');
    const mc=gid('memberCode'); if(mc){ mc.value=PRICING.memberCode||''; calc(); }
  });
})();

// ---- Build gallery ----
const grid=gid('grid');
function renderGrid(filter){
  grid.innerHTML='';
  IMAGES.filter(i=>filter==='all'||i.c===filter).forEach((i)=>{
    const fig=document.createElement('figure');
    fig.innerHTML=`<img src="images/${i.f}" alt="Property photo" loading="lazy">`;
    fig.onclick=()=>openLB(i.f);
    grid.appendChild(fig);
  });
}
if(document.getElementById('grid')) renderGrid('all');
document.querySelectorAll('#filters button').forEach(b=>b.onclick=()=>{
  document.querySelectorAll('#filters button').forEach(x=>x.classList.remove('active'));
  b.classList.add('active'); renderGrid(b.dataset.f);
});

// ---- Lightbox ----
const lb=gid('lb'),lbImg=gid('lbImg'),lbCount=gid('lbCount');
let lbList=[],lbIdx=0;
function openLB(f){
  lbList=[...document.querySelectorAll('#grid img')].map(im=>im.getAttribute('src').split('/').pop());
  lbIdx=lbList.indexOf(f); showLB(); lb.classList.add('open');
}
function showLB(){lbImg.src='images/'+lbList[lbIdx];lbCount.textContent=(lbIdx+1)+' / '+lbList.length;}
gid('lbX').onclick=()=>lb.classList.remove('open');
gid('lbNext').onclick=e=>{e.stopPropagation();lbIdx=(lbIdx+1)%lbList.length;showLB();};
gid('lbPrev').onclick=e=>{e.stopPropagation();lbIdx=(lbIdx-1+lbList.length)%lbList.length;showLB();};
lb.onclick=e=>{if(e.target===lb)lb.classList.remove('open');};
addEventListener('keydown',e=>{if(!lb.classList.contains('open'))return;
  if(e.key==='Escape')lb.classList.remove('open');
  if(e.key==='ArrowRight')gid('lbNext').click();
  if(e.key==='ArrowLeft')gid('lbPrev').click();});

// ---- Availability (booked nights merged from Airbnb + VRBO iCal feeds) ----
let busyRanges=[];         // [{from:Date, to:Date}]  (to = checkout, exclusive)
let disableForPicker=[];   // ranges handed to flatpickr (inclusive booked nights)
const ymd=d=>d.toISOString().split('T')[0];
function applyBusy(list){
  (list||[]).forEach(b=>{
    const from=new Date(b.from+'T00:00:00'), to=new Date(b.to+'T00:00:00');
    busyRanges.push({from,to});
    const lastNight=new Date(to); lastNight.setDate(lastNight.getDate()-1);
    disableForPicker.push({from:b.from, to:ymd(lastNight)});
  });
}
function loadAvailability(){
  const urls=[CONFIG.availabilityUrl,'availability.json'].filter(Boolean);
  (function tryNext(i){
    if(i>=urls.length){applyBusy(PRICING.blockedRanges);initPickers();return;}
    fetch(urls[i],{cache:'no-store'})
      .then(r=>{if(!r.ok)throw 0;return r.json();})
      .then(list=>{applyBusy(list);applyBusy(PRICING.blockedRanges);initPickers();})
      .catch(()=>tryNext(i+1));
  })(0);
}
function isBusyNight(d){return busyRanges.some(b=>d>=b.from&&d<b.to);}
function rangeHasBusy(ciD,coD){
  for(let d=new Date(ciD); d<coD; d.setDate(d.getDate()+1)){ if(isBusyNight(new Date(d))) return true; }
  return false;
}

// ---- Dynamic pricing (weekday / weekend / seasonal rules from pricing.json) ----
let PRICING={
  base:CONFIG.nightlyRate, weekend:CONFIG.nightlyRate, weekendDays:[5,6],
  minNights:CONFIG.minNights, guestsIncluded:1, extraGuestFee:0, discounts:[],
  cleaningFee:CONFIG.cleaningFee, serviceFeePct:CONFIG.serviceFeePct,
  hotelExciseTaxPct:CONFIG.hotelExciseTaxPct, salesTaxPct:CONFIG.salesTaxPct, stateNightFee:CONFIG.stateNightFee, rules:[]
};
// ---- Holiday promo helpers ----
const todayET=()=>new Date().toLocaleDateString('en-CA',{timeZone:'America/New_York'});
function svcWaived(){return !!(PRICING.serviceFeeWaivedThrough&&todayET()<=PRICING.serviceFeeWaivedThrough);}
function loadPricing(){
  return fetch('pricing.json',{cache:'no-store'})
    .then(r=>r.ok?r.json():null)
    .then(j=>{ if(j) PRICING=Object.assign(PRICING,j);
      gid('rateDisp').textContent=PRICING.base;
      gid('minN').textContent=PRICING.minNights;
      applyPromo();
      initTimedOffer();
    })
    .catch(()=>{});
}
let MARKET=null;   // live rates + gaps + urgency from /.netlify/functions/market (same engine the server charges with)
function minNightsFor(ci,co){
  const g=MARKET&&(MARKET.gaps||[]).find(x=>x.from===ci&&x.to===co);
  return g?g.nights:(PRICING.minNights||1);
}
function priceForNight(ds){
  if(MARKET&&MARKET.rates&&MARKET.rates[ds]) return MARKET.rates[ds].rate;
  for(const r of (PRICING.rules||[])){ if(ds>=r.from && ds<r.to) return r.nightly; }
  const day=new Date(ds+'T00:00:00').getDay();
  if((PRICING.weekendDays||[]).includes(day)) return PRICING.weekend;
  return PRICING.base;
}

// ---- Booking calculator ----
const ci=gid('ci'),co=gid('co'),guests=gid('guests');
const money=n=>'$'+n.toLocaleString('en-US',{minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2});
let fpCi,fpCo;
function initPickers(){
  const base={dateFormat:'Y-m-d',altInput:true,altFormat:'M j, Y',minDate:'today',disable:disableForPicker};
  fpCi=flatpickr(ci,Object.assign({},base,{onChange:s=>{
    if(s[0]){const min=new Date(s[0]);min.setDate(min.getDate()+1);fpCo.set('minDate',min);
      if(fpCo.selectedDates[0]&&fpCo.selectedDates[0]<=s[0])fpCo.clear();}
    calc();
  }}));
  fpCo=flatpickr(co,Object.assign({},base,{onChange:calc}));
  applyPendingSel();
  calc();
}
function nights(){
  if(!ci.value||!co.value)return 0;
  const d=(new Date(co.value)-new Date(ci.value))/86400000;
  return d>0?Math.round(d):0;
}
function calc(){
  const n=nights();
  let acc=0;
  if(n>0&&ci.value&&co.value){
    for(let d=new Date(ci.value+'T00:00:00'); d<new Date(co.value+'T00:00:00'); d.setDate(d.getDate()+1)){
      acc+=priceForNight(d.toISOString().slice(0,10));
    }
  }
  const g=parseInt(guests.value||'1',10);
  const extraG=Math.max(0,g-(PRICING.guestsIncluded||1));
  const extraSub=n>0?extraG*(PRICING.extraGuestFee||0)*n:0;
  const sub=acc+extraSub;
  let discPct=0, discLabel='Discount';
  (PRICING.discounts||[]).forEach(d=>{ if(n>=d.minNights && d.percent>discPct){discPct=d.percent; discLabel=d.label||discLabel;} });
  const disc=n>0?Math.round(sub*discPct)/100:0;
  const memberOk=n>0 && (PRICING.memberCode||'')!=='' && (gid('memberCode').value||'').trim().toUpperCase()===(PRICING.memberCode||'').toUpperCase();
  const clubPct=memberOk?(PRICING.memberDiscountPercent||0):0;
  const loyaltyPct=(n>0&&memberState&&memberState.loggedIn&&memberState.reward&&memberState.reward.available)?memberState.reward.percent:0;
  const effPct=Math.max(clubPct,loyaltyPct);          // a loyalty reward replaces the club-code discount (no stacking)
  const memberDisc=Math.round(sub*effPct)/100;
  const dsub0=sub-disc-memberDisc;
  const promoPct=(n>0&&timedOfferActive())?((PRICING.timedOffer||{}).percent||0):0;
  const promoDisc=Math.round(dsub0*promoPct)/100;
  const dsub=dsub0-promoDisc;
  const clean=n>0?PRICING.cleaningFee:0;
  const svc=n>0&&!svcWaived()?Math.round((dsub+clean)*PRICING.serviceFeePct)/100:0;
  const pct=(PRICING.hotelExciseTaxPct+PRICING.salesTaxPct)/100;
  const tax=n>0?Math.round(((dsub+clean)*pct + PRICING.stateNightFee*n)*100)/100:0;
  const total=dsub+clean+svc+tax;
  const avg=n>0?Math.round(acc/n):PRICING.base;
  gid('calcNights').textContent = n>0
    ? ('Accommodation · '+n+' night'+(n===1?'':'s')+' (avg '+money(avg)+')')
    : (money(PRICING.base)+' × 0 nights');
  gid('calcSub').textContent=money(acc);
  gid('calcGuests').textContent=money(extraSub);
  gid('guestLbl').textContent=extraG>0
    ? ('Additional guests ('+extraG+' × '+money(PRICING.extraGuestFee)+' × '+n+' nt)')
    : 'Additional guests';
  gid('guestRow').style.display=extraSub>0?'':'none';
  gid('calcDisc').textContent='-'+money(disc);
  gid('discLbl').textContent=discLabel;
  gid('discRow').style.display=disc>0?'':'none';
  gid('calcMember').textContent='-'+money(memberDisc);
  gid('memberRow').style.display=memberDisc>0?'':'none';
  gid('memberRow').firstElementChild.textContent=loyaltyPct>clubPct?('Loyalty reward ('+loyaltyPct+'% off)'):('Member discount ('+effPct+'%)');
  gid('calcPromo').textContent='-'+money(promoDisc);
  gid('promoLbl').textContent='Limited-time offer ('+promoPct+'% off)';
  gid('promoRow').style.display=promoDisc>0?'':'none';
  gid('calcClean').textContent=money(clean);
  gid('cleanRow').style.display=clean>0?'':'none';
  gid('calcSvc').textContent=money(svc);
  gid('calcTax').textContent=money(tax);
  gid('calcTotal').textContent=money(total);
  const note=gid('note');
  let msg="All-in price — taxes included, cleaning included, and no hidden platform service fees. Dates confirm once payment clears.",col='';
  if(ci.value&&co.value){
    if(rangeHasBusy(new Date(ci.value+'T00:00:00'),new Date(co.value+'T00:00:00'))){
      msg='⚠ Those dates include nights already booked. Please choose open dates.';col='#c9a96a';
    }else if(n>0&&n<minNightsFor(ci.value,co.value)){
      msg='⚠ Minimum stay is '+minNightsFor(ci.value,co.value)+' nights. Please adjust your dates.';col='#c9a96a';
    }
  }
  note.innerHTML=msg;note.style.color=col;
  return {n,total};
}
guests.addEventListener('change',calc);
function loadMarket(){
  return fetch('/.netlify/functions/market',{cache:'no-store'})
    .then(r=>r.ok?r.json():null)
    .then(m=>{ if(!m||!m.rates) return; MARKET=m; tick.urgent=m.urgency||[]; syncTicker(); try{calc();}catch(e){} try{renderNextDates();}catch(e){} })
    .catch(()=>{});   // no live data -> no urgency messages, static prices; never show claims we can't back up
}
loadPricing().then(loadAvailability).then(loadMarket);

// ---- Reserve / Text / Email ----
function validDates(){
  const n=nights();
  if(!ci.value||!co.value){alert('Please select your check-in and check-out dates.');return 0;}
  if(rangeHasBusy(new Date(ci.value+'T00:00:00'),new Date(co.value+'T00:00:00'))){
    alert('Those dates include nights that are already booked. Please choose open dates.');return 0;}
  if(n<minNightsFor(ci.value,co.value)){alert('Minimum stay is '+minNightsFor(ci.value,co.value)+' nights.');return 0;}
  return n;
}
function bookingLines(n,total){
  n=n||nights(); total=total||calc().total;
  return 'Check-in: '+(ci.value||'—')+'\nCheck-out: '+(co.value||'—')+
         '\nGuests: '+guests.value+'\nNights: '+n+'\nEstimated total: '+money(total);
}
const rmodal=gid('rmodal');
// Reserve → validate dates, then open the agreement modal (no public lease page)
gid('reserveBtn').onclick=()=>{ const n=validDates(); if(!n)return; rmodal.classList.add('open'); };
gid('rClose').onclick=()=>rmodal.classList.remove('open');
rmodal.addEventListener('click',e=>{ if(e.target===rmodal) rmodal.classList.remove('open'); });
gid('agreeLease').addEventListener('change',e=>{
  gid('rConfirm').classList.toggle('disabled', !e.target.checked);
});
gid('rConfirm').onclick=async()=>{
  if(timedOfferActive()) try{window.hsTrack&&window.hsTrack.event&&window.hsTrack.event('offer_checkout');}catch(e){}
  if(!gid('agreeLease').checked) return;
  const n=validDates(); if(!n){ rmodal.classList.remove('open'); return; }
  const btn=gid('rConfirm'), orig=btn.textContent;
  btn.textContent='Preparing secure checkout…'; btn.classList.add('disabled');
  try{
    const res=await fetch('/.netlify/functions/create-checkout',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({promoToken:(timedOfferActive()&&promoState?promoState.token:''),checkin:ci.value,checkout:co.value,guests:guests.value,memberCode:(gid('memberCode').value||'').trim(),leaseAgreed:true,leaseAgreedAt:new Date().toISOString(),visitorId:(window.hsTrack&&hsTrack.vid)||''})
    });
    const data=await res.json();
    if(data.url){ window.location.href=data.url; return; }
    throw new Error(data.error||'Checkout unavailable');
  }catch(e){
    btn.textContent=orig; btn.classList.remove('disabled'); rmodal.classList.remove('open');
    // Payment hiccup / not set up → never lose the booking: fall back to text
    sendText(n,calc().total);
  }
};
function sendText(n,total){
  const body='Hi! I\'d like to book '+CONFIG.name+'.\n'+bookingLines(n,total)+'\n\nName:';
  const num=CONFIG.phone.replace(/[^0-9+]/g,'');
  window.location.href='sms:'+num+'?&body='+encodeURIComponent(body);
}
function sendInquiry(n,total){
  const subject=encodeURIComponent('Booking request · '+CONFIG.name);
  const body=encodeURIComponent('Hi, I\'d like to book the following stay:\n\n'+bookingLines(n,total)+
    '\n\nName:\nPhone:\nAnything I should know:');
  window.location.href='mailto:'+CONFIG.email+'?subject='+subject+'&body='+body;
}
gid('textBtn').onclick=()=>{const n=validDates();if(!n)return;sendText(n,calc().total);};
gid('inquireLink').onclick=e=>{e.preventDefault();sendInquiry();};


/* =====================================================================
   Shared UI: top bar (live date/time + banners), nav state, timed offer,
   booking pop-up helpers. Runs on every page.
   ===================================================================== */
var promoState=null, pendingSel=null, memberState=null;
const TZ='America/New_York';
const _fD=new Intl.DateTimeFormat('en-US',{timeZone:TZ,weekday:'short',month:'short',day:'numeric',year:'numeric'});
const _fT=new Intl.DateTimeFormat('en-US',{timeZone:TZ,hour:'numeric',minute:'2-digit',second:'2-digit'});
const _fZ=new Intl.DateTimeFormat('en-US',{timeZone:TZ,timeZoneName:'short'});
function tickClock(){
  const d=new Date();
  gid('tbDate').textContent=_fD.format(d);
  gid('tbTime').textContent=_fT.format(d);
  const z=_fZ.formatToParts(d).find(p=>p.type==='timeZoneName');
  gid('tbTz').textContent=z?z.value:'ET';
}
setInterval(tickClock,1000); tickClock();

// ---- running offer banner: state-driven, seamless loop, repeats its text so it never shows an empty bar ----
const _esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const tick={holiday:'',timer:false,urgent:[],key:''};
function _dismissed(){ try{return !!sessionStorage.getItem('promoX');}catch(e){return false;} }
const _fd=s=>new Date(s+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric'});
const _fr=(a,b)=>{const x=new Date(a+'T12:00:00'),y=new Date(b+'T12:00:00');return x.getMonth()===y.getMonth()?_fd(a)+'\u2013'+y.getDate():_fd(a)+' \u2013 '+_fd(b);};
function urgentItem(u){
  let t='';
  if(u.kind==='filling') t=u.month+' is '+u.share+'% booked \u2014 '+u.left+' night'+(u.left===1?'':'s')+' left \u00b7 <b>'+_fr(u.ci,u.co)+' from $'+u.rate+'/night</b>';
  else if(u.kind==='last-minute') t='Open soon: <b>'+_fr(u.ci,u.co)+' from $'+u.rate+'/night</b> \u2014 '+u.savePct+'% below our regular rate';
  else if(u.kind==='gap') t='Short stay open: <b>'+_fr(u.ci,u.co)+' ('+u.nights+' nights) from $'+u.rate+'/night</b>';
  else return '';
  return '<button type="button" class="tb-item hot tb-go" data-reserve data-checkin="'+_esc(u.ci)+'" data-checkout="'+_esc(u.co)+'">'+t+' <span class="tb-cta">Book \u2192</span></button>';
}
function syncTicker(){
  const t=gid('tbTicker'), track=t.querySelector('.tb-track');
  const pct=(PRICING.timedOffer||{}).percent||5;
  const key=[tick.holiday,tick.timer,pct,_dismissed(),JSON.stringify(tick.urgent)].join('|');
  const any=!!(tick.holiday||tick.timer||tick.urgent.length)&&!_dismissed();
  t.classList.toggle('on',any);
  if(key!==tick.key){
    tick.key=key;
    const unit='<span class="tb-unit">'
      +(tick.holiday?'<span class="tb-item hot">'+_esc(tick.holiday)+'</span>':'')
      +tick.urgent.map(urgentItem).join('')
      +(tick.timer?'<span class="tb-item hot">Book within <b class="tcount">10:00</b> and get an <b>additional '+pct+'% off</b> your stay</span>':'')
      +'</span>';
    const half=unit+(unit.replace('class="tb-unit"','class="tb-unit rep"')).repeat(3);
    track.innerHTML='<div class="tb-half">'+half+'</div><div class="tb-half" aria-hidden="true">'+half+'</div>';
    requestAnimationFrame(()=>{ const w=track.firstElementChild.offsetWidth; if(w) track.style.animationDuration=Math.max(24,Math.round(w/55))+'s'; sizeTop(); });
  }
  sizeTop();
}
function updateCount(){
  if(!tick.timer||!promoState) return;
  const s=Math.max(0,Math.ceil((promoState.expiresAt-_nowS())/1000));
  const txt=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
  document.querySelectorAll('#tbTicker .tcount').forEach(e=>{ if(e.textContent!==txt) e.textContent=txt; });
}
function sizeTop(){ document.documentElement.style.setProperty('--topH',gid('topbar').offsetHeight+'px'); }
if(window.ResizeObserver) new ResizeObserver(sizeTop).observe(gid('topbar')); 
addEventListener('resize',sizeTop); addEventListener('load',sizeTop); sizeTop();

// holiday banner (text + end date come from pricing.json)
function applyPromo(){
  const pb=PRICING.promoBanner;
  tick.holiday=(pb&&pb.text&&todayET()<=pb.through)?pb.text:'';
  const lbl=gid('calcSvc').previousElementSibling;
  lbl.innerHTML=svcWaived()?'Processing fee <em>(waived \u2014 holiday offer)</em>':'Service fee (<span id="svcPct">'+PRICING.serviceFeePct+'</span>%)';
  syncTicker(); renderChips();
}
gid('promoX').addEventListener('click',()=>{try{sessionStorage.setItem('promoX','1');}catch(e){} syncTicker();});

// ---- 10-minute timed offer: server-issued, per-device, never resets on reload ----
const PROMO_KEY='hs_promo';
function _loadPromo(){try{return JSON.parse(localStorage.getItem(PROMO_KEY)||'null');}catch(e){return null;}}
async function initTimedOffer(){
  const o=PRICING.timedOffer; if(!o||!o.percent) return;
  let st=_loadPromo();
  if(!st){
    try{
      const r=await fetch('/.netlify/functions/promo-start',{method:'POST'});
      const j=await r.json();
      if(j&&j.token){ st={token:j.token,expiresAt:j.expiresAt,offset:j.now-Date.now()}; try{localStorage.setItem(PROMO_KEY,JSON.stringify(st));}catch(e){} }
      if(st) try{window.hsTrack&&window.hsTrack.event&&window.hsTrack.event('offer_start');}catch(e){}
    }catch(e){}
  }
  promoState=st; tickPromo(); 
}
const _nowS=()=>Date.now()+(promoState?promoState.offset:0);
function timedOfferActive(){ return !!(promoState&&_nowS()<promoState.expiresAt); }
let _wasActive=false;
function tickPromo(){
  const active=timedOfferActive();
  if(active!==tick.timer){ tick.timer=active; syncTicker(); }
  updateCount();
  if(active!==_wasActive){ _wasActive=active; calc(); renderChips(); }
  if(active&&gid('bookModal').classList.contains('open')) renderChips();
}
setInterval(tickPromo,1000);

// ---- booking pop-up ----
function renderChips(){
  const box=gid('bChips'); const chips=[];
  if(svcWaived()) chips.push('<span class="chip">No processing fees through '+new Date(PRICING.serviceFeeWaivedThrough+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric'})+'</span>');
  if(timedOfferActive()){ const s=Math.max(0,Math.ceil((promoState.expiresAt-_nowS())/1000));
    chips.push('<span class="chip">Extra '+((PRICING.timedOffer||{}).percent||5)+'% off \u00b7 <b>'+Math.floor(s/60)+':'+String(s%60).padStart(2,'0')+'</b> left</span>'); }
  if(memberState&&memberState.loggedIn&&memberState.reward&&memberState.reward.available) chips.push('<span class="chip">Your loyalty reward: '+memberState.reward.percent+'% off this stay</span>');
  else if(!memberState||!memberState.loggedIn) chips.push('<a class="chip" href="login.html">Sign in for member rewards</a>');
  if(PRICING.memberCode) chips.push('<span class="chip">Club members: '+(PRICING.memberDiscountPercent||10)+'% off</span>');
  box.innerHTML=chips.join('');
}
const _ymdL=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
function renderNextDates(){
  const box=gid('bNext'), min=PRICING.minNights||3, out=[];
  const start=new Date(); start.setHours(0,0,0,0); start.setDate(start.getDate()+1);
  for(let i=0;i<200&&out.length<3;i++){
    const a=new Date(start); a.setDate(a.getDate()+i);
    const b=new Date(a); b.setDate(b.getDate()+min);
    if(rangeHasBusy(a,b)) continue;
    let acc=0; for(let d=new Date(a); d<b; d.setDate(d.getDate()+1)) acc+=priceForNight(_ymdL(d));
    out.push({ci:_ymdL(a),co:_ymdL(b),a,b,acc}); i+=min+3;
  }
  if(!out.length){ box.innerHTML=''; return; }
  const f=d=>d.toLocaleDateString('en-US',{month:'short',day:'numeric'});
  box.innerHTML='<div class="lbl">Next open dates</div>'+out.map(o=>'<button type="button" data-ci="'+o.ci+'" data-co="'+o.co+'">'+f(o.a)+' \u2192 '+f(o.b)+'<span>from '+money(o.acc)+'</span></button>').join('');
  box.querySelectorAll('button').forEach(btn=>btn.addEventListener('click',()=>{ pendingSel={checkin:btn.dataset.ci,checkout:btn.dataset.co}; applyPendingSel(); calc(); }));
}
function applyPendingSel(){
  if(!pendingSel||typeof fpCi==='undefined'||!fpCi||!fpCo) return;
  fpCi.setDate(pendingSel.checkin,true); fpCo.setDate(pendingSel.checkout,true);
  if(pendingSel.guests) gid('guests').value=pendingSel.guests;
  pendingSel=null;
}
function openBook(opts){
  opts=opts||{};
  if(opts.checkin&&opts.checkout){ pendingSel={checkin:opts.checkin,checkout:opts.checkout,guests:opts.guests}; applyPendingSel(); }
  gid('bookModal').classList.add('open'); document.body.classList.add('modal-open');
  renderChips(); renderNextDates(); if(typeof calc==='function') try{calc();}catch(e){}
}
function closeBook(){ gid('bookModal').classList.remove('open'); document.body.classList.remove('modal-open'); }
gid('bookClose').addEventListener('click',closeBook);
gid('bookModal').addEventListener('click',e=>{ if(e.target.id==='bookModal') closeBook(); });
addEventListener('keydown',e=>{ if(e.key==='Escape') closeBook(); });
// every Reserve / Check availability / Reserve Now button, on every page
document.addEventListener('click',e=>{
  const t=e.target.closest&&e.target.closest('[data-reserve]'); if(!t) return;
  e.preventDefault(); openBook({checkin:t.dataset.checkin,checkout:t.dataset.checkout,guests:t.dataset.guests});
});
// arriving with ?reserve=1 (or #reserve) opens the pop-up straight away
(function(){ const q=new URLSearchParams(location.search);
  if(q.get('reserve')==='1'||location.hash==='#reserve') openBook({checkin:q.get('checkin'),checkout:q.get('checkout'),guests:q.get('guests')}); })();
// highlight the current page in the nav
(function(){ const cur=(location.pathname.replace(/\/$/,'').split('/').pop()||'index').replace('.html','');
  document.querySelectorAll('#navlinks a:not(.btn)').forEach(a=>{ const h=(a.getAttribute('href')||'').split('?')[0].split('#')[0].replace('.html',''); if(h===cur) a.classList.add('active'); }); })();

// ---- member session: nav link + loyalty reward (the server re-checks both at checkout) ----
async function loadMember(){
  try{
    const r=await fetch('/api/member/me',{credentials:'same-origin',cache:'no-store'});
    memberState=r.ok?await r.json():null;
  }catch(e){ memberState=null; }
  const a=document.getElementById('navAccount');
  if(a){
    if(memberState&&memberState.loggedIn){ a.textContent='My Account'; a.setAttribute('href','account.html'); }
    else { a.textContent='Sign in'; a.setAttribute('href','login.html'); }
    a.classList.toggle('active',/\/(login|account)(\.html)?\/?$/.test(location.pathname));
  }
  try{ calc(); renderChips(); }catch(e){}
}
loadMember();

// ---- search bar (hero + Book page): validates dates, then opens the pop-up pre-filled ----
(function(){
  const bars=document.querySelectorAll('.sbar'); if(!bars.length) return;
  const iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  const today=new Date(); today.setHours(0,0,0,0);
  bars.forEach(bar=>{
    const ci=bar.querySelector('[data-f=ci]'), co=bar.querySelector('[data-f=co]'), g=bar.querySelector('[data-f=g]'), go=bar.querySelector('[data-f=go]'), msg=bar.querySelector('.sbar-msg');
    ci.min=iso(today); co.min=iso(today);
    ci.addEventListener('change',()=>{
      if(!ci.value) return;
      const d=new Date(ci.value+'T00:00:00'); d.setDate(d.getDate()+1); co.min=iso(d);
      if(!co.value||co.value<=ci.value){ const e=new Date(ci.value+'T00:00:00'); e.setDate(e.getDate()+(PRICING.minNights||3)); co.value=iso(e); }
      msg.textContent='';
    });
    go.addEventListener('click',()=>{
      msg.textContent='';
      if(ci.value||co.value){
        if(!ci.value||!co.value){ msg.textContent='Please choose both a check-in and a check-out date.'; return; }
        if(co.value<=ci.value){ msg.textContent='Check-out must be after check-in.'; return; }
        const a=new Date(ci.value+'T00:00:00'), b=new Date(co.value+'T00:00:00'), n=Math.round((b-a)/86400000);
        if(n<minNightsFor(ci.value,co.value)){ msg.textContent='Minimum stay for those dates is '+minNightsFor(ci.value,co.value)+' nights.'; return; }
        if(rangeHasBusy(a,b)){ msg.textContent='Those dates are already booked \u2014 the pop-up shows the next open dates.'; openBook(); return; }
      }
      openBook({checkin:ci.value||undefined,checkout:co.value||undefined,guests:g.value});
    });
  });
})();

// hide the floating Reserve button while a search bar is on screen (they'd overlap)
(function(){
  const sb=document.querySelector('.sbar'), st=document.getElementById('stickyBook');
  if(!sb||!st||!('IntersectionObserver' in window)) return;
  new IntersectionObserver(es=>st.classList.toggle('away',es[0].isIntersecting),{threshold:.2}).observe(sb);
})();

/* Privacy-friendly visit tracking for the owner dashboard (/owner).
   Records page views, time on page, time spent in each section of the page,
   and booking-funnel clicks. No cookies; a random id is kept in localStorage. */
(function(){
  try{
    if (localStorage.getItem('hs_owner') === '1') return;   // the owner's own visits aren't counted
    if (navigator.webdriver) return;
  }catch(e){ return; }

  var rid = function(){ return (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)); };
  var vid = localStorage.getItem('hs_vid'); if (!vid){ vid = rid(); localStorage.setItem('hs_vid', vid); }
  var sid = sessionStorage.getItem('hs_sid'); if (!sid){ sid = rid(); sessionStorage.setItem('hs_sid', sid); }
  var pvId = rid();
  var path = location.pathname.replace(/\.html$/, '').replace(/\/index$/, '/') || '/';
  var utm = new URLSearchParams(location.search).get('utm_source') || '';
  window.hsTrack = { vid: vid };

  function send(body){
    body.vid = vid; body.sid = sid;
    var data = JSON.stringify(body);
    if (navigator.sendBeacon && navigator.sendBeacon('/api/track', data)) return;
    fetch('/api/track', { method:'POST', body:data, keepalive:true }).catch(function(){});
  }
  send({ t:'pv', id:pvId, path:path, ref:document.referrer, utm:utm });

  // ---- visible time on page + per section ----
  var visibleMs = 0, last = Date.now(), sections = {}, current = null;
  var labels = { top:'Hero', about:'About', amenities:'Amenities', gallery:'Gallery', videos:'Videos',
                 reviews:'Reviews', stay:'Ways to stay', members:'Members' };
  var els = Array.prototype.slice.call(document.querySelectorAll('header[id], section, footer'));
  function nameOf(el){
    if (el.tagName === 'FOOTER') return 'Footer';
    if (el.id) return labels[el.id] || el.id;
    var cn = String(el.className || '').split(' ')[0];
    var byClass = { inside:"What's inside", 'page-head':'Page header', explore:'Explore links', 'book-cta':'Book button' };
    return byClass[cn] || cn || 'Section';
  }
  function activeSection(){
    if (document.querySelector('.bmodal.open, .rmodal.open')) return 'Booking window';
    var mid = window.innerHeight / 2;
    for (var i = 0; i < els.length; i++){
      var r = els[i].getBoundingClientRect();
      if (r.top <= mid && r.bottom >= mid) return nameOf(els[i]);
    }
    return null;
  }
  function tick(){
    var now = Date.now();
    if (document.visibilityState === 'visible'){
      var dt = Math.min(now - last, 5000);       // ignore long gaps (sleep / frozen tab)
      visibleMs += dt;
      if (current) sections[current] = (sections[current] || 0) + dt;
    }
    last = now;
    current = activeSection();
  }
  current = activeSection();
  setInterval(tick, 1000);
  function flush(){ tick(); send({ t:'dur', id:pvId, ms:visibleMs, sections: els.length > 1 ? sections : {} }); }
  document.addEventListener('visibilitychange', function(){ if (document.visibilityState === 'hidden') flush(); else last = Date.now(); });
  window.addEventListener('pagehide', flush);

  // ---- booking funnel ----
  var once = {};
  function ev(name){ if (once[name]) return; once[name] = 1; send({ t:'ev', name:name, path:path }); }
  window.hsTrack.event = ev;   // lets site.js record the timed-offer events
  document.addEventListener('click', function(e){
    var el = e.target.closest ? e.target.closest('a,button') : null;
    if (!el) return;
    var oc = el.getAttribute('onclick') || '';
    if (el.id === 'stickyBook' || el.hasAttribute('data-reserve') || oc.indexOf('openBook') > -1) ev('book_open');
    else if (el.id === 'reserveBtn') ev('reserve_click');
    else if (el.id === 'rConfirm' && !el.classList.contains('disabled')) ev('checkout_start');
    else if (el.id === 'textBtn' || el.id === 'inquireLink') ev('inquiry');
    else if (/airbnb\.com/.test(el.href || '')) ev('airbnb_click');
    else if (/vrbo\.com/.test(el.href || '')) ev('vrbo_click');
  }, true);
})();

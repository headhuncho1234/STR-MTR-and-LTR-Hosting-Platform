/* Renders the guest reviews the owner has recorded (GET /api/reviews). If it can't load, the static HTML stays. */
(function(){
  const grid=document.getElementById('revGrid'), score=document.getElementById('revScore'); if(!grid||!score) return;
  const LABEL={airbnb:'Airbnb',vrbo:'VRBO',direct:'Direct booking'};
  const LINK={airbnb:'https://www.airbnb.com/rooms/1685765484119508371'};
  const el=(t,c,x)=>{const e=document.createElement(t); if(c) e.className=c; if(x!=null) e.textContent=x; return e;};
  const stars=n=>'\u2605'.repeat(n)+'\u2606'.repeat(5-n);
  fetch('/api/reviews').then(r=>r.ok?r.json():null).then(d=>{
    if(!d||!d.reviews||!d.reviews.length) return;
    const h=d.headline||{};
    if(h.count){
      score.textContent='';
      const big=el('div','big',h.rating.toFixed(1)); big.appendChild(el('small',null,'/5')); score.appendChild(big);
      score.appendChild(el('div','stars',stars(Math.round(h.rating))));
      const bits=[h.count+' guest review'+(h.count===1?'':'s')];
      (d.summary||[]).filter(s=>s.count>0).forEach(s=>bits.push((LABEL[s.platform]||s.platform)+' '+s.rating.toFixed(1)+' ('+s.count+')'));
      score.appendChild(el('div','sub',bits.join(' \u00b7 ')));
    }
    grid.textContent='';
    d.reviews.forEach(r=>{
      const card=el('div','rev'); card.appendChild(el('div','stars',stars(r.rating)));
      card.appendChild(el('p',null,'\u201c'+r.body+'\u201d'));
      const who=el('div','who'); who.appendChild(el('span','name',r.author));
      const meta=el('span','meta');
      const line=[r.place,r.stayed,(!r.stayed&&r.reviewed_on)?new Date(r.reviewed_on+'T12:00:00').toLocaleDateString('en-US',{month:'short',year:'numeric'}):''].filter(Boolean).join(' \u00b7 ');
      if(line) meta.appendChild(document.createTextNode(line));
      if(r.platform&&LABEL[r.platform]){
        if(line) meta.appendChild(document.createElement('br'));
        const via=LINK[r.platform]?el('a','verified','\u2713 via '+LABEL[r.platform]):el('span','verified','\u2713 via '+LABEL[r.platform]);
        if(LINK[r.platform]){via.href=LINK[r.platform];via.target='_blank';via.rel='noopener';}
        meta.appendChild(via);
      } else if(r.verified){ if(line) meta.appendChild(document.createElement('br')); meta.appendChild(el('span','verified','\u2713 Verified stay')); }
      who.appendChild(meta); card.appendChild(who); grid.appendChild(card);
    });
  }).catch(()=>{});
})();

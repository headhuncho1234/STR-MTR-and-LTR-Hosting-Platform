/* Guest account pages: login.html (sign in / create / reset) and account.html (dashboard). */
(function(){
  const $=id=>document.getElementById(id);
  async function api(path,method,body){
    const r=await fetch('/api/member/'+path,{method:method||'GET',credentials:'same-origin',cache:'no-store',
      headers:body?{'content-type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
    let j={}; try{j=await r.json();}catch(e){}
    return {ok:r.ok,status:r.status,data:j};
  }
  const el=(tag,cls,text)=>{const e=document.createElement(tag); if(cls)e.className=cls; if(text!=null)e.textContent=text; return e;};
  const money=n=>'$'+Number(n).toLocaleString('en-US',{minimumFractionDigits:0,maximumFractionDigits:0});
  const parse=s=>{const [y,m,d]=s.split('-').map(Number); return new Date(y,m-1,d);};
  const fmt=(s,withYear)=>parse(s).toLocaleDateString('en-US',withYear?{month:'short',day:'numeric',year:'numeric'}:{month:'short',day:'numeric'});
  const range=(a,b)=>fmt(a)+' \u2192 '+fmt(b,true);
  const CH={direct:'Booked direct',airbnb:'Airbnb',vrbo:'VRBO',furnished_finder:'Furnished Finder',other:'Stay'};

  /* ---------------- login page ---------------- */
  if($('formIn')){
    const forms=['formIn','formUp','formForgot','formReset'].map($);
    const show=id=>{forms.forEach(f=>f.hidden=f.id!==id); $('authTabs').style.display=(id==='formIn'||id==='formUp')?'':'none';
      $('tabIn').classList.toggle('on',id==='formIn'); $('tabUp').classList.toggle('on',id==='formUp'); msg('');};
    const msg=(t,ok)=>{const m=$('authMsg'); m.textContent=t; m.className='amsg'+(ok?' ok':'');};
    const q=new URLSearchParams(location.search);
    const next=q.get('next')==='account'?'account.html':'account.html';
    $('tabIn').onclick=()=>show('formIn'); $('tabUp').onclick=()=>show('formUp');
    $('forgotLink').onclick=e=>{e.preventDefault(); show('formForgot');};
    $('backLink').onclick=e=>{e.preventDefault(); show('formIn');};
    if(q.get('reset')) show('formReset');
    api('me').then(r=>{ if(r.data&&r.data.loggedIn) location.replace('account.html'); else if(r.data&&r.data.configured===false) msg('Accounts are not switched on yet. Please check back soon.'); });
    const busy=(form,on)=>{const b=form.querySelector('button[type=submit]'); b.disabled=on; };
    $('formIn').onsubmit=async e=>{e.preventDefault(); busy(e.target,true); msg('');
      const r=await api('login','POST',{email:$('inEmail').value,password:$('inPw').value});
      if(r.ok) location.href=next; else { msg(r.data.error||'Could not sign in.'); busy(e.target,false); } };
    $('formUp').onsubmit=async e=>{e.preventDefault(); busy(e.target,true); msg('');
      const r=await api('signup','POST',{name:$('upName').value,email:$('upEmail').value,password:$('upPw').value});
      if(r.ok) location.href=next; else { msg(r.data.error||'Could not create the account.'); busy(e.target,false); } };
    $('formForgot').onsubmit=async e=>{e.preventDefault(); busy(e.target,true);
      const r=await api('forgot','POST',{email:$('fgEmail').value}); busy(e.target,false);
      msg(r.data&&r.data.emailEnabled===false?'Password reset by email isn\u2019t switched on yet \u2014 please message the host and we\u2019ll reset it for you.':'If that email has an account, a reset link is on its way.',true); };
    $('formReset').onsubmit=async e=>{e.preventDefault(); busy(e.target,true);
      const r=await api('reset','POST',{token:q.get('reset'),password:$('rsPw').value});
      if(r.ok) location.href=next; else { msg(r.data.error||'Could not reset the password.'); busy(e.target,false); } };
  }

  /* ---------------- account dashboard ---------------- */
  if($('hello')){
    api('dashboard').then(r=>{
      if(r.status===401){ location.replace('login.html?next=account'); return; }
      if(!r.ok){ $('sub').textContent=r.data.error||'Could not load your account.'; return; }
      render(r.data);
    });
    $('signOut').onclick=async()=>{ await api('logout','POST',{}); location.href='index.html'; };
  }

  function stat(label,value,sub){const d=el('div','kpi'); d.append(el('div','n',value),el('div','l',label)); if(sub) d.append(el('div','s',sub)); return d;}

  function stayRow(s,kind,today){
    const row=el('div','stay');
    const main=el('div','sm');
    main.append(el('div','sd',range(s.checkin,s.checkout)));
    const meta=[s.nights+' night'+(s.nights===1?'':'s')]; if(s.guests) meta.push(s.guests+' guest'+(s.guests===1?'':'s')); meta.push(CH[s.source]||'Stay');
    main.append(el('div','sx',meta.join(' \u00b7 ')));
    const badges=el('div','bd');
    if(s.loyaltyUsed) badges.append(el('span','chip','Loyalty reward used'));
    if(kind==='upcoming'&&s.checkin<=today) badges.append(el('span','chip','Staying now'));
    if(badges.childNodes.length) main.append(badges);
    const side=el('div','ss');
    if(s.spent>0) side.append(el('div','sp',money(s.spent)));
    if(kind==='past'){ const b=el('a','link-btn','Book again'); b.href='book.html?reserve=1'; b.setAttribute('data-reserve',''); side.append(b); }
    else { const b=el('a','link-btn','Add to calendar'); b.href='#'; b.onclick=e=>{e.preventDefault(); ics(s);}; side.append(b); }
    row.append(main,side); return row;
  }
  function ics(s){
    const d=x=>x.replace(/-/g,''); const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Hillshire Retreat//EN','BEGIN:VEVENT','UID:stay-'+s.id+'@hillshire-retreat',
      'DTSTAMP:'+new Date().toISOString().replace(/[-:]|\.\d+/g,''),'DTSTART;VALUE=DATE:'+d(s.checkin),'DTEND;VALUE=DATE:'+d(s.checkout),'SUMMARY:Stay at The Hillshire Retreat',
      'DESCRIPTION:Check-in 3:00 PM \u2022 Check-out 1:00 PM \u2022 Cartersville\\, GA','END:VEVENT','END:VCALENDAR'];
    const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/calendar'})); a.download='hillshire-stay.ics'; a.click();
  }

  function render(d){
    const first=(d.member.name||'').split(' ')[0]||'there';
    $('hello').textContent='Welcome back, '+first;
    $('sub').textContent=d.member.email;

    const st=$('stats'); st.textContent='';
    st.append(stat('Stays completed',String(d.stats.stays)),stat('Nights stayed',String(d.stats.nights)),stat('Upcoming',String(d.upcoming.length)),stat('Total spent',money(d.stats.spent)));

    // loyalty card
    const L=d.loyalty, box=$('loyalty'); box.textContent='';
    box.append(el('h3',null,'Loyalty rewards'));
    const dots=el('div','dots');
    for(let i=0;i<L.every;i++){ const filled=L.available?true:i<L.intoCycle; dots.append(el('span','dot'+(filled?' on':''))); }
    box.append(dots);
    if(L.available){
      box.append(el('p','big','You\u2019ve earned '+L.percent+'% off your next stay.'));
      box.append(el('p','small','It\u2019s applied automatically at checkout while you\u2019re signed in.'));
      const b=el('a','btn btn-solid','Book with my reward'); b.href='book.html?reserve=1'; b.setAttribute('data-reserve',''); box.append(b);
    } else {
      box.append(el('p','big',L.toNext+' more completed stay'+(L.toNext===1?'':'s')+' until your '+L.percent+'% reward.'));
      box.append(el('p','small',L.completed+' stay'+(L.completed===1?'':'s')+' completed \u00b7 every '+L.every+(L.every===3?'rd':'th')+' stay earns a reward.'));
    }

    // next stay
    const nx=$('nextStay'); nx.textContent=''; nx.append(el('h3',null,'Your next stay'));
    const n=d.upcoming[0];
    if(n){
      const days=Math.round((parse(n.checkin)-parse(d.today))/86400000);
      nx.append(el('p','big',range(n.checkin,n.checkout)));
      nx.append(el('p','small',n.checkin<=d.today?'You\u2019re staying with us now \u2014 enjoy!':(days===0?'Check-in is today at 3:00 PM.':'Check-in in '+days+' day'+(days===1?'':'s')+' \u00b7 3:00 PM \u00b7 checkout 1:00 PM')));
      const b=el('a','btn','Add to calendar'); b.href='#'; b.onclick=e=>{e.preventDefault(); ics(n);}; nx.append(b);
    } else {
      nx.append(el('p','big','Nothing booked yet.'));
      const b=el('a','btn btn-solid','Plan a stay'); b.href='book.html?reserve=1'; b.setAttribute('data-reserve',''); nx.append(b);
    }

    const fill=(id,list,kind,empty)=>{const c=$(id); c.textContent=''; if(!list.length) c.append(el('p','small',empty)); list.forEach(s=>c.append(stayRow(s,kind,d.today)));};
    fill('upcoming',d.upcoming,'upcoming','No upcoming stays.');
    fill('past',d.past,'past','Your completed stays will appear here.');

    $('codeVal').textContent=d.member.memberCode||'\u2014';
    $('codeNote').textContent=d.member.memberCode?('Enter this code in the booking window for '+d.member.memberPct+'% off any direct stay.'):'';
    $('copyCode').onclick=()=>{ if(d.member.memberCode&&navigator.clipboard) navigator.clipboard.writeText(d.member.memberCode).then(()=>{$('copyCode').textContent='Copied'; setTimeout(()=>$('copyCode').textContent='Copy',1500);}); };
    $('formPw').onsubmit=async e=>{e.preventDefault(); const m=$('pwMsg'); m.className='amsg'; m.textContent='';
      const r=await api('password','POST',{currentPassword:$('pwCur').value,newPassword:$('pwNew').value});
      m.textContent=r.ok?'Password updated.':(r.data.error||'Could not update the password.'); m.className='amsg'+(r.ok?' ok':''); if(r.ok){$('pwCur').value='';$('pwNew').value='';} };
  }
})();

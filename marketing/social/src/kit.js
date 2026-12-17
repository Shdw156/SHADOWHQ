/* Chairline social ads — shared timeline helpers and app screens.
   Each video page calls K.mount(seconds, render). render(t) must set every animated style from t alone,
   so the renderer can step frame by frame (?render) and the page can also loop live in a browser. */
const K = {};
K.clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
K.ease = {
  lin: (t) => t,
  out3: (t) => 1 - Math.pow(1 - t, 3),
  out5: (t) => 1 - Math.pow(1 - t, 5),
  in3: (t) => t * t * t,
  io3: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  back: (t) => { const c1 = 1.4, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
};
/** Progress 0→1 between a and a+d, eased. */
K.p = (t, a, d, e = 'out3') => K.ease[e](K.clamp((t - a) / d));
K.lerp = (a, b, p) => a + (b - a) * p;
K.$ = (s, r = document) => r.querySelector(s);
K.$$ = (s, r = document) => [...r.querySelectorAll(s)];
K.k = (name, r = document) => r.querySelector(`[data-k="${name}"]`);

/** Fade/slide an element in at a (over d) and, optionally, out at `out`. */
K.show = (el, t, a, d = 0.7, o = {}) => {
  if (!el) return;
  const { y = 50, x = 0, s = 1, out = null, outD = 0.45, outY = -30, outX = 0, e = 'out3' } = o;
  const i = K.p(t, a, d, e);
  let op = i, ty = (1 - i) * y, tx = (1 - i) * x, sc = s + (1 - s) * i;
  if (out != null) { const j = K.p(t, out, outD, 'io3'); op *= 1 - j; ty += j * outY; tx += j * outX; }
  el.style.opacity = op.toFixed(3);
  el.style.transform = `translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px) scale(${sc.toFixed(4)})`;
};
/** Masked line-by-line reveal for <span class="ln"><span>…</span></span> children. */
K.lines = (el, t, a, o = {}) => {
  if (!el) return;
  const { st = 0.09, d = 0.85, out = null, outSt = 0.05 } = o;
  K.$$('.ln > span', el).forEach((s, i) => {
    const p = K.p(t, a + i * st, d, 'out5');
    let ty = (1 - p) * 110;
    if (out != null) ty -= K.p(t, out + i * outSt, 0.55, 'io3') * 115;
    s.style.transform = `translateY(${ty.toFixed(2)}%)`;
  });
};
/** Type text into an element from time a at cps characters a second, with a caret while typing. */
K.type = (el, text, t, a, cps = 16, caret = true) => {
  if (!el) return;
  const n = Math.max(0, Math.min(text.length, Math.floor((t - a) * cps)));
  const typing = t >= a && n < text.length;
  el.innerHTML = text.slice(0, n) + (caret && typing ? '<span style="opacity:.8">|</span>' : '');
};
K.ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

K.mount = (dur, render) => {
  window.DUR = dur;
  window.renderAt = render;
  const q = new URLSearchParams(location.search);
  if (q.has('render')) { render(0); return; }
  if (q.has('t')) { render(+q.get('t')); return; }
  const go = () => {
    const t0 = performance.now();
    const loop = () => { render(((performance.now() - t0) / 1000) % dur); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  };
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(go);
};

// ── Pieces ──
K.phone = (app, o = {}) => `<div class="phone${o.light ? ' light' : ''}" ${o.id ? `id="${o.id}"` : ''} style="${o.style || ''}">
  <div class="scr"><div class="island"></div>
    <div class="sb"><span>${o.time || '2:14'}</span><span style="display:flex;align-items:center"><span class="bars"><i style="height:6px"></i><i style="height:9px"></i><i style="height:12px"></i><i style="height:16px"></i></span><span class="bat"><i></i></span></span></div>
    ${app}<div class="home"></div></div></div>`;

K.shopHead = (o = {}) => `<div class="shop">
  <div style="display:flex;align-items:center;gap:12px"><div class="mark">${o.initial || 'Y'}</div>
  <div style="display:flex;flex-direction:column"><span class="nm">${o.salon || 'Your Salon'}</span><span class="kind">${o.kind || 'NAIL BAR'}</span></div></div>
  <div class="pill"><span class="dot"></span><span data-k="live">${o.live || 'LIVE'}</span></div></div>`;

const sm = 'font-family:var(--mono);font-size:10.5px;letter-spacing:.08em';

K.joinScreen = (o = {}) => {
  const techs = o.techs || [['1st', 'First free', '35 MIN'], ['M', 'Mia', '45 MIN'], ['J', 'Jade', '60 MIN']];
  const svcs = o.svcs || [['Gel manicure', '45 MIN'], ['BIAB infill', '60 MIN'], ['Gel removal &amp; tidy', '20 MIN']];
  return `<div class="app"><div class="pad" style="padding-bottom:0">
  ${K.shopHead({ ...o, live: o.live || 'LIVE · 3 WAITING' })}
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:20px">
    <div class="btn" style="height:54px;border:1px solid var(--text);background:var(--s1);flex-direction:column;gap:3px;font-size:14px">Join the line<span style="${sm};font-size:10px;font-weight:400;color:var(--t2)">NOW · ≈ 35 MIN</span></div>
    <div class="btn" style="height:54px;border:1px solid var(--line);flex-direction:column;gap:3px;font-size:14px;font-weight:500">Book a time<span style="${sm};font-size:10px;font-weight:400;color:var(--muted)">PICK YOUR TIME</span></div>
  </div>
  <div class="serif" style="margin-top:24px;font-size:46px;line-height:1;letter-spacing:-.01em">Take your place.</div>
  <p style="margin-top:10px;font-size:14px;color:var(--t2)">No app, no account. One text when you're nearly up.</p>
  <div class="lbl" style="margin-top:22px">${o.techLabel || 'CHOOSE YOUR NAIL TECH'}</div>
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:10px">
    ${techs.map((t, i) => `<div data-k="tech${i}" class="card" style="height:104px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px">
      <span data-k="techdot${i}" style="width:34px;height:34px;border-radius:50%;background:var(--s2);display:flex;align-items:center;justify-content:center;font-family:var(--serif);font-size:${i ? 18 : 16}px">${t[0]}</span>
      <span style="font-size:14px;font-weight:500">${t[1]}</span><span data-k="techmin${i}" style="font-family:var(--mono);font-size:10.5px;color:var(--t2)">${t[2]}</span></div>`).join('')}
  </div>
  <div class="lbl" style="margin-top:20px">SERVICE</div>
  <div style="display:flex;flex-direction:column;margin-top:4px">
    ${svcs.map((s, i) => `<div style="height:46px;display:flex;align-items:center;gap:12px;border-bottom:1px solid var(--line-soft);font-size:15px">
      <span data-k="rad${i}" style="width:18px;height:18px;border-radius:50%;border:1.5px solid var(--t2);display:flex;align-items:center;justify-content:center"><i data-k="radi${i}" style="display:block;width:8px;height:8px;border-radius:50%;background:var(--text);opacity:0"></i></span>
      <span style="flex-grow:1">${s[0]}</span><span style="font-family:var(--mono);font-size:11px;color:var(--t2)">${s[1]}</span></div>`).join('')}
  </div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:18px">
    <div style="display:flex;flex-direction:column;gap:6px" class="lbl">NAME<div data-k="namebox" style="height:46px;border-radius:10px;border:1px solid var(--line);background:var(--s1);padding:0 14px;display:flex;align-items:center;font-family:var(--sans);font-size:16px;letter-spacing:0;color:var(--text)"><span data-k="name"></span></div></div>
    <div style="display:flex;flex-direction:column;gap:6px" class="lbl">MOBILE<div data-k="mobbox" style="height:46px;border-radius:10px;border:1px solid var(--line);background:var(--s1);padding:0 14px;display:flex;align-items:center;font-family:var(--sans);font-size:16px;letter-spacing:0;color:var(--text)"><span data-k="mob"></span></div></div>
  </div>
  <div style="margin:auto -22px 0;padding:14px 22px 30px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:10px">
    <div style="display:flex;justify-content:space-between;font-size:13px;color:var(--t2)"><span data-k="sum">First free · Gel manicure</span><span style="font-family:var(--mono);color:var(--text)">≈ 2:25</span></div>
    <div data-k="cta" class="btn solid">Take my place</div>
    <p style="text-align:center;font-size:11.5px;color:var(--muted)">One text only, never marketing. Number deleted after 30 days.</p>
  </div></div></div>`;
};

K.ticketScreen = (o = {}) => `<div class="app"><div class="pad">
  ${K.shopHead({ ...o, live: 'LIVE' })}
  <div class="ticket" style="margin-top:22px">
    <div style="display:flex;justify-content:space-between;align-items:baseline"><span class="serif" style="font-size:20px">${o.salon || 'Your Salon'}</span><span class="tl" style="font-size:11px">NO. 0007</span></div>
    <div style="position:relative;height:132px;margin-top:14px">
      <div data-k="far" class="abs" style="left:0;top:0;display:flex;align-items:baseline;gap:12px">
        <span data-k="ord" class="serif" style="font-size:112px;line-height:1;letter-spacing:-.02em">4th</span><span class="serif it" style="font-size:26px;color:var(--accent-b)">in line</span></div>
      <div data-k="near" class="abs" style="left:0;top:14px;opacity:0">
        <div class="serif" style="font-size:52px;line-height:.95;letter-spacing:-.01em">Head back now.</div>
        <div class="serif it" style="margin-top:10px;font-size:22px;color:var(--accent-b)">You're 2nd in line.</div></div>
    </div>
    <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:baseline" class="tl"><span style="font-size:11px">${o.where || 'AT THE DESK'}</span><span data-k="eta" style="font-size:15px;letter-spacing:0;color:var(--bink)">≈ 2:40 PM</span></div>
    <div style="position:relative;margin:18px -22px 0;height:0;border-top:1px dashed var(--bline)">
      <span style="position:absolute;left:-11px;top:-11px;width:22px;height:22px;border-radius:50%;background:var(--ink)"></span>
      <span style="position:absolute;right:-11px;top:-11px;width:22px;height:22px;border-radius:50%;background:var(--ink)"></span></div>
    <div style="margin-top:16px;display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
      ${[[o.techWord || 'NAIL TECH', o.tech || 'Mia'], ['SERVICE', o.svc || 'BIAB infill'], ['NAME', o.name || 'Chloe']].map(([a, b]) => `<div style="display:flex;flex-direction:column;gap:4px"><span class="tl">${a}</span><span style="font-size:15px;font-weight:500">${b}</span></div>`).join('')}
    </div>
  </div>
  <div style="margin-top:16px;display:grid;grid-template-columns:repeat(4,1fr);gap:4px">
    ${[0, 1, 2, 3].map((i) => `<div data-k="seg${i}" style="height:4px;border-radius:2px;background:var(--line)"></div>`).join('')}
  </div>
  <div style="margin-top:8px;display:flex;justify-content:space-between;${sm};color:var(--muted)"><span data-k="ahead">3 PEOPLE AHEAD</span><span>UPDATES BY ITSELF</span></div>
  <p style="margin-top:18px;font-size:14px;line-height:1.5;color:var(--t2)">Grab a coffee and go about your day. We'll text you when you're nearly up.</p>
  <div style="margin-top:auto;display:grid;grid-template-columns:1fr 1fr;gap:10px;padding-bottom:14px">
    <div class="btn ghost">Running late</div><div class="btn dim">Leave the line</div></div>
</div></div>`;

/** Set the ticket to a place in the line (1-based people ahead → ordinal). */
K.ticketAt = (root, pos, etaText) => {
  K.k('ord', root).textContent = K.ordinal(pos);
  K.k('ahead', root).textContent = pos - 1 === 1 ? '1 PERSON AHEAD' : `${pos - 1} PEOPLE AHEAD`;
  if (etaText) K.k('eta', root).textContent = etaText;
  for (let i = 0; i < 4; i++) K.k('seg' + i, root).style.background = i < 5 - pos ? 'var(--accent)' : 'var(--line)';
};

K.sms = (from, msg, o = {}) => `<div class="sms" ${o.id ? `id="${o.id}"` : ''} style="${o.style || ''}">
  <div class="top"><span class="ico"><i></i></span><span style="flex:1">TEXT MESSAGE</span><span>now</span></div>
  <div class="from">${from}</div><div class="msg">${msg}</div></div>`;

K.endCard = (o = {}) => `<div id="end" class="abs" style="left:90px;right:90px;top:600px">
  <div class="label" data-k="endlbl">${o.label || 'For nail bars and hair salons'}</div>
  <div class="wordmark" style="margin-top:36px"><span class="ln"><span>Chairline</span></span></div>
  <div class="rule" data-k="endrule" style="margin-top:40px;color:var(--text);opacity:.9"></div>
  <div class="h3" style="margin-top:44px"><span class="ln"><span>Walk-ins and bookings,</span></span><span class="ln"><span class="it acc">one live line.</span></span></div>
  <div class="body" data-k="endcta" style="margin-top:56px;color:var(--text)">${o.cta || 'DM us to see it in your salon.'}</div>
  <div class="label" data-k="endsub" style="margin-top:22px">${o.sub || 'No app for your clients · No commission'}</div>
</div>`;
K.endAnim = (t, a) => {
  const end = K.$('#end');
  end.style.opacity = t < a - 0.05 ? 0 : 1;
  K.show(K.k('endlbl'), t, a, 0.6, { y: 20 });
  K.lines(end, t, a + 0.1, { st: 0.12 });
  K.k('endrule').style.transform = `scaleX(${K.p(t, a + 0.35, 0.9, 'io3')})`;
  K.show(K.k('endcta'), t, a + 0.9, 0.6, { y: 24 });
  K.show(K.k('endsub'), t, a + 1.05, 0.6, { y: 24 });
};

// ── Hair booking screens ──
K.bookScreen = (o = {}) => {
  const days = [['MON', '12'], ['TUE', '13'], ['WED', '14'], ['THU', '15'], ['FRI', '16'], ['SAT', '17']];
  const rows = [['MORNING', ['9:30', '10:30', '11:30']], ['AFTERNOON', ['1:00', '2:00', '3:00']], ['EVENING · LATE THURSDAY', ['5:30', '6:30', '7:00']]];
  const chip = 'height:46px;border-radius:10px;border:1px solid var(--line);display:flex;align-items:center;justify-content:center;font-family:var(--mono);font-size:15px';
  return `<div class="app"><div class="pad" style="padding-bottom:0">
  ${K.shopHead({ ...o, kind: 'HAIR STUDIO', live: 'OPEN TILL 8' })}
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:18px">
    <div class="btn" style="height:54px;border:1px solid var(--line);flex-direction:column;gap:3px;font-size:14px;font-weight:500">Walk in<span style="${sm};font-size:10px;font-weight:400;color:var(--muted)">BLOW-DRIES · ≈ 20 MIN</span></div>
    <div class="btn" style="height:54px;border:1px solid var(--text);background:var(--s1);flex-direction:column;gap:3px;font-size:14px">Book a time<span style="${sm};font-size:10px;font-weight:400;color:var(--t2)">PICK YOUR TIME</span></div>
  </div>
  <div class="serif" style="margin-top:22px;font-size:46px;line-height:1;letter-spacing:-.01em">Book a time.</div>
  <div class="card" style="margin-top:14px;height:44px;padding:0 14px;display:flex;align-items:center;justify-content:space-between;font-size:14px">
    <span>Ella <span style="color:var(--muted)">·</span> Cut &amp; finish <span style="font-family:var(--mono);font-size:11px;color:var(--t2);margin-left:4px">60 MIN</span></span><span style="font-size:13px;text-decoration:underline;text-underline-offset:4px">Change</span></div>
  <div class="lbl" style="margin-top:20px">DAY</div>
  <div style="display:flex;gap:6px;margin:8px -22px 0 0;overflow:hidden">
    ${days.map(([d, n], i) => `<div data-k="day${i}" style="flex:0 0 56px;height:64px;border-radius:10px;border:1px solid var(--line);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px"><span data-k="dayl${i}" style="${sm};font-size:10px;color:var(--muted)">${d}</span><span class="serif" style="font-size:24px;line-height:1">${n}</span></div>`).join('')}
  </div>
  ${rows.map(([l, ts], r) => `<div class="lbl" style="margin-top:${r ? 14 : 18}px">${l}</div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:8px">${ts.map((tm, i) => r === 0 && i === 2
      ? `<div style="${chip};border-color:var(--line-soft);color:#5E5B55;text-decoration:line-through">${tm}</div>`
      : `<div data-k="tm${r}${i}" style="${chip}">${tm}</div>`).join('')}</div>`).join('')}
  <div style="margin:auto -22px 0;padding:14px 22px 30px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:10px">
    <div style="display:flex;justify-content:space-between;font-size:13px;color:var(--t2)"><span data-k="bsum">Pick a day and time</span><span data-k="btime" style="font-family:var(--mono);color:var(--accent)"></span></div>
    <div data-k="bcta" class="btn solid">Book 2:00 PM</div>
  </div></div></div>`;
};
K.pick = (el, on, solid = true) => {
  if (!el) return;
  el.style.background = on ? (solid ? 'var(--text)' : 'var(--s1)') : 'transparent';
  el.style.borderColor = on ? 'var(--text)' : '';
  el.style.color = on && solid ? 'var(--ink)' : '';
};

K.bookedScreen = (o = {}) => `<div class="app"><div class="pad">
  ${K.shopHead({ ...o, kind: 'HAIR STUDIO', live: 'BOOKED' })}
  <div class="serif" style="margin-top:28px;font-size:46px;line-height:1;letter-spacing:-.01em">You're booked.</div>
  <p style="margin-top:10px;font-size:14px;color:var(--t2)">We'll text you an hour before. That's the only text.</p>
  <div class="ticket" style="margin-top:22px">
    <div style="display:flex;justify-content:space-between;align-items:baseline"><span class="serif" style="font-size:20px">${o.salon || 'Your Salon'}</span><span class="tl" style="font-size:11px">BOOKING</span></div>
    <div class="serif" style="margin-top:18px;font-size:88px;line-height:1;letter-spacing:-.02em">2:00 PM</div>
    <div class="serif it" style="margin-top:6px;font-size:22px;color:var(--accent-b)">Thursday the 15th</div>
    <div style="position:relative;margin:20px -22px 0;height:0;border-top:1px dashed var(--bline)">
      <span style="position:absolute;left:-11px;top:-11px;width:22px;height:22px;border-radius:50%;background:var(--ink)"></span>
      <span style="position:absolute;right:-11px;top:-11px;width:22px;height:22px;border-radius:50%;background:var(--ink)"></span></div>
    <div style="margin-top:16px;display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
      ${[['STYLIST', 'Ella'], ['SERVICE', 'Cut &amp; finish'], ['NAME', 'Hannah']].map(([a, b]) => `<div style="display:flex;flex-direction:column;gap:4px"><span class="tl">${a}</span><span style="font-size:15px;font-weight:500">${b}</span></div>`).join('')}
    </div>
  </div>
  <div style="margin-top:auto;display:grid;grid-template-columns:1fr 1fr;gap:10px;padding-bottom:14px">
    <div class="btn ghost">Add to calendar</div><div class="btn dim">I can't make it</div></div>
</div></div>`;

// ── Print poster with QR, camera viewfinder and link pill (1080-scale) ──
K.poster = (o = {}) => `<div class="abs" ${o.id ? `id="${o.id}"` : ''} style="width:560px;height:780px;background:var(--bone);color:var(--bink);padding:16px;box-shadow:0 40px 100px rgba(0,0,0,.5);${o.style || ''}">
  <div style="width:100%;height:100%;border:2px solid var(--bink);padding:6px"><div style="width:100%;height:100%;border:2px solid var(--bink);padding:34px 30px 24px;display:flex;flex-direction:column;align-items:center;text-align:center">
    <div style="font-size:18px;letter-spacing:.26em;text-transform:uppercase;color:var(--bmuted)">${o.salon || 'Your Salon'}</div>
    <div class="serif" style="margin-top:18px;font-size:${o.hs || 78}px;line-height:1">${o.head || 'Skip the wait.'}</div>
    <div class="serif it" style="margin-top:8px;font-size:30px;color:var(--accent-b)">${o.sub || 'Scan to take your place.'}</div>
    <div data-k="qrbox" style="position:relative;margin-top:24px;width:300px;height:300px"><img src="qr.svg" alt="" style="width:100%;height:100%;display:block">
      <div data-k="scanline" style="position:absolute;left:22px;right:22px;top:0;height:4px;border-radius:2px;background:var(--accent-b);box-shadow:0 0 24px var(--accent);opacity:0"></div></div>
    <div style="margin-top:auto;font-size:15px;letter-spacing:.22em;text-transform:uppercase;color:var(--bmuted)">No app · No account</div>
  </div></div></div>`;
K.viewfinder = (o = {}) => `<div class="abs" ${o.id ? `id="${o.id}"` : ''} style="width:380px;height:380px;${o.style || ''}">
  ${[['left:0;top:0', 'border-left', 'border-top'], ['right:0;top:0', 'border-right', 'border-top'], ['left:0;bottom:0', 'border-left', 'border-bottom'], ['right:0;bottom:0', 'border-right', 'border-bottom']]
    .map(([p, a, b]) => `<i style="position:absolute;${p};width:70px;height:70px;${a}:7px solid ${o.color || 'var(--accent-b)'};${b}:7px solid ${o.color || 'var(--accent-b)'};border-radius:${p.includes('left') && p.includes('top') ? '22px 0 0 0' : p.includes('right') && p.includes('top') ? '0 22px 0 0' : p.includes('left') ? '0 0 0 22px' : '0 0 22px 0'}"></i>`).join('')}</div>`;
K.linkPill = (text, o = {}) => `<div class="abs" ${o.id ? `id="${o.id}"` : ''} style="display:flex;align-items:center;gap:16px;height:84px;padding:0 34px;border-radius:42px;background:var(--text);color:var(--ink);font-family:var(--mono);font-size:27px;box-shadow:0 20px 60px rgba(0,0,0,.5);${o.style || ''}">
  <span style="width:16px;height:16px;border-radius:50%;background:var(--accent-b)"></span>${text}</div>`;

// ── Staff board desk card (1080-scale) ──
K.deskCard = (o = {}) => `<div class="abs" ${o.id ? `id="${o.id}"` : ''} style="width:900px;border-radius:28px;border:2px solid var(--accent);background:#141012;padding:40px 44px 40px;${o.style || ''}">
  <div style="display:flex;justify-content:space-between;font-family:var(--mono);font-size:24px;letter-spacing:.1em"><span style="color:var(--muted)">STAFF BOARD · DESK 1</span><span style="color:var(--accent)">CALLED</span></div>
  <div class="serif" style="margin-top:18px;font-size:92px;line-height:1">Mia</div>
  <div style="margin-top:14px;font-size:38px">Chloe <span style="color:var(--t2)">· BIAB infill</span></div>
  <div style="margin-top:10px;font-family:var(--mono);font-size:26px;letter-spacing:.08em;color:var(--t2)">PLACE HELD <span data-k="held">10:00</span></div>
  <div style="margin-top:34px;display:grid;grid-template-columns:1.2fr 1fr;gap:18px">
    <div data-k="seat" style="height:100px;border-radius:22px;background:var(--text);color:var(--ink);display:flex;align-items:center;justify-content:center;font-size:36px;font-weight:600">Seat</div>
    <div style="height:100px;border-radius:22px;border:2px solid #34343A;color:var(--t2);display:flex;align-items:center;justify-content:center;font-size:36px">No-show</div></div>
</div>`;
/** Step header: "01 / 04" plus four bars. */
K.steps = (n) => `<div class="abs" id="steps" style="left:90px;right:90px;top:210px">
  <div style="display:grid;grid-template-columns:repeat(${n},1fr);gap:10px">${Array.from({ length: n }, (_, i) => `<div style="height:6px;border-radius:3px;background:var(--line);overflow:hidden"><i data-k="bar${i}" style="display:block;height:100%;background:var(--accent);transform-origin:0 50%;transform:scaleX(0)"></i></div>`).join('')}</div>
  <div class="label" data-k="stepn" style="margin-top:26px"></div></div>`;

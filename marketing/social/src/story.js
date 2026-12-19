/* Chairline "The line" — wordless story films.
   Rules of the series: no narrator, no captions, no voice. The only words are ones that exist in the
   scene (a clock, a shop sign, a phone screen, a text). The world is drawn in thin lines like a floor
   plan, people are dots, and the client is one rose dot whose path is drawn as a single line. At the
   end that line straightens into the underline of the Chairline wordmark.
   Works with kit.js (K.mount, K.ease, K.p). Everything is a pure function of t. */
const S = {};
S.NS = 'http://www.w3.org/2000/svg';
const D = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Turn a polyline into dense points with rounded corners (radius r), sampled every `step` px. */
S.smooth = (pts, r = 26, step = 3) => {
  const out = [pts[0].slice()];
  const lineTo = (p) => {
    const a = out[out.length - 1], d = D(a, p), n = Math.max(1, Math.ceil(d / step));
    for (let i = 1; i <= n; i++) out.push([a[0] + (p[0] - a[0]) * i / n, a[1] + (p[1] - a[1]) * i / n]);
  };
  const quadTo = (c, p) => {
    const a = out[out.length - 1], n = Math.max(2, Math.ceil((D(a, c) + D(c, p)) / step));
    for (let i = 1; i <= n; i++) {
      const u = i / n, v = 1 - u;
      out.push([v * v * a[0] + 2 * v * u * c[0] + u * u * p[0], v * v * a[1] + 2 * v * u * c[1] + u * u * p[1]]);
    }
  };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    if (!c) { lineTo(b); break; }
    const d1 = D(a, b), d2 = D(b, c), rr = Math.min(r, d1 / 2, d2 / 2);
    lineTo([b[0] + (a[0] - b[0]) * rr / d1, b[1] + (a[1] - b[1]) * rr / d1]);
    quadTo(b, [b[0] + (c[0] - b[0]) * rr / d2, b[1] + (c[1] - b[1]) * rr / d2]);
  }
  return out;
};
S.cum = (pts) => { const c = [0]; for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + D(pts[i - 1], pts[i])); return c; };
/** Index and point at distance s along pts (with cumulative lengths c). */
S.atLen = (pts, c, s) => {
  if (s <= 0) return [0, pts[0]];
  const L = c[c.length - 1];
  if (s >= L) return [pts.length - 1, pts[pts.length - 1]];
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
  const u = (s - c[lo]) / (c[hi] - c[lo] || 1);
  return [lo, [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * u, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * u]];
};

/** A walk made of timed legs: [{t0, t1, pts, e}]. pos(t) is where the walker is; trail(t) is every point walked so far. */
S.walk = (legs, o = {}) => {
  const L = legs.map((l) => { const pts = S.smooth(l.pts, o.r ?? 26); return { ...l, pts, c: S.cum(pts), e: l.e || 'io3' }; });
  const at = (l, t) => { const p = K.ease[l.e](K.clamp((t - l.t0) / (l.t1 - l.t0))); return S.atLen(l.pts, l.c, p * l.c[l.c.length - 1]); };
  return {
    legs: L,
    pos(t) {
      if (t <= L[0].t0) return L[0].pts[0];
      for (let i = L.length - 1; i >= 0; i--) if (t >= L[i].t0) return at(L[i], t)[1];
      return L[0].pts[0];
    },
    trail(t) {
      const out = [];
      for (const l of L) {
        if (t <= l.t0) break;
        if (t >= l.t1) { out.push(...l.pts); continue; }
        const [i, p] = at(l, t);
        out.push(...l.pts.slice(0, i + 1), p);
        break;
      }
      return out;
    },
    all() { return L.flatMap((l) => l.pts); },
  };
};
S.d = (pts) => (pts.length < 2 ? '' : 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L'));

/** Value from keyframes [[t, v], ...] or [[t, x, y, ...], ...]; eased between keys. */
S.keys = (keys, t, e = 'io3') => {
  if (t <= keys[0][0]) return keys[0].slice(1);
  for (let i = 1; i < keys.length; i++) {
    if (t < keys[i][0]) {
      const a = keys[i - 1], b = keys[i], p = K.ease[e]((t - a[0]) / (b[0] - a[0]));
      return a.slice(1).map((v, j) => v + (b[j + 1] - v) * p);
    }
  }
  return keys[keys.length - 1].slice(1);
};
S.num = (keys, t, e = 'io3') => S.keys(keys, t, e)[0];

/** Camera: keys [[t, cx, cy, scale]]. World point (cx, cy) sits at the centre of the frame. */
S.cam = (keys, t) => {
  const [cx, cy, s] = S.keys(keys, t);
  return { cx, cy, s, tf: `translate(540 960) scale(${s.toFixed(4)}) translate(${(-cx).toFixed(2)} ${(-cy).toFixed(2)})`,
    map: (p) => [540 + (p[0] - cx) * s, 960 + (p[1] - cy) * s] };
};

/** Draw-on: every element with data-a (start) and data-d (duration) inside root.
    Strokes draw along their length (pathLength=1); elements with data-f fade instead. */
S.drawOn = (root, t) => {
  root.querySelectorAll('[data-a]').forEach((el) => {
    const p = K.p(t, +el.dataset.a, +(el.dataset.d || 0.8), el.dataset.e || 'io3');
    if (el.hasAttribute('data-f')) el.style.opacity = p;
    else { el.style.strokeDasharray = '1 1'; el.style.strokeDashoffset = (1 - p).toFixed(4); }
  });
};
/** Pop a dot in: scale from 0 with a little overshoot. */
S.pop = (t, a, d = 0.45) => K.ease.back(K.clamp((t - a) / d));
/** An expanding ring: returns [radius, opacity]. */
S.ring = (t, a, d, r0, r1) => { const p = K.clamp((t - a) / d); return p <= 0 || p >= 1 ? [r0, 0] : [r0 + (r1 - r0) * K.ease.out3(p), (1 - p) * 0.9]; };
/** Clock text from minutes past 11:00. */
S.clock = (mins, day = 'SAT', h0 = 11) => {
  const m = Math.floor(mins), h = h0 + Math.floor(m / 60), mm = ((m % 60) + 60) % 60;
  return `${day} ${((h - 1) % 12) + 1}:${String(mm).padStart(2, '0')}`;
};
/** Straighten a line of points into a level line from x0 to x1 at y, keeping each point's share of the length. */
S.straighten = (pts, p, x0, x1, y) => {
  if (p <= 0) return pts;
  const c = S.cum(pts), L = c[c.length - 1] || 1;
  return pts.map((q, i) => { const tx = x0 + (x1 - x0) * c[i] / L; return [q[0] + (tx - q[0]) * p, q[1] + (y - q[1]) * p]; });
};
/** Thin a long list of points (keeps the drawing light when straightening). */
S.thin = (pts, every = 3) => pts.filter((_, i) => i % every === 0 || i === pts.length - 1);

// ── Shared end card and cover ──
/** Where the wordmark's underline sits (screen px). */
S.WM = { x0: 272, x1: 808, y: 1034 };
S.fin = (o = {}) => `
  <div class="fin sub" id="sub" style="top:748px">${o.sub || 'FOR NAIL BARS AND HAIR SALONS'}</div>
  <div class="fin" id="fin" style="top:820px"><div class="wordmark"><span class="ln"><span>Chairline</span></span></div></div>
  <div class="fin" style="top:1078px">
    <div class="tag" id="tag"><span class="ln"><span>${o.tag1 || 'Walk-ins and bookings,'}</span></span><span class="ln"><span class="it acc">${o.tag2 || 'one live line.'}</span></span></div>
    <div class="cta" id="cta" style="margin-top:58px">${o.cta || 'DM US TO SEE IT IN YOUR SALON'}</div></div>`;
/** Wordmark at a, then the label, the line and the call to action. */
S.finAnim = (t, a) => {
  const fin = K.$('#fin');
  fin.style.opacity = t < a - 0.05 ? 0 : 1;
  K.lines(fin, t, a, {});
  K.show(K.$('#sub'), t, a + 0.25, 0.6, { y: 20 });
  K.lines(K.$('#tag'), t, a + 0.6, { st: 0.12 });
  K.$('#tag').style.opacity = t < a + 0.55 ? 0 : 1;
  K.show(K.$('#cta'), t, a + 1.2, 0.6, { y: 20 });
};
S.cover = (n, title) => `<div class="cover"><span>THE LINE</span><span><b>Nº ${n}</b></span><div class="ep">${title}</div></div>`;
/** Mount the film; ?cover shows the cover frame (the line on its own, with the episode mark). */
S.mount = (dur, render, coverT) => {
  if (new URLSearchParams(location.search).has('cover')) { document.body.classList.add('isCover'); K.mount(dur, () => render(coverT)); }
  else K.mount(dur, render);
};
/** Set a dot (circle) position and radius. */
S.dot = (el, p, r) => { el.setAttribute('cx', p[0].toFixed(1)); el.setAttribute('cy', p[1].toFixed(1)); if (r != null) el.setAttribute('r', Math.max(0, r).toFixed(2)); };

// ── Hair salon (Nº 04, 09–11): mirrors on the back wall, three chairs, basins, a sofa. Door gap x 470–590 at y 800. ──
/** The salon's floor plan, drawing on from time a. */
S.hairSalon = (a = 0) => {
  const A = (x) => (a + x).toFixed(2);
  return `<path class="wl" pathLength="1" data-a="${A(0)}" data-d="1" d="M470 800 H140 V330 H940 V800 H590"/>
  <rect class="fx" pathLength="1" data-a="${A(.25)}" data-d=".5" x="230" y="343" width="140" height="12" rx="3"/>
  <rect class="fx" pathLength="1" data-a="${A(.3)}" data-d=".5" x="470" y="343" width="140" height="12" rx="3"/>
  <rect class="fx" pathLength="1" data-a="${A(.35)}" data-d=".5" x="710" y="343" width="140" height="12" rx="3"/>
  <circle class="fx" pathLength="1" data-a="${A(.35)}" data-d=".5" cx="300" cy="440" r="30"/>
  <circle class="fx" pathLength="1" data-a="${A(.4)}" data-d=".5" cx="540" cy="440" r="30"/>
  <circle class="fx" pathLength="1" data-a="${A(.45)}" data-d=".5" cx="780" cy="440" r="30"/>
  <path class="fx" pathLength="1" data-a="${A(.5)}" data-d=".5" d="M925 560 A34 34 0 0 0 925 628 M925 660 A34 34 0 0 0 925 728"/>
  <rect class="fx" pathLength="1" data-a="${A(.55)}" data-d=".5" x="834" y="571" width="46" height="46" rx="10"/>
  <rect class="fx" pathLength="1" data-a="${A(.6)}" data-d=".5" x="834" y="671" width="46" height="46" rx="10"/>
  <rect class="fx" pathLength="1" data-a="${A(.5)}" data-d=".5" x="190" y="690" width="170" height="44" rx="8"/>
  <rect class="fx" pathLength="1" data-a="${A(.55)}" data-d=".5" x="160" y="520" width="44" height="130" rx="10"/>
  <text class="sign" x="182" y="832" data-a="${A(.6)}" data-d=".4" data-f>HAIR</text>`;
};
S.CHAIRS = [[300, 440], [540, 440], [780, 440]];
S.SOFA = [[182, 545], [182, 585], [182, 625]];
/** A stylist at work: moving round behind the client in chair c. */
S.work = (t, c, k = 2.6, ph = 0) => { const th = Math.PI / 2 + 0.95 * Math.sin(t * k + ph); return [c[0] + 64 * Math.cos(th), c[1] + 64 * Math.sin(th)]; };

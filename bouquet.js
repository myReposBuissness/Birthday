/*
 * Birthday bouquet: a 3D sunflower bouquet drawn from thousands of tiny letters,
 * which then dissolves and rebuilds as a photo, followed by the birthday message.
 * Rendering: WebGL point sprites (glyph atlas) + two 2D canvases (background, sparkles).
 * Personalise via config.js - nothing in this file needs editing.
 */
(function () {
  'use strict';

  // ------------------------------------------------------------------ config
  const CFG = Object.assign({
    greeting: 'Happy Birthday', name: 'Vijaykumar', photo: 'vijay.jpeg',
    audio: 'music.mp3', photoLetters: '', startText: 'Tap to open your surprise',
  }, window.BIRTHDAY || {});
  const QS = new URLSearchParams(location.search);
  if (QS.get('name')) CFG.name = QS.get('name');
  const DEBUG_T = QS.has('t') ? parseFloat(QS.get('t')) : null;   // ?t=12 freezes at 12 s (testing)

  const errBox = document.getElementById('err');
  if (DEBUG_T !== null) {
    window.addEventListener('error', (e) => { errBox.textContent += e.message + ' @' + e.lineno + '\n'; });
  }

  // ------------------------------------------------------------------ timeline (seconds)
  const T_SWIRL = 11.6;      // bouquet is pulled into a golden whirlpool
  const T_NOVA = 13.5;       // whirlpool collapses into a star and explodes (flash + shockwave)
  const T_ASM = 14.5;        // characters fly back and lock into the photo, centre first
  const T_SETTLE = 17.9;     // photo has swung round to face the viewer
  const T_GLINT = 18.3;      // a diagonal shine sweeps across the photo
  const T_RING = 19.5;       // gold frame + mini sunflowers
  const T_TEXT = 20.7;       // the message is written
  const T_FIREWORKS = 24.1;  // letter fireworks, petals
  const T_REPLAY = 27.5;     // replay button appears

  // ------------------------------------------------------------------ camera / stage
  const VW = 1080, VH = 1600;                 // virtual portrait stage
  const CAM_Z = 980, FOCAL = 1085, CX = 540, CY = 700;
  let PHOTO_Y = 90;            // set from the photo's size in buildPhoto
  const TEXT_Y = -585;

  // ------------------------------------------------------------------ seeded random
  let seed = 20250102 >>> 0;
  function rand() {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function gauss() {
    let u = 0, v = 0;
    while (u === 0) u = rand();
    v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // ------------------------------------------------------------------ math helpers
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / Math.max(e1 - e0, 1e-6), 0, 1); return t * t * (3 - 2 * t); };
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInCubic = (t) => t * t * t;
  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOutBack = (t, s = 1.35) => { const u = t - 1; return 1 + (s + 1) * u * u * u + s * u * u; };
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
  const norm = (a) => { const l = vlen(a) || 1e-6; return [a[0] / l, a[1] / l, a[2] / l]; };
  const lerp3 = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  const jitter = (c, s) => [c[0] + gauss() * s, c[1] + gauss() * s, c[2] + gauss() * s];

  function basis(n) {
    n = norm(n);
    const up = Math.abs(n[1]) < 0.92 ? [0, 1, 0] : [1, 0, 0];
    const a = norm(cross(up, n));
    const b = cross(n, a);
    return [n, a, b];
  }
  function fibSphere(n) {
    const out = [];
    for (let k = 0; k < n; k++) {
      const kk = k + 0.5, phi = Math.acos(1 - 2 * kk / n), th = kk * 2.399963;
      out.push([Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th)]);
    }
    return out;
  }
  function rotY(a) { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; }
  function rotX(a) { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; }
  function rotZ(a) { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; }
  function mat3mul(A, B) {
    const R = new Array(9);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
      R[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j];
    return R;
  }
  const mv = (M, v) => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];

  // ------------------------------------------------------------------ glyph vocabulary
  const GLYPHS = 'abcdefghijklmnopqrstuvwxyz.*\u00b7\u2665,:;-~=+#%&@$'.split('');
  const TOK = {}; GLYPHS.forEach((g, i) => { TOK[g] = i; });
  const DOT = TOK['\u00b7'], STAR = TOK['*'], HEART = TOK['\u2665'];
  function lettersOf(s, fallback) {
    const out = [];
    for (const ch of (s || '').toLowerCase()) if (TOK[ch] !== undefined && ch >= 'a' && ch <= 'z') out.push(TOK[ch]);
    return out.length ? out : lettersOf(fallback || 'love');
  }
  const streams = {};
  function tokAt(phrase, i) {
    const s = streams[phrase] || (streams[phrase] = lettersOf(phrase));
    return s[((i % s.length) + s.length) % s.length];
  }

  const KEY = norm([-0.44, 0.62, 0.63]), FILL = norm([0.6, 0.2, 0.78]), RIM = norm([0.14, 0.74, -0.65]);
  const PALE = [215, 210, 185];

  // ------------------------------------------------------------------ point store
  // flag: 0 lit one-sided, 1 lit two-sided, 2 unlit. mode: 0 cubic, 1 back, 2 in-out. grp: 0 bouquet, 1 photo/message
  const PTS = [];
  function P(pe, n, ce, te, ta, o) {
    o = o || {};
    const t0 = o.t0 !== undefined ? o.t0 : ta;
    const dur = o.dur !== undefined ? o.dur : 0.9;
    const al = o.al !== undefined ? o.al : 1;
    PTS.push({
      pe, ps: o.ps || pe, n: norm(n), ce, cs: o.cs || ce, te, ts: o.ts !== undefined ? o.ts : te,
      ta, t0, t1: t0 + dur, c0: o.c0 !== undefined ? o.c0 : t0, c1: o.c1 !== undefined ? o.c1 : t0 + dur,
      ae: al, as: o.als !== undefined ? o.als : al, sz: o.sz !== undefined ? o.sz : 1,
      flag: o.flag || 0, mode: o.mode || 0, grp: o.grp || 0,
    });
  }

  // ------------------------------------------------------------------ bouquet geometry
  const DC = [0, 160, -40], DE = [300, 215, 170];
  // [x, y on the mound, radius, bloom order, flower type]
  const HEADS = [
    [6, 0, 128, 0, 'sun'], [-12, 172, 100, 1, 'rose_red'], [-168, 118, 100, 2, 'gerbera_pink'],
    [162, 104, 104, 3, 'sun'], [-248, -28, 96, 4, 'sun'], [224, -34, 82, 5, 'rose_pink'],
    [-142, -140, 84, 6, 'rose_pink'], [132, -146, 98, 7, 'gerbera_orange'], [-90, 218, 78, 8, 'daisy'],
    [95, 212, 78, 8, 'gerbera_purple'], [-95, 95, 58, 9, 'hydrangea'], [100, 100, 56, 9, 'daisy'],
    [-10, -150, 58, 9, 'hydrangea'], [-300, 100, 52, 9, 'gerbera_purple'], [300, 90, 52, 9, 'hydrangea'],
    [260, -160, 50, 9, 'gerbera_pink'],
  ];
  const BLOOM_START = 6.8, BLOOM_STEP = 0.3;
  const Y_BOT = -470, Y_PINCH = -195, Y_TOP = 230;
  const KNOT = [0, Y_PINCH, 74];

  function headFrame(hx, hy) {
    hy *= 0.84;
    const qx = hx / DE[0], qy = hy / DE[1];
    const qz = Math.sqrt(Math.max(1 - qx * qx - qy * qy, 0.04));
    const pos = [DC[0] + hx, DC[1] + hy, DC[2] + qz * DE[2]];
    const grad = norm([qx / DE[0], qy / DE[1], qz / DE[2]]);
    return [pos, norm(add(mul(grad, 0.55), mul([0, 0.1, 1], 0.45)))];
  }
  const HEAD_FRAMES = HEADS.map((h) => headFrame(h[0], h[1]));
  const onDome = (d, s) => [DC[0] + d[0] * DE[0] * s, DC[1] + d[1] * DE[1] * s, DC[2] + d[2] * DE[2] * s];
  function dotDome(p) {
    const d = norm([(p[0] - DC[0]) / DE[0], (p[1] - DC[1]) / DE[1], (p[2] - DC[2]) / DE[2]]);
    return [onDome(d, 1.08), d];
  }
  function behindHeads(p, margin) {
    for (let i = 0; i < HEADS.length; i++) {
      const c = HEAD_FRAMES[i][0], rh = HEADS[i][2] * margin;
      const dx = p[0] - c[0], dy = p[1] - c[1];
      if (dx * dx + dy * dy < rh * rh && p[2] < c[2] + 60) return true;
    }
    return false;
  }
  const dotSweep = (d) => 4.4 + 2.0 * (0.62 * (d[0] + 1) / 2 + 0.38 * (d[1] + 1) / 2) + rand() * 0.25;

  // ---- flower heads: disk flowers (sunflower, gerbera, daisy), roses and hydrangeas.
  // mini=true: small photo-frame flower that grows from its centre instead of the dotted dome.
  const STYLES = {
    sun: { rd: 0.42, petals: 21, width: 0.30, pA: [170, 134, 30], pB: [184, 160, 40], dIn: [58, 32, 14], dOut: [112, 62, 22], ring: [142, 92, 30], tok: 'sunflowerpetalgoldbloom', dtok: 'seedcore', lift: 16 },
    gerbera_pink: { rd: 0.30, petals: 24, width: 0.22, pA: [222, 66, 132], pB: [250, 140, 188], dIn: [70, 45, 20], dOut: [120, 90, 30], ring: [205, 190, 70], tok: 'gerberapink', dtok: 'seed', lift: 8 },
    gerbera_orange: { rd: 0.30, petals: 24, width: 0.22, pA: [238, 104, 24], pB: [255, 170, 70], dIn: [70, 45, 20], dOut: [120, 90, 30], ring: [215, 185, 60], tok: 'gerbera', dtok: 'seed', lift: 8 },
    gerbera_purple: { rd: 0.28, petals: 24, width: 0.22, pA: [128, 66, 196], pB: [192, 140, 242], dIn: [120, 90, 20], dOut: [222, 190, 60], ring: [240, 214, 90], tok: 'violetbloom', dtok: 'seed', lift: 8 },
    daisy: { rd: 0.26, petals: 22, width: 0.20, pA: [208, 208, 204], pB: [236, 236, 230], dIn: [196, 136, 20], dOut: [246, 202, 52], ring: [250, 216, 70], tok: 'daisy', dtok: 'seed', lift: 6 },
  };
  const ROSES = {
    rose_red: { dark: [105, 8, 24], light: [228, 44, 66], tok: 'roseredlove' },
    rose_pink: { dark: [176, 52, 110], light: [250, 128, 180], tok: 'rosepink' },
  };
  const HYDRANGEA = [[92, 128, 236], [140, 108, 232], [118, 170, 246], [176, 128, 236], [200, 150, 240]];

  function flowerPoint(pos, nn, col, tk, tb, u, mini, center, sz, two, al) {
    if (!mini) {
      const [dp, d] = dotDome(pos);
      P(pos, nn, col, tk, dotSweep(d), { ps: dp, t0: tb + u * 0.45 + rand() * 0.12, dur: 0.95, cs: PALE, ts: DOT, al, als: 0.5, sz, flag: two, mode: 1 });
    } else {
      P(pos, nn, col, tk, tb, { ps: center, t0: tb + u * 0.45 + rand() * 0.1, dur: 0.9, al, sz: Math.max(0.6, sz - 0.6), flag: two, mode: 1, grp: 1 });
    }
  }

  function diskFlower(center, nrm, Rh, tb, mini, st) {
    const [n, a, b] = basis(nrm);
    const rd = st.rd * Rh;
    const bul = 9 * Rh / 110;
    const cnt = Math.floor(Math.PI * rd * rd / 19);
    for (let k = 0; k < cnt; k++) {
      const r = rd * Math.sqrt((k + 0.5) / cnt), th = k * 2.399963;
      const radial = add(mul(a, Math.cos(th)), mul(b, Math.sin(th)));
      const pos = add(add(center, mul(radial, r)), mul(n, bul * (1 - (r / rd) ** 2)));
      let col = lerp3(st.dIn, st.dOut, Math.pow(r / rd, 1.6));
      if (r / rd > 0.84) col = st.ring;
      flowerPoint(pos, add(n, mul(radial, 0.6 * r / rd)), jitter(col, 7), tokAt(st.dtok, k), tb + 0.1, 0.3 * r / rd, mini, center, 1, 0, 1);
    }
    let idx = 0;
    for (let layer = 0; layer < 2; layer++) {
      const NP = mini ? Math.round(st.petals * 0.75) : st.petals;
      const L = (Rh - rd * 0.85) * (layer === 0 ? 1 : 0.86);
      const W = st.width * L;
      for (let j = 0; j < NP; j++) {
        const ang = 2 * Math.PI * j / NP + layer * Math.PI / NP + gauss() * 0.05;
        const dv = add(mul(a, Math.cos(ang)), mul(b, Math.sin(ang)));
        const pv = add(mul(a, -Math.sin(ang)), mul(b, Math.cos(ang)));
        const steps = Math.floor(L / 5.2) + 1;
        for (let si = 0; si < steps; si++) {
          const u = steps > 1 ? si / (steps - 1) : 0;
          const half = W * 0.5 * Math.pow(Math.sin(Math.PI * (0.12 + 0.88 * u)), 0.7) * (1 - 0.25 * u);
          const m = Math.max(1, Math.round(2 * half / 5.2) + 1);
          for (let vi = 0; vi < m; vi++) {
            const v = m > 1 ? -half + 2 * half * vi / (m - 1) : 0;
            const pos = add(add(add(center, mul(dv, rd * 0.92 + u * L)), mul(pv, v)), mul(n, (-layer * 3 - st.lift * u * u) * Rh / 100));
            const nn = add(mul(n, Math.cos(0.6 * u)), mul(dv, Math.sin(0.6 * u)));
            let col = lerp3(st.pA, st.pB, u);
            if (layer === 1) col = mul(col, 0.88);
            flowerPoint(pos, nn, jitter(col, 8), tokAt(st.tok, idx++), tb, u, mini, center, 1.6, 1, 0.9);
          }
        }
      }
    }
  }

  function rose(center, nrm, R, tb, mini, pal) {
    const [n, a, b] = basis(nrm);
    const rings = 6;
    let idx = 0;
    for (let j = 0; j <= rings; j++) {
      const f = j / rings;
      const rr = R * (0.12 + 0.88 * f);
      const m = 3 + j;                                  // petals per ring
      const h = R * 0.38 * Math.pow(1 - f, 0.8);        // inner petals sit higher: a cupped bloom
      const span = 2 * Math.PI / m * 1.2;
      for (let p = 0; p < m; p++) {
        const a0 = j * 0.9 + p * 2 * Math.PI / m;
        const steps = Math.max(3, Math.floor(rr * span / 4.6));
        for (let s = 0; s < steps; s++) {
          const ang = a0 + span * s / (steps - 1);
          const sm = Math.sin(Math.PI * s / (steps - 1));
          const radial = add(mul(a, Math.cos(ang)), mul(b, Math.sin(ang)));
          const nq = Math.ceil(R * 0.88 / rings / 3.8) + 1;   // fill the whole petal down to the next ring
          for (let q = 0; q < nq; q++) {                // bright petal rim, shading darker towards the inside
            const r = rr * (1 + 0.06 * sm) - q * 3.8;
            if (r < 1) continue;
            const pos = add(add(center, mul(radial, r)), mul(n, h + R * 0.05 * sm - q * 2.2));
            const col = mul(lerp3(pal.dark, pal.light, 0.35 + 0.65 * f), (1 - 0.42 * q / nq) * (0.85 + 0.15 * sm));
            flowerPoint(pos, add(n, mul(radial, 0.5 + 0.5 * f)), jitter(col, 7), tokAt(pal.tok, idx++), tb, f, mini, center, 1.5, 1, 1);
          }
        }
      }
    }
  }

  function hydrangea(center, nrm, R, tb, mini) {
    const [n, a, b] = basis(nrm);
    const NF = 14;
    let idx = 0;
    for (let k = 0; k < NF; k++) {
      const r = R * 0.78 * Math.sqrt((k + 0.5) / NF), th = k * 2.399963;
      const fc = add(add(add(center, mul(a, r * Math.cos(th))), mul(b, r * Math.sin(th))), mul(n, R * 0.32 * (1 - (r / R) ** 2)));
      const col = HYDRANGEA[k % HYDRANGEA.length];
      const pr = R * 0.15;
      for (let p = 0; p < 4; p++) {
        const pa = th + p * Math.PI / 2;
        const pc = add(fc, add(mul(a, Math.cos(pa) * pr), mul(b, Math.sin(pa) * pr)));
        for (let gx = -pr; gx <= pr; gx += 4.2) {
          for (let gy = -pr; gy <= pr; gy += 4.2) {
            if (gx * gx + gy * gy > pr * pr) continue;
            const pos = add(add(pc, mul(a, gx)), mul(b, gy));
            flowerPoint(pos, n, jitter(mul(col, 0.8 + 0.2 * (1 - (gx * gx + gy * gy) / (pr * pr))), 8), tokAt('hydrangeabloom', idx++), tb, r / R, mini, center, 1.0, 1, 0.92);
          }
        }
      }
      flowerPoint(fc, n, [245, 245, 235], STAR, tb, r / R, mini, center, 0.4, 0, 1);
    }
  }

  function flowerHead(type, center, nrm, R, tb, mini) {
    if (ROSES[type]) return rose(center, nrm, R, tb, mini, ROSES[type]);
    if (type === 'hydrangea') return hydrangea(center, nrm, R, tb, mini);
    return diskFlower(center, nrm, R, tb, mini, STYLES[type] || STYLES.sun);
  }
  const sunflower = (center, nrm, Rh, tb, mini) => flowerHead('sun', center, nrm, Rh, tb, mini);

  function buildDomeFiller() {
    let i = 0;
    for (const d of fibSphere(2600)) {
      if (!(d[2] > -0.25 && d[1] > -0.75)) continue;
      const pos = onDome(d, 0.93);
      if (behindHeads(pos, 0.8)) continue;
      const [dp, dd] = dotDome(pos);
      P(pos, d, jitter([34, 72, 40], 8), tokAt('leafflora', i++), dotSweep(dd), { ps: dp, t0: 6.4 + rand() * 2.6, dur: 0.9, cs: PALE, ts: DOT, al: 0.85, als: 0.5, sz: 0.6 });
    }
  }

  function buildLeaves() {
    const azs = [-150, -128, -108, -92, -76, -60, 60, 76, 92, 108, 128, 150, -30, 30, -8, 12];
    azs.forEach((azDeg, i) => {
      const az = (azDeg + gauss() * 4) * Math.PI / 180;
      const front = Math.abs(azDeg) < 40;
      const R = front ? 170 : 250;
      const base = [DC[0] + Math.sin(az) * R, DC[1] + (front ? -250 : -120) + gauss() * 25, DC[2] + Math.cos(az) * R * 0.6];
      const out = norm([Math.sin(az), front ? -0.2 : -0.55, Math.cos(az) * 0.6]);
      const side = norm(add(cross(out, [0, 0, 1]), [1e-3, 1e-3, 1e-3]));
      const ta = 6.1 + i * 0.09 + rand() * 0.5;
      let k2 = 0;
      const nleaf = 6;
      for (let k = 0; k < nleaf; k++) {
        const s = (k + 1) / nleaf;
        const c0 = add(add(base, mul(out, 115 * s)), mul(side, k % 2 === 0 ? 15 : -15));
        const rad = 15 - 4 * s;
        const ln = norm(add(add(mul([0, 0, 1], 0.8), mul(out, 0.5)), mul(side, k % 2 === 0 ? 0.3 : -0.3)));
        const [, la, lb] = basis(ln);
        for (let gx = -rad; gx <= rad + 0.1; gx += 4.6) {
          for (let gy = -rad; gy <= rad + 0.1; gy += 4.6) {
            if (gx * gx + gy * gy > rad * rad) continue;
            const t = (gx * gx + gy * gy) / (rad * rad);
            P(add(add(c0, mul(la, gx)), mul(lb, gy)), ln, jitter(lerp3([40, 98, 58], [70, 130, 80], t), 7),
              tokAt('leafflora', i * 3 + k2++), ta, { ps: base, dur: 1.0, al: 0.95, sz: 0.9, flag: 1, mode: 1 });
          }
        }
        for (let q = 0; q < 4; q++) {
          P(add(base, mul(out, 115 * (s - 1 / nleaf + (q / 3) / nleaf))), ln, jitter([70, 100, 55], 7),
            tokAt('leafflora', i * 3 + k2++), ta, { ps: base, dur: 1.0, al: 0.95, sz: 0.9, flag: 1, mode: 1 });
        }
      }
    });
  }

  function buildStems() {
    for (let i = 0; i < 18; i++) {
      const a0 = rand() * 2 * Math.PI;
      const p0 = [30 * Math.sin(a0), Y_PINCH + 10, 30 * Math.cos(a0) + 10];
      let d;
      do { d = norm([gauss(), gauss(), gauss()]); } while (!(d[2] > 0.3 && d[1] < -0.2));
      const p1 = onDome(d, 0.9);
      const n = Math.floor(vlen(sub(p1, p0)) / 5);
      for (const w of [-3, 3]) {
        const ta = 6.0 + rand() * 1.2;
        for (let k = 0; k < n; k++) {
          const q = add(lerp3(p0, p1, k / Math.max(n - 1, 1)), [w, 0, 0]);
          P(q, [0, 0, 1], jitter([52, 104, 52], 8), tokAt('stemleaf', i + k), ta, { ps: p0, dur: 0.9, al: 0.9, sz: 0.6 });
        }
      }
    }
  }

  function buildBabysBreath() {
    for (let i = 0; i < 48; i++) {
      let d;
      do { d = norm([gauss(), gauss(), gauss()]); } while (!(d[2] > 0.05 && d[1] > -0.7));
      const c = onDome(d, 1.04);
      const ta = 7.6 + rand() * 1.8;
      for (let k = 0; k < 7; k++) P(jitter(c, 7), d, [236, 236, 228], STAR, ta, { ps: c, dur: 0.6, al: 0.95, sz: 0 });
    }
  }

  function wrapR(th, y) {
    if (y < Y_PINCH) {
      const l = 66 + 46 * Math.pow(clamp((Y_PINCH - y) / (Y_PINCH - Y_BOT), 0, 1), 1.4);
      return l * (1 + 0.08 * Math.sin(14 * th));
    }
    const s = clamp((y - Y_PINCH) / (Y_TOP - Y_PINCH), 0, 1);
    return (62 + 380 * Math.pow(s, 0.85)) * (1 + 0.075 * Math.sin(9 * th + 0.3) * Math.min(1, s * 4));
  }
  const wrapRim = (th) => -190 + 410 * Math.pow((1 - Math.cos(th)) / 2, 0.75) + 6 * Math.sin(23 * th);
  function wrapPoint(th, y) {
    const r = wrapR(th, y);
    const s = clamp((y - Y_PINCH) / (Y_TOP - Y_PINCH), 0, 1);
    return [r * Math.sin(th), y, r * Math.cos(th) * (1 - 0.7 * s) - 120 * s];
  }

  function buildWrapper() {
    let ri = 0;
    for (let y = Y_BOT; y < Y_TOP; y += 6.4, ri++) {
      let rmean = 0;
      for (let k = 0; k < 64; k++) rmean += wrapR(2 * Math.PI * k / 63, y) / 64;
      const cnt = Math.max(24, Math.floor(2 * Math.PI * rmean / 6.8));
      const hnorm = (y - Y_BOT) / (Y_TOP - Y_BOT);
      let ci = 0;
      for (let k = 0; k < cnt; k++) {
        const th = 2 * Math.PI * k / cnt + (ri % 2) * (Math.PI / cnt);
        if (y > wrapRim(th)) continue;
        const p = wrapPoint(th, y);
        const ex = p[0] / (DE[0] * 0.97), ey = (p[1] - DC[1]) / (DE[1] * 1.02);
        if (ex * ex + ey * ey < 1 || behindHeads(p, 1.0)) continue;
        const e = 1e-2;
        const pt = mul(sub(wrapPoint(th + e, y), wrapPoint(th - e, y)), 1 / (2 * e));
        const py = mul(sub(wrapPoint(th, y + 1), wrapPoint(th, y - 1)), 0.5);
        const cr = cross(pt, py);
        const nn = norm(add(cr, mul([0, 0.35, 0.25], vlen(cr))));
        const fold = y >= Y_PINCH ? Math.sin(9 * th + 0.3) : Math.sin(14 * th);
        const col = jitter(mul([206, 174, 124], 0.86 + 0.14 * fold), 9);
        const ta = 2.6 + 2.2 * hnorm + rand() * 0.12;
        const flat = y >= Y_PINCH ? [p[0] * 1.75, p[1] * 0.25 - 135, p[2] * 1.75] : [p[0], p[1] - 35, p[2]];
        P(p, nn, col, tokAt('paperwrap', ri * 3 + ci++), ta, { ps: flat, dur: 1.1, al: 1, sz: 0.8, flag: 1 });
      }
    }
  }

  function ribbonStrip(path, wdir, width, step) {
    step = step || 5;
    const seg = [], arc = [0];
    for (let i = 0; i < path.length - 1; i++) { seg.push(vlen(sub(path[i + 1], path[i]))); arc.push(arc[i] + seg[i]); }
    const total = arc[arc.length - 1], out = [];
    let i = 0;
    for (let s = 0; s < total; s += step) {
      while (i < path.length - 2 && arc[i + 1] <= s) i++;
      const f = (s - arc[i]) / Math.max(seg[i], 1e-6);
      const c = lerp3(path[i], path[i + 1], f);
      const tang = norm(sub(path[i + 1], path[i]));
      let w = lerp3(wdir[i], wdir[i + 1], f);
      w = norm(sub(w, mul(tang, dot(w, tang))));
      const wd = Array.isArray(width) ? width[i] + (width[i + 1] - width[i]) * f : width;
      const nrm = norm(cross(tang, w));
      for (let v = -wd / 2; v <= wd / 2 + 0.1; v += step) out.push({ p: add(c, mul(w, v)), n: nrm, par: s / total });
    }
    return out;
  }

  function buildRibbon() {
    const orange = [222, 138, 46];
    let k = 0;
    const band = [], bw = [];
    for (let i = 0; i < 80; i++) { const th = 2 * Math.PI * i / 79; band.push([69 * Math.sin(th), Y_PINCH, 69 * Math.cos(th)]); bw.push([0, 1, 0]); }
    for (const q of ribbonStrip(band, bw, 30)) {
      if (q.p[2] <= -10) continue;
      P(q.p, q.n, jitter(orange, 8), tokAt('ribbon', k++), 8.3 + q.par * 0.4, { ps: [q.p[0] * 1.6, q.p[1], q.p[2] * 1.6], dur: 0.7, sz: 1.2, flag: 1 });
    }
    for (const side of [-1, 1]) {
      const lc = add(KNOT, [side * 70, 30, 4]);
      const R = rotZ(side * 0.5);
      const path = [], wv = [];
      for (let i = 0; i < 90; i++) {
        const phi = 2 * Math.PI * i / 89;
        const loc = mv(R, [-side * 72 * Math.cos(phi), 46 * Math.sin(phi), 14 * Math.sin(phi)]);
        const p = add(lc, loc);
        path.push(p);
        wv.push(norm(add(mul(norm(loc), 0.9), [0, 0, 0.45])));
      }
      for (const q of ribbonStrip(path, wv, 36)) {
        P(q.p, q.n, jitter(orange, 8), tokAt('ribbon', k++), 8.55 + q.par * 0.9, { ps: jitter(KNOT, 10), dur: 0.6, sz: 1.6, flag: 1 });
      }
      const p0 = add(KNOT, [side * 6, -6, 4]), p1 = [side * 40, -300, 100], p2 = [side * 84, -452, 70];
      const tpath = [], twv = [], twd = [];
      for (let i = 0; i < 60; i++) {
        const u = i / 59;
        const p = add(add(mul(p0, (1 - u) * (1 - u)), mul(p1, 2 * (1 - u) * u)), mul(p2, u * u));
        p[0] += 7 * Math.sin(u * 7 + side);
        tpath.push(p); twv.push([1, 0, 0.25]); twd.push(34 + 20 * u);
      }
      for (const q of ribbonStrip(tpath, twv, twd)) {
        P(q.p, q.n, jitter(mul(orange, 0.95), 8), tokAt('ribbon', 2 + k++), 8.8 + q.par * 0.9, { ps: jitter(KNOT, 10), dur: 0.6, sz: 1.6, flag: 1 });
      }
    }
    for (const d of fibSphere(160)) {
      if (d[2] <= -0.2) continue;
      const p = [KNOT[0] + d[0] * 20, KNOT[1] + d[1] * 17, KNOT[2] + 10 + d[2] * 11];
      P(p, d, mul(orange, 0.92), tokAt('ribbon', k++), 8.5, { dur: 0.4, sz: 1.2, al: 0.88 });
    }
  }

  function buildBouquet() {
    buildWrapper();
    buildDomeFiller();
    buildLeaves();
    HEADS.forEach((h, i) => flowerHead(h[4], HEAD_FRAMES[i][0], HEAD_FRAMES[i][1], h[2], BLOOM_START + h[3] * BLOOM_STEP, false));
    buildStems();
    buildBabysBreath();
    buildRibbon();
  }

  // ------------------------------------------------------------------ photo (built at load from config.photo)
  // Colour ASCII art: each character is chosen by the brightness of its spot in the photo
  // (light-on-dark ramp) and tinted with the photo's colour. This needs the browser to let the
  // page read the photo's pixels (true on GitHub Pages / any web server). When the page is opened
  // straight from disk (file://) that is blocked, so it falls back to name letters whose colours
  // are painted in by canvas compositing.
  let PHOTO = null;      // {img, w, h, sx, sy, sw, sh, ascii}
  let PHOTO_COUNT = 0;
  const VC = [0, 150, -20];                       // whirlpool centre
  const RAMP = '.,:;-~=+*o%#&$@'.split('').map((c) => TOK[c]);   // light -> dense

  function buildPhoto(img, lowQuality) {
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const asp = iw / ih, a = clamp(asp, 0.72, 1.3);
    let w = 860, h = w / a;
    if (h > 880) { h = 880; w = h * a; }
    PHOTO_Y = 533 - h / 2;
    const cols = Math.round(Math.min(lowQuality ? 124 : 150, w / 4.6));
    const spx = w / cols, spy = spx * 1.55;
    const rows = Math.round(h / spy);
    let sx = 0, sy = 0, sw = iw, sh = ih;
    if (asp > a) { sw = ih * a; sx = (iw - sw) / 2; } else if (asp < a) { sh = iw / a; sy = (ih - sh) * 0.35; }

    let px = null;
    try {
      const cv = document.createElement('canvas');
      cv.width = cols; cv.height = rows;
      const cx = cv.getContext('2d', { willReadFrequently: true });
      cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high';
      cx.drawImage(img, sx, sy, sw, sh, 0, 0, cols, rows);
      px = cx.getImageData(0, 0, cols, rows).data;
    } catch (e) { px = null; }
    const ascii = !!px;

    // luminance -> auto-levels (2%..98%) -> unsharp mask -> gamma
    let Ladj = null;
    if (ascii) {
      const n = cols * rows, L = new Float32Array(n);
      for (let k = 0; k < n; k++) L[k] = (0.299 * px[k * 4] + 0.587 * px[k * 4 + 1] + 0.114 * px[k * 4 + 2]) / 255;
      const sorted = Float32Array.from(L).sort();
      const lo = sorted[Math.floor(n * 0.02)], hi = sorted[Math.floor(n * 0.98)];
      const span = Math.max(hi - lo, 0.05);
      const Ln = L.map((v) => clamp((v - lo) / span, 0, 1));
      Ladj = new Float32Array(n);
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          let s = 0, c = 0;
          for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            const jj = j + dj, ii = i + di;
            if (jj >= 0 && jj < rows && ii >= 0 && ii < cols) { s += Ln[jj * cols + ii]; c++; }
          }
          const k = j * cols + i;
          Ladj[k] = Math.pow(clamp(Ln[k] + 0.9 * (Ln[k] - s / c), 0, 1), 0.85);
        }
      }
    }

    const fontV = (spx * 1.13) / 0.64 * 0.98;      // glyph width ~= column spacing
    const szCrisp = fontV - 7 - 0.2;
    const start = PTS.length;
    for (let j = 0; j < rows; j++) {
      const rowFrac = j / Math.max(rows - 1, 1);
      for (let i = 0; i < cols; i++) {
        const u = (i + 0.5) / cols * 2 - 1, v = (j + 0.5) / rows * 2 - 1;
        const r2 = u * u + v * v;
        if (r2 > 1 - 0.06 * rand()) continue;
        const k = j * cols + i;
        let te, ce, cs, al = 1;
        if (ascii) {
          const Lv = Ladj[k];
          if (Lv < 0.04) continue;                          // black stays empty, like real ASCII art
          // density follows brightness, but mid-tones stay fairly dense so colours read clearly
          te = RAMP[Math.min(RAMP.length - 1, Math.floor((0.3 + 0.7 * Math.sqrt(Lv)) * (RAMP.length - 1) + 0.5))];
          let r = px[k * 4] / 255, g = px[k * 4 + 1] / 255, b = px[k * 4 + 2] / 255;
          const m = (r + g + b) / 3;                        // saturation + brightness boost
          r = m + (r - m) * 1.25; g = m + (g - m) * 1.25; b = m + (b - m) * 1.25;
          const boost = 1.05 + 0.25 * Lv;
          ce = [255 * clamp(Math.pow(Math.max(r, 0), 0.75) * boost + 0.04, 0, 1),
                255 * clamp(Math.pow(Math.max(g, 0), 0.75) * boost + 0.04, 0, 1),
                255 * clamp(Math.pow(Math.max(b, 0), 0.75) * boost + 0.04, 0, 1)];
          cs = mul([255, 214, 130], 0.45 + 0.55 * Lv);      // gold ASCII before the colour scan
        } else {
          te = RAMP[RAMP.length - 1 - ((i + j) % 4)];   // dense characters so the painted colours read well
          ce = [255, 255, 255]; cs = [232, 214, 168];
        }
        if (r2 > 0.82) al = Math.max(0.35, 1 - (r2 - 0.82) * 3.5);
        const pos = [u * w / 2, PHOTO_Y - v * h / 2, 20];
        const rr = Math.min(1, Math.sqrt(r2));
        let d = norm([gauss(), gauss(), gauss() * 0.45]);
        const R = 380 + rand() * 700;
        const ex = [VC[0] + d[0] * R, VC[1] + d[1] * R * 0.9, Math.min(VC[2] + d[2] * R, 420)];
        PTS.push({
          kind: 1, pe: pos, ps: pos, pm: ex, n: [0, 0, 1], ce, cs, te, ts: DOT,
          ta: T_SWIRL + 0.8 + rand() * 0.6,              // appears in the whirlpool
          t0: T_NOVA + rand() * 0.08,                     // supernova: flies outward
          t1: T_ASM + rr * 1.5 + rand() * 0.25, fd: 1.3,  // flies back and locks in, centre first
          c0: 0, c1: 1, ae: al, as: al, sz: szCrisp, flag: 2, mode: 0, grp: 1,
          vr: 12 + Math.sqrt(rand()) * 160, vph: rand() * 2 * Math.PI,
          u, v,
        });
      }
    }
    PHOTO_COUNT = PTS.length - start;
    // gold letter frame, drawn around clockwise from the top
    const rx = w / 2 + 16, ry = h / 2 + 16;
    let k = 0;
    for (const off of [0, 7]) {
      const n = Math.floor(2 * Math.PI * Math.sqrt((rx * rx + ry * ry) / 2) / 6);
      for (let i = 0; i < n; i++) {
        const ang = 2 * Math.PI * i / n;
        const p = [(rx + off) * Math.cos(ang), PHOTO_Y + (ry + off) * Math.sin(ang), 20];
        const frac = ((Math.PI / 2 - ang) / (2 * Math.PI) + 1) % 1;
        P(p, [0, 0, 1], jitter([238, 196, 82], 10), tokAt('happybirthday', k++), T_RING + frac * 1.2,
          { ps: [p[0] * 1.15, PHOTO_Y + (p[1] - PHOTO_Y) * 1.15, 60], dur: 0.7, mode: 1, al: 0.95, sz: 1.2, flag: 2, grp: 1 });
      }
    }
    // small sunflowers blooming on the frame
    [[225, 50], [-45, 46], [135, 38], [300, 34], [20, 30]].forEach(([deg, R], i) => {
      const ang = deg * Math.PI / 180;
      const c = [rx * Math.cos(ang), PHOTO_Y + ry * Math.sin(ang), 45];
      flowerHead(['sun', 'rose_red', 'gerbera_pink', 'daisy', 'gerbera_purple'][i], c, [Math.cos(ang) * 0.25, 0.1 + Math.sin(ang) * 0.25, 1], R, T_RING + 0.5 + i * 0.3, true);
    });
    PHOTO = { img, w, h, sx, sy, sw, sh, ascii };
  }

  // ------------------------------------------------------------------ message (rasterised text -> gold letters)
  function buildMessage(lowQuality, hasPhoto) {
    const cw = 940, ch = 400;
    const cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    const c = cv.getContext('2d', { willReadFrequently: true });
    const family = '"Dancing Script", "Segoe Script", "Brush Script MT", Georgia, serif';
    function fitFont(text, maxPx) {
      let px = maxPx;
      c.font = `700 ${px}px ${family}`;
      const wd = c.measureText(text).width;
      if (wd > cw - 30) px = Math.floor(px * (cw - 30) / wd);
      c.font = `700 ${px}px ${family}`;
    }
    c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
    fitFont(CFG.greeting, 118); c.fillText(CFG.greeting, cw / 2, 105);
    fitFont(CFG.name, 150); c.fillText(CFG.name, cw / 2, 285);
    const data = c.getImageData(0, 0, cw, ch).data;
    const step = lowQuality ? 4.6 : 3.8;
    const ty = hasPhoto ? TEXT_Y : -640;
    const sc = hasPhoto ? 0.85 : 0.75;
    let k = 0;
    const letters = lettersOf(CFG.greeting + CFG.name);
    for (let y = 0; y < ch; y += step) {
      for (let x = 0; x < cw; x += step) {
        const xi = Math.min(cw - 1, Math.floor(x + rand() * 1.2)), yi = Math.min(ch - 1, Math.floor(y + rand() * 1.2));
        if (!(data[(yi * cw + xi) * 4 + 3] >= 110)) continue;
        const line = y < 200 ? 0 : 1;
        const f = line === 0 ? y / 200 : (y - 200) / 200;
        const col = line === 0 ? lerp3([255, 236, 160], [240, 170, 72], f) : lerp3([255, 226, 128], [238, 142, 62], f);
        const pos = [(x - cw / 2) * sc, ty - (y - ch / 2) * sc, 10];
        const t0 = T_TEXT + line * 1.3 + (x / cw) * 1.4 + rand() * 0.15;
        P(pos, [0, 0, 1], col, letters[k++ % letters.length], t0, {
          ps: [pos[0] + gauss() * 30, pos[1] - 70 + gauss() * 30, 80], dur: 0.9, mode: 1,
          cs: [255, 252, 225], ts: STAR, al: 1, als: 0.9, sz: 0.2, flag: 2, grp: 1,
        });
      }
    }
  }

  // ------------------------------------------------------------------ butterfly
  function ellipseVal(u, v, cu, cv, ax, ay, rot) {
    const c = Math.cos(rot), s = Math.sin(rot), du = u - cu, dv = v - cv;
    const x = du * c + dv * s, y = -du * s + dv * c;
    return (x / ax) ** 2 + (y / ay) ** 2;
  }
  const BF = (function () {
    const U = [], V = [], col = [], tok = [];
    let k = 0;
    for (let v = -44; v < 54; v += 3.1) {
      for (let u = 2; u < 74; u += 3.1) {
        const e = Math.min(ellipseVal(u, v, 31, 18, 37, 21, 30 * Math.PI / 180), ellipseVal(u, v, 22, -15, 25, 20, -35 * Math.PI / 180));
        if (e > 1) continue;
        let c = mul([64, 182, 186], 0.7 + 0.3 * clamp(u / 55, 0, 1));
        if (Math.abs(Math.sin(Math.atan2(v, u) * 7)) < 0.16) c = mul(c, 0.62);
        if (u < 9) c = [28, 86, 96];
        if (e > 0.7) c = [226, 196, 72];
        U.push(u); V.push(v); col.push(c); tok.push(tokAt('morphowingfly', k++));
      }
    }
    const body = [];
    for (let v = -30; v < 28; v += 3) body.push([0, v]);
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) body.push([s * (2 + i * 3), 28 + i * 4.2]);
    return { U, V, col, tok, body };
  })();
  const BF_SCALE = 1.2;
  const BF_KEYS = [
    [0, -560, 560, 60], [1, -150, 455, 90], [2, 170, 330, 70], [3, 270, 420, 40], [4.2, -160, 430, 60],
    [5.5, -310, 330, 110], [7, -180, 400, 90], [8.5, -90, 430, 60], [10, 120, 420, 60], [11.4, 240, 340, 70],
    [12.6, -340, 430, 120], [13.8, 360, 420, 120], [15.0, -60, 600, 100], [16.5, -380, 420, 90], [18.2, -380, 200, 100],
    [20, -120, 600, 80], [21.8, 330, 560, 80], [24, 360, 540, 80], [60, 362, 536, 80],
  ];
  function bfPos(t) {
    const k = BF_KEYS;
    t = clamp(t, k[0][0], k[k.length - 1][0] - 1e-4);
    let i = 0;
    while (i < k.length - 2 && k[i + 1][0] <= t) i++;
    const p0 = k[Math.max(i - 1, 0)], p1 = k[i], p2 = k[i + 1], p3 = k[Math.min(i + 2, k.length - 1)];
    const f = (t - p1[0]) / (p2[0] - p1[0]), f2 = f * f, f3 = f2 * f;
    const out = [0, 0, 0];
    for (let d = 0; d < 3; d++) {
      const a0 = p0[d + 1], a1 = p1[d + 1], a2 = p2[d + 1], a3 = p3[d + 1];
      out[d] = 0.5 * (2 * a1 + (-a0 + a2) * f + (2 * a0 - 5 * a1 + 4 * a2 - a3) * f2 + (-a0 + 3 * a1 - 3 * a2 + a3) * f3);
    }
    out[1] += 9 * Math.sin(t * 2.3);
    return out;
  }

  // ------------------------------------------------------------------ comets (intro)
  const COMETS = [
    { ts: 0.5, te: 3.9, phi0: -2.5, rho0: 470, turns: 0.85, lift: -40 },
    { ts: 1.4, te: 4.4, phi0: -1.0, rho0: 420, turns: 0.8, lift: 30 },
  ];
  function cometHead(c, tt) {
    const p = clamp((tt - c.ts) / (c.te - c.ts), 0, 1);
    const phi = c.phi0 + 2 * Math.PI * c.turns * p;
    const rho = c.rho0 * Math.pow(1 - p, 0.8) + 25;
    return [rho * Math.cos(phi), 40 + rho * Math.sin(phi) * 0.78 + c.lift * (1 - p), 90 * Math.sin(phi * 0.5)];
  }

  // ------------------------------------------------------------------ ambient words (2D)
  const FLOAT_WORDS = ['sunflower', 'gold', 'bloom', 'seed', 'paper', 'wrap', 'ribbon', 'leaf', 'flora', 'petal', 'fly', 'wing', 'morpho'];
  const WORDS = [];
  for (let i = 0; i < 46; i++) {
    const w = FLOAT_WORDS[Math.floor(rand() * FLOAT_WORDS.length)];
    WORDS.push({
      x: -560 + rand() * 1120, y: -560 + rand() * 1160, z: -320 + rand() * 480, w,
      ph: rand() * 6.283, a: 0.25 + rand() * 0.45, gold: w === 'gold' || w === 'sunflower',
    });
  }
  const STARS = [];
  for (let i = 0; i < 260; i++) STARS.push({ x: rand(), y: rand(), ph: rand() * 6.283, s: 0.6 + rand() * 0.9 });

  // ================================================================== rendering setup
  const bg = document.getElementById('bg'), ph = document.getElementById('ph');
  const glc = document.getElementById('gl'), fx = document.getElementById('fx');
  const bctx = bg.getContext('2d'), pctx = ph.getContext('2d'), fctx = fx.getContext('2d');
  const photoGlCanvas = document.createElement('canvas');   // offscreen: white photo letters, tinted by compositing

  const lowQuality = (navigator.hardwareConcurrency || 4) <= 4 || Math.min(screen.width, screen.height) < 360;
  let dpr = Math.min(window.devicePixelRatio || 1, lowQuality ? 2 : 2.5);
  let W = 0, H = 0, S = 1, OX = 0, OY = 0;

  // glyph atlas 512x512, 8x8 cells of 64 px
  const CELL = 64;
  const atlas = document.createElement('canvas');
  atlas.width = atlas.height = 512;
  (function () {
    const a = atlas.getContext('2d');
    a.fillStyle = '#fff'; a.textAlign = 'center'; a.textBaseline = 'middle';
    GLYPHS.forEach((g, i) => {
      const cx = (i % 8) * CELL + CELL / 2, cy = Math.floor(i / 8) * CELL + CELL / 2;
      if (g === '\u00b7') { a.beginPath(); a.arc(cx, cy, 7, 0, 7); a.fill(); return; }
      if (g === '\u2665') {   // heart drawn as a path (no font/emoji dependency)
        a.save(); a.translate(cx, cy + 2); a.scale(1.15, 1.15);
        a.beginPath(); a.moveTo(0, 14);
        a.bezierCurveTo(-26, -4, -14, -24, 0, -10);
        a.bezierCurveTo(14, -24, 26, -4, 0, 14);
        a.fill(); a.restore(); return;
      }
      a.font = 'bold 44px "DejaVu Sans Mono", Menlo, Consolas, "Courier New", monospace';
      a.fillText(g, cx, cy + 2);
    });
  })();

  const VS = `
    precision highp float;
    attribute vec2 aPos; attribute float aSize; attribute vec4 aCol; attribute float aTok;
    uniform vec2 uRes; uniform vec4 uRip[8]; uniform float uDpr; uniform float uHalo;
    varying vec4 vCol; varying vec2 vCell;
    void main() {
      vec2 p = aPos; float boost = 0.0;
      for (int i = 0; i < 8; i++) {
        vec4 r = uRip[i];
        if (r.w > 0.5) {
          vec2 d = p - r.xy; float L = length(d) + 0.001;
          float front = r.z * 430.0 * uDpr;
          float w = exp(-pow((L - front) / (42.0 * uDpr), 2.0)) * exp(-r.z * 1.4);
          p += d / L * w * 14.0 * uDpr; boost += w;
        }
      }
      gl_Position = vec4(p.x / uRes.x * 2.0 - 1.0, 1.0 - p.y / uRes.y * 2.0, 0.0, 1.0);
      gl_PointSize = uHalo > 0.5 ? aSize * 3.2 : aSize * 1.55;
      vCol = vec4(min(aCol.rgb * (1.0 + boost * 0.9), vec3(1.0)), aCol.a);
      vCell = vec2(mod(aTok, 8.0), floor(aTok / 8.0 + 0.001));
    }`;
  const FS = `
    precision highp float;
    uniform sampler2D uTex; uniform float uHalo;
    varying vec4 vCol; varying vec2 vCell;
    void main() {
      if (uHalo > 0.5) {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float g = exp(-r * r * 4.0) * 0.11 * vCol.a;
        gl_FragColor = vec4(vCol.rgb * g, 0.0);
        return;
      }
      float m = texture2D(uTex, (vCell + gl_PointCoord) / 8.0).a;
      float a = m * vCol.a;
      if (a < 0.02) discard;
      gl_FragColor = vec4(vCol.rgb * a, a);
    }`;

  function makeRenderer(canvas, preserve) {
    const opts = { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: preserve };
    const gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
    if (!gl) return null;
    function shader(type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    }
    const prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const loc = {};
    ['aPos', 'aSize', 'aCol', 'aTok'].forEach((k) => { loc[k] = gl.getAttribLocation(prog, k); });
    ['uRes', 'uRip', 'uDpr', 'uHalo', 'uTex'].forEach((k) => { loc[k] = gl.getUniformLocation(prog, k); });
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.uniform1i(loc.uTex, 0);
    const vbo = gl.createBuffer();
    gl.enable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    function bind(strideMul) {
      const st = FPV * 4 * strideMul;
      gl.enableVertexAttribArray(loc.aPos); gl.vertexAttribPointer(loc.aPos, 2, gl.FLOAT, false, st, 0);
      gl.enableVertexAttribArray(loc.aSize); gl.vertexAttribPointer(loc.aSize, 1, gl.FLOAT, false, st, 8);
      gl.enableVertexAttribArray(loc.aCol); gl.vertexAttribPointer(loc.aCol, 4, gl.FLOAT, false, st, 12);
      gl.enableVertexAttribArray(loc.aTok); gl.vertexAttribPointer(loc.aTok, 1, gl.FLOAT, false, st, 28);
    }
    return {
      canvas,
      draw(target, ripU, halo) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (!target || !target.n) return;
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, target.vtx.subarray(0, target.n * FPV), gl.STREAM_DRAW);
        gl.uniform2f(loc.uRes, canvas.width, canvas.height);
        gl.uniform4fv(loc.uRip, ripU);
        gl.uniform1f(loc.uDpr, dpr);
        bind(1);
        gl.uniform1f(loc.uHalo, 0);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.drawArrays(gl.POINTS, 0, target.n);
        if (halo) {   // soft glow on every 3rd point (additive)
          bind(3);
          gl.uniform1f(loc.uHalo, 1);
          gl.blendFunc(gl.ONE, gl.ONE);
          gl.drawArrays(gl.POINTS, 0, Math.floor(target.n / 3));
        }
      },
    };
  }

  const FPV = 8;   // floats per vertex: x y size r g b a tok
  const mainR = makeRenderer(glc, DEBUG_T !== null);
  if (!mainR) { errBox.textContent = 'WebGL is not available on this device.'; return; }
  const photoR = makeRenderer(photoGlCanvas, true);

  function resize() {
    W = window.innerWidth; H = window.innerHeight;
    S = Math.min(W / VW, H / VH);
    OX = (W - VW * S) / 2; OY = (H - VH * S) / 2;
    for (const c of [bg, ph, glc, fx, photoGlCanvas]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  }

  // ------------------------------------------------------------------ packed point arrays + draw targets
  let N = 0, BOUQUET_N = 0;
  let A = null;
  const MAX_DYN = 9000;
  const NBUCK = 1024;
  function makeTarget(cap) {
    return { tmp: new Float32Array(cap * FPV), vtx: new Float32Array(cap * FPV), zkey: new Uint16Array(cap), order: new Uint32Array(cap), n: 0, cap };
  }
  let MAIN = null, PHOTO_T = null;
  const counts = new Uint32Array(NBUCK + 1);

  function pack() {
    N = PTS.length;
    const f = (k) => new Float32Array(N * k);
    A = { pe: f(3), ps: f(3), pm: f(3), n: f(3), ce: f(3), cs: f(3), te: f(1), ts: f(1), ta: f(1), t0: f(1), t1: f(1),
      c0: f(1), c1: f(1), ae: f(1), as: f(1), sz: f(1), flag: new Uint8Array(N), mode: new Uint8Array(N),
      grp: new Uint8Array(N), kind: new Uint8Array(N), tx: f(1), vr: f(1), vph: f(1), fd: f(1), pu: f(1), pv: f(1) };
    for (let i = 0; i < N; i++) {
      const p = PTS[i];
      for (let d = 0; d < 3; d++) {
        A.pe[i * 3 + d] = p.pe[d]; A.ps[i * 3 + d] = p.ps[d]; A.n[i * 3 + d] = p.n[d];
        A.ce[i * 3 + d] = p.ce[d] / 255; A.cs[i * 3 + d] = p.cs[d] / 255;
        if (p.pm) A.pm[i * 3 + d] = p.pm[d];
      }
      A.te[i] = p.te; A.ts[i] = p.ts; A.ta[i] = p.ta; A.t0[i] = p.t0; A.t1[i] = p.t1;
      A.c0[i] = p.c0; A.c1[i] = p.c1; A.ae[i] = p.ae; A.as[i] = p.as; A.sz[i] = p.sz;
      A.flag[i] = p.flag; A.mode[i] = p.mode; A.grp[i] = p.grp; A.kind[i] = p.kind || 0;
      A.vr[i] = p.vr || 0; A.vph[i] = p.vph || 0; A.fd[i] = p.fd || 0; A.pu[i] = p.u || 0; A.pv[i] = p.v || 0;
      if (p.grp === 0) {
        const dist = vlen(sub(p.pe, VC));
        A.tx[i] = T_SWIRL + rand() * 0.3 + clamp(1 - dist / 500, 0, 1) * 0.25;
      }
    }
    MAIN = makeTarget(N + MAX_DYN);
    PHOTO_T = makeTarget(Math.max(1, PHOTO_COUNT));
  }

  // ------------------------------------------------------------------ per-frame evaluation
  let projS = 1;
  function emit(T, x, y, z, r, g, b, a, tok, sz, crisp) {
    if (a < 0.05 || T.n >= T.cap) return;
    const d = Math.max(CAM_Z - z, 60), sc = FOCAL / d;
    let sxp = (OX + (CX + x * sc) * S) * dpr, syp = (OY + (CY - y * sc) * S) * dpr;
    if (crisp) { sxp = Math.round(sxp); syp = Math.round(syp); }
    if (sxp < -40 || syp < -40 || sxp > bg.width + 40 || syp > bg.height + 40) return;
    const o = T.n * FPV, tmp = T.tmp;
    tmp[o] = sxp; tmp[o + 1] = syp; tmp[o + 2] = (7 + clamp(sz + (sc - 1.1) * 7, 0, 16)) * projS;
    tmp[o + 3] = r; tmp[o + 4] = g; tmp[o + 5] = b; tmp[o + 6] = a > 1 ? 1 : a; tmp[o + 7] = tok;
    T.zkey[T.n] = clamp(Math.floor((z + 800) / 1400 * (NBUCK - 1)), 0, NBUCK - 1);
    T.n++;
  }
  function sortTarget(T) {
    counts.fill(0);
    const n = T.n, zk = T.zkey, ord = T.order, tmp = T.tmp, vtx = T.vtx;
    for (let i = 0; i < n; i++) counts[zk[i] + 1]++;
    for (let b = 1; b <= NBUCK; b++) counts[b] += counts[b - 1];
    for (let i = 0; i < n; i++) ord[counts[zk[i]]++] = i;
    for (let k = 0; k < n; k++) {
      const s = ord[k] * FPV, d = k * FPV;
      for (let q = 0; q < FPV; q++) vtx[d + q] = tmp[s + q];
    }
  }

  function shade(nx, ny, nz, flag) {
    const back = nz < 0;
    if (back && flag === 1) { nx = -nx; ny = -ny; nz = -nz; }
    const k = Math.max(0, nx * KEY[0] + ny * KEY[1] + nz * KEY[2]);
    const f = Math.max(0, nx * FILL[0] + ny * FILL[1] + nz * FILL[2]);
    const r = Math.max(0, nx * RIM[0] + ny * RIM[1] + nz * RIM[2]) * (1 - Math.abs(nz));
    let s = 0.36 + 0.72 * k + 0.22 * f + 0.35 * r;
    if (back) s *= flag === 0 ? 0.5 : 0.85;
    return Math.min(s, 1.12);
  }

  let hasPhoto = false;
  let yaw1 = 0;
  let RP = [1, 0, 0, 0, 1, 0, 0, 0, 1];

  function evaluate(t) {
    MAIN.n = 0; PHOTO_T.n = 0;
    projS = S * dpr;
    const yaw0 = -0.06 + 0.17 * Math.sin(2 * Math.PI * t / 11);
    const R0 = mat3mul(rotX(0.07), rotY(yaw0));
    yaw1 = 0;   // the photo stays still once settled so the ASCII grid is crisp
    const swing = 1 - easeOutCubic(clamp((t - T_ASM) / (T_SETTLE - T_ASM), 0, 1));
    RP = mat3mul(rotX(0.45 * swing), rotY(1.25 * swing));
    const R1 = rotY(yaw1);
    const pe = A.pe, ps = A.ps, nn = A.n, ce = A.ce, cs = A.cs, pm = A.pm;
    for (let i = 0; i < N; i++) {
      const ta = A.ta[i];
      if (t < ta) continue;
      const i3 = i * 3;

      if (A.kind[i] === 1) {
        // ---- photo character: whirlpool -> supernova burst -> flies back and locks into the photo
        const vrr = A.vr[i];
        const va = A.vph[i] + (t - T_SWIRL) * 3.0 * (1 + 60 / (vrr + 20));
        const vrad = vrr * (0.35 + 0.65 * smoothstep(ta, ta + 0.8, t)) * (1 - 0.95 * smoothstep(T_NOVA - 0.8, T_NOVA, t));
        let x = VC[0] + vrad * Math.cos(va), y = VC[1] + vrad * Math.sin(va) * 0.85, z = VC[2] + 40;
        let r = 1, g = 0.84, b = 0.47, tok = DOT, sz = 0.7;
        let al = 0.85 * smoothstep(ta, ta + 0.4, t);
        const own = PHOTO.ascii ? [ce[i3], ce[i3 + 1], ce[i3 + 2]] : [1, 0.86, 0.55];
        const e = clamp((t - A.t0[i]) / 1.0, 0, 1);
        if (e > 0) {
          const me = easeOutCubic(e), drift = 1 + 0.06 * Math.max(0, t - A.t0[i] - 1);
          x = VC[0] + (pm[i3] - VC[0]) * me * drift; y = VC[1] + (pm[i3 + 1] - VC[1]) * me * drift; z = VC[2] + (pm[i3 + 2] - VC[2]) * me;
          const hot = 1 - smoothstep(0, 0.6, e);          // white-hot at the flash, then its own colour
          r = own[0] + (1 - own[0]) * hot; g = own[1] + (1 - own[1]) * hot; b = own[2] + (1 - own[2]) * hot;
          tok = A.te[i]; sz = A.sz[i] + 2.2; al = 1;
        }
        // the photo plane swings round to face the viewer
        const tx0 = pe[i3], ty0 = pe[i3 + 1] - PHOTO_Y, tz0 = pe[i3 + 2];
        const TX = RP[0] * tx0 + RP[1] * ty0 + RP[2] * tz0, TY = RP[3] * tx0 + RP[4] * ty0 + RP[5] * tz0 + PHOTO_Y, TZ = RP[6] * tx0 + RP[7] * ty0 + RP[8] * tz0;
        const ma = clamp((t - A.t1[i]) / A.fd[i], 0, 1);
        if (ma < 1) {
          if (ma > 0) {   // curve towards the camera, then settle into place
            const m = easeInOutCubic(ma), k1 = 1 - m;
            const cxp = TX, cyp = TY, czp = TZ + 300;
            x = x * k1 * k1 + 2 * cxp * k1 * m + TX * m * m;
            y = y * k1 * k1 + 2 * cyp * k1 * m + TY * m * m;
            z = z * k1 * k1 + 2 * czp * k1 * m + TZ * m * m;
            sz = A.sz[i] + 2.2 * (1 - m);
          }
          emit(MAIN, x, y, z, r, g, b, al, tok, sz);
          continue;
        }
        // locked in place
        const flash = Math.max(0, 1 - (t - A.t1[i] - A.fd[i]) / 0.45);
        const gp = -1.5 + 3.0 * clamp((t - T_GLINT) / 1.1, 0, 1);
        const glint = t > T_GLINT && t < T_GLINT + 1.2 ? Math.exp(-Math.pow(((A.pu[i] - A.pv[i]) * 0.5 - gp) / 0.13, 2)) : 0;
        al = A.ae[i]; sz = A.sz[i];
        if (PHOTO.ascii) {
          const k = 1 + 0.8 * glint;
          emit(PHOTO_T, TX, TY, TZ, Math.min(1, own[0] * k), Math.min(1, own[1] * k), Math.min(1, own[2] * k), al, A.te[i], sz, true);
        } else {
          const settle = smoothstep(T_SETTLE, T_SETTLE + 0.6, t);
          if (settle < 1) emit(MAIN, TX, TY, TZ, 1, 0.86, 0.55, al * (1 - settle), A.te[i], sz);
          if (settle > 0) emit(PHOTO_T, TX, TY, TZ, 1, 1, 1, al * settle, A.te[i], sz, true);
        }
        if (flash + glint > 0.02) emit(MAIN, TX, TY, TZ + 5, 1, 0.96, 0.82, Math.min(1, 0.7 * flash + 0.55 * glint), A.te[i], sz);
        continue;
      }

      // ---- generic point (bouquet, frame, mini flowers, message)
      const grp = A.grp[i];
      let swirl = 0;
      if (grp === 0 && hasPhoto && t > A.tx[i]) {
        swirl = clamp((t - A.tx[i]) / 1.6, 0, 1);
        if (swirl >= 1) continue;
      }
      const ain = smoothstep(ta, ta + 0.35, t);
      const lin = clamp((t - A.t0[i]) / Math.max(A.t1[i] - A.t0[i], 1e-6), 0, 1);
      const md = A.mode[i];
      const mp = md === 1 ? easeOutBack(lin) : md === 2 ? easeInOutCubic(lin) : easeOutCubic(lin);
      const cl = clamp((t - A.c0[i]) / Math.max(A.c1[i] - A.c0[i], 1e-6), 0, 1);
      const mc = easeOutCubic(cl);
      let x = ps[i3] + (pe[i3] - ps[i3]) * mp;
      let y = ps[i3 + 1] + (pe[i3 + 1] - ps[i3 + 1]) * mp;
      let z = ps[i3 + 2] + (pe[i3 + 2] - ps[i3 + 2]) * mp;
      let r = cs[i3] + (ce[i3] - cs[i3]) * mc;
      let g = cs[i3 + 1] + (ce[i3 + 1] - cs[i3 + 1]) * mc;
      let b = cs[i3 + 2] + (ce[i3 + 2] - cs[i3 + 2]) * mc;
      const tok = cl > 0.5 ? A.te[i] : A.ts[i];
      let al = (A.as[i] + (A.ae[i] - A.as[i]) * mc) * ain;
      const flag = A.flag[i];
      if (flag !== 2) {
        const M = grp === 0 ? R0 : R1;
        const n0 = nn[i3], n1 = nn[i3 + 1], n2 = nn[i3 + 2];
        const s = shade(M[0] * n0 + M[1] * n1 + M[2] * n2, M[3] * n0 + M[4] * n1 + M[5] * n2, M[6] * n0 + M[7] * n1 + M[8] * n2, flag);
        r *= s; g *= s; b *= s;
      }
      if (swirl > 0) {
        // the bouquet is pulled into a golden whirlpool
        const ang = Math.pow(swirl, 1.6) * 6.0, k = 1 - 0.92 * easeInCubic(swirl);
        const dx = x - VC[0], dy = y - VC[1], c = Math.cos(ang), s = Math.sin(ang);
        x = VC[0] + (dx * c - dy * s) * k; y = VC[1] + (dx * s + dy * c) * k; z = VC[2] + (z - VC[2]) * k * 0.6;
        const gt = Math.min(1, swirl * 1.3);
        r += (1 - r) * gt; g += (0.84 - g) * gt; b += (0.45 - b) * gt;
        al *= 1 - smoothstep(0.55, 1, swirl);
      }
      let rx, ry, rz;
      if (grp === 0) {
        const zz = z + 40;
        rx = R0[0] * x + R0[1] * y + R0[2] * zz; ry = R0[3] * x + R0[4] * y + R0[5] * zz; rz = R0[6] * x + R0[7] * y + R0[8] * zz - 40;
        al *= clamp(0.78 + 0.22 * (rz + 300) / 500, 0.55, 1);
      } else {
        rx = R1[0] * x + R1[2] * z; ry = y; rz = R1[6] * x + R1[8] * z;
      }
      emit(MAIN, rx, ry, rz, r > 1 ? 1 : r, g > 1 ? 1 : g, b > 1 ? 1 : b, al, tok, A.sz[i]);
    }
    dynamic(t);
  }

  // cheap deterministic hash -> [0,1)
  const hash = (n) => { const h = Math.sin(n * 127.1 + 311.7) * 43758.5453; return h - Math.floor(h); };
  const FW_COLS = [[1, 0.82, 0.35], [1, 0.45, 0.6], [0.45, 0.9, 0.95], [1, 1, 1], [0.75, 0.55, 1], [1, 0.62, 0.25]];
  const FW_SPOTS = [[-330, 560], [330, 520], [-400, -170], [400, -120], [0, 640], [-390, 250], [390, 300]];

  function dynamic(t) {
    // ---- butterfly
    const pos = bfPos(t);
    const p1 = bfPos(t + 0.05), p0 = bfPos(t - 0.05);
    const vx = p1[0] - p0[0];
    const freq = t < 11 ? 3.2 : t < 21.5 ? 3.0 : 1.6;
    const flap = 0.18 + 0.95 * Math.abs(Math.sin(Math.PI * freq * t));
    const R = mat3mul(rotZ(clamp(-vx * 0.012, -0.55, 0.55)), rotX(0.32));
    const c = Math.cos(flap), s = Math.sin(flap);
    const fade = smoothstep(0, 0.35, t);
    const U = BF.U, V = BF.V;
    for (let side = -1; side <= 1; side += 2) {
      const nl = mv(R, [-side * s, 0, c]);
      const sh = shade(nl[0], nl[1], nl[2], 1) * 1.1;
      for (let i = 0; i < U.length; i++) {
        const q = mv(R, [side * U[i] * c * BF_SCALE, V[i] * BF_SCALE, U[i] * s * BF_SCALE]);
        const col = BF.col[i];
        emit(MAIN, q[0] + pos[0], q[1] + pos[1], q[2] + pos[2], Math.min(1, col[0] / 255 * sh), Math.min(1, col[1] / 255 * sh), Math.min(1, col[2] / 255 * sh), 0.98 * fade, BF.tok[i], 1.3);
      }
    }
    BF.body.forEach((bv, i) => {
      const q = mv(R, [bv[0] * BF_SCALE, bv[1] * BF_SCALE, 0]);
      emit(MAIN, q[0] + pos[0], q[1] + pos[1], q[2] + pos[2], 0.2, 0.24, 0.2, 0.98 * fade, tokAt('fly', i), 1.3);
    });
    // ---- butterfly trail
    const step = 0.035, base = Math.floor(t / step);
    for (let k = 1; k < 34; k++) {
      const idx = base - k;
      if (idx < 0) continue;
      const tk = idx * step, bp = bfPos(tk);
      emit(MAIN, bp[0] + (hash(idx) - 0.5) * 40, bp[1] + (hash(idx + 0.5) - 0.5) * 40 - (t - tk) * 35, bp[2],
        0.38, 0.81, 0.81, 0.75 * (1 - k / 34), tokAt('flywingmorpho', idx), 0);
    }
    // ---- intro comets
    COMETS.forEach((cm, ci) => {
      if (t < cm.ts || t > cm.te + 0.3) return;
      const fd = smoothstep(cm.ts, cm.ts + 0.4, t) * (1 - smoothstep(cm.te - 0.5, cm.te + 0.3, t));
      const K = 70;
      for (let k = 0; k < K; k++) {
        const tk = t - k * 0.013;
        if (tk < cm.ts) break;
        const h = cometHead(cm, tk), h2 = cometHead(cm, tk + 0.01);
        let px = -(h2[1] - h[1]), py = h2[0] - h[0];
        const pl = Math.hypot(px, py) || 1; px /= pl; py /= pl;
        const w = 18 * Math.sin(Math.PI * (k + 1) / (K + 1)) * (0.4 + 0.6 * Math.min(1, (t - cm.ts) / 1.2));
        for (let j = -1; j <= 1; j++) {
          emit(MAIN, h[0] + px * w * j, h[1] + py * w * j, h[2], 0.96, 0.81, 0.31, fd * (1 - 0.5 * k / K), tokAt('goldsunflowerbloom', k * 3 + j + 1 + ci * 11), 1.4);
        }
      }
    });
    // ---- whirlpool core: collapses into a blazing star before the supernova
    if (hasPhoto && t > T_SWIRL && t < T_NOVA + 0.15) {
      const gA = smoothstep(T_SWIRL, T_SWIRL + 1, t);
      const shrink = 1 - 0.85 * smoothstep(T_NOVA - 0.8, T_NOVA, t);
      const heat = smoothstep(T_NOVA - 1.0, T_NOVA, t);
      for (let k = 0; k < 110; k++) {
        const a = hash(k) * 6.283 + t * (2 + hash(k + 9) * 3 + heat * 8), rr = (8 + hash(k + 3) * 60) * shrink;
        emit(MAIN, VC[0] + Math.cos(a) * rr, VC[1] + Math.sin(a) * rr * 0.85, VC[2] + 60, 1, 0.92 + 0.08 * heat, 0.7 + 0.3 * heat, gA * (0.5 + 0.5 * hash(k + 5)), STAR, 0.4 + 3 * heat * hash(k + 7));
      }
    }
    // ---- supernova shockwave rings
    if (hasPhoto && t > T_NOVA && t < T_NOVA + 1.3) {
      [[0, [1, 0.95, 0.8], 0], [0.12, [0.55, 0.9, 1], 1], [0.24, [1, 0.55, 0.75], 2]].forEach(([delay, c, ri]) => {
        const f = clamp((t - T_NOVA - delay) / 1.0, 0, 1);
        if (f <= 0 || f >= 1) return;
        const rad = 30 + 1150 * easeOutCubic(f), a0 = Math.pow(1 - f, 1.4);
        for (let k = 0; k < 200; k++) {
          const ang = k / 200 * 6.283 + ri;
          emit(MAIN, VC[0] + Math.cos(ang) * rad, VC[1] + Math.sin(ang) * rad * 0.9, VC[2] + 80, c[0], c[1], c[2], a0 * (0.6 + 0.4 * hash(k + ri * 300)), k % 4 ? DOT : STAR, 1.5);
        }
      });
    }
    if (t < T_TEXT + 1) return;
    const letters = lettersOf(CFG.name);
    // ---- floating hearts
    for (let j = 0; j < 16; j++) {
      const t0 = T_TEXT + 1 + j * 0.45;
      if (t < t0) continue;
      const p = ((t - t0) / 7.5 + hash(j) * 0.3) % 1;
      const x = (hash(j + 20) * 2 - 1) * 500 + 30 * Math.sin(t * 1.3 + j);
      emit(MAIN, x, -760 + p * 1500, -120 + hash(j + 40) * 160, 1, 0.42 + 0.2 * hash(j + 60), 0.6, 0.8 * Math.sin(Math.PI * p), HEART, 8 + hash(j + 80) * 8);
    }
    if (t < T_FIREWORKS) return;
    // ---- falling sunflower petals
    for (let j = 0; j < 22; j++) {
      const t0 = T_FIREWORKS + j * 0.5;
      if (t < t0) continue;
      const p = ((t - t0) / 9 + hash(j + 7)) % 1;
      const x = (hash(j + 30) * 2 - 1) * 520 + 40 * Math.sin(t * 0.9 + j * 2);
      emit(MAIN, x, 820 - p * 1640, -60 + hash(j + 90) * 120, 0.95, 0.76, 0.2, 0.8 * Math.sin(Math.PI * p), tokAt('petal', j), 5);
    }
    // ---- letter fireworks
    const period = 2.3, life = 2.2;
    const kNow = Math.floor((t - T_FIREWORKS) / period);
    for (let kb = Math.max(0, kNow - 1); kb <= kNow; kb++) {
      const age = t - (T_FIREWORKS + kb * period);
      if (age < 0 || age > life) continue;
      const spot = FW_SPOTS[kb % FW_SPOTS.length];
      const cx = spot[0] + (hash(kb) - 0.5) * 80, cy = spot[1] + (hash(kb + 1) - 0.5) * 80, cz = -80;
      const col = FW_COLS[kb % FW_COLS.length], col2 = FW_COLS[(kb + 2) % FW_COLS.length];
      const fadeF = Math.pow(1 - age / life, 1.5);
      const spread = (1 - Math.exp(-age * 2.4)) / 2.4;
      for (let q = 0; q < 100; q++) {
        const a = q / 100 * 6.283 + hash(kb * 100 + q) * 0.1;
        const sp = 260 + hash(kb * 100 + q + 50) * 170;
        const tw = 0.6 + 0.4 * Math.sin(age * 20 + q);
        const cc = q % 2 ? col : col2;
        for (let tr = 0; tr < 2; tr++) {
          const ag = Math.max(0, spread - tr * 0.05);
          emit(MAIN, cx + Math.cos(a) * sp * ag, cy + Math.sin(a) * sp * ag - 70 * age * age, cz,
            cc[0], cc[1], cc[2], fadeF * tw * (tr ? 0.35 : 1), q % 9 === 0 ? HEART : letters[q % letters.length], tr ? 1.5 : 4);
        }
      }
    }
  }

  // ------------------------------------------------------------------ touch ripples + sparkles
  const ripples = [], sparks = [], rings = [];
  const SPARK_COLS = ['255,226,130', '255,255,255', '140,235,235', '255,170,200', '255,200,90'];
  function burst(x, y, n, big) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, sp = (big ? 60 : 30) + Math.random() * (big ? 260 : 120);
      sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30, life: 0, max: 0.7 + Math.random() * 0.9,
        s: 1.5 + Math.random() * 3.5, c: SPARK_COLS[Math.floor(Math.random() * SPARK_COLS.length)], tw: Math.random() * 6 });
    }
    if (sparks.length > 900) sparks.splice(0, sparks.length - 900);
  }
  let lastMove = null;
  function addRipple(x, y, now) {
    ripples.push({ x, y, t0: now });
    if (ripples.length > 8) ripples.shift();
  }
  function onDown(e) {
    const now = performance.now() / 1000;
    addRipple(e.clientX, e.clientY, now);
    rings.push({ x: e.clientX, y: e.clientY, t0: now });
    burst(e.clientX, e.clientY, 34, true);
    lastMove = { x: e.clientX, y: e.clientY };
  }
  function onMove(e) {
    if (!lastMove) return;
    const dx = e.clientX - lastMove.x, dy = e.clientY - lastMove.y;
    if (dx * dx + dy * dy < 400) return;
    lastMove = { x: e.clientX, y: e.clientY };
    burst(e.clientX, e.clientY, 7, false);
    const now = performance.now() / 1000;
    const last = ripples[ripples.length - 1];
    if (!last || now - last.t0 > 0.12) addRipple(e.clientX, e.clientY, now);
  }
  function onUp() { lastMove = null; }

  const ripU = new Float32Array(32);
  function updateRipples(now) {
    ripU.fill(0);
    for (let i = ripples.length - 1; i >= 0; i--) if (now - ripples[i].t0 > 2.5) ripples.splice(i, 1);
    ripples.forEach((r, i) => { ripU[i * 4] = r.x * dpr; ripU[i * 4 + 1] = r.y * dpr; ripU[i * 4 + 2] = now - r.t0; ripU[i * 4 + 3] = 1; });
  }

  function drawFx(dt, now, t) {
    fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    fctx.clearRect(0, 0, W, H);
    if (hasPhoto && t > T_NOVA - 0.12 && t < T_NOVA + 0.9) {   // supernova flash
      const fa = t < T_NOVA ? (t - T_NOVA + 0.12) / 0.12 : Math.exp(-(t - T_NOVA) / 0.2);
      const sc = FOCAL / (CAM_Z - VC[2]);
      const cx = OX + (CX + VC[0] * sc) * S, cy = OY + (CY - VC[1] * sc) * S;
      const gr = fctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.9);
      gr.addColorStop(0, `rgba(255,252,240,${0.95 * fa})`);
      gr.addColorStop(0.25, `rgba(255,230,170,${0.55 * fa})`);
      gr.addColorStop(1, 'rgba(255,200,120,0)');
      fctx.fillStyle = gr;
      fctx.fillRect(0, 0, W, H);
    }
    fctx.globalCompositeOperation = 'lighter';
    for (let i = rings.length - 1; i >= 0; i--) {
      const rg = rings[i], age = now - rg.t0;
      if (age > 1.6) { rings.splice(i, 1); continue; }
      for (let w = 0; w < 2; w++) {
        const a2 = age - w * 0.18;
        if (a2 <= 0) continue;
        const rad = a2 * 230, alpha = Math.max(0, 1 - a2 / 1.3) * (w ? 0.5 : 0.85);
        for (let k = 0; k < 40; k++) {
          const ang = k / 40 * 6.283 + a2 * 0.8;
          const x = rg.x + Math.cos(ang) * rad, y = rg.y + Math.sin(ang) * rad;
          const tw = 0.6 + 0.4 * Math.sin(k * 3.1 + now * 12);
          fctx.fillStyle = `rgba(${k % 3 === 0 ? '140,235,235' : '255,220,130'},${alpha * tw})`;
          fctx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
        }
      }
    }
    for (let i = sparks.length - 1; i >= 0; i--) {
      const p = sparks[i];
      p.life += dt;
      if (p.life > p.max) { sparks.splice(i, 1); continue; }
      p.vx *= 0.96; p.vy = p.vy * 0.96 + 40 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      const k = 1 - p.life / p.max;
      const tw = 0.55 + 0.45 * Math.sin(p.tw + p.life * 18);
      const s = p.s * (0.5 + 0.5 * k);
      fctx.strokeStyle = fctx.fillStyle = `rgba(${p.c},${k * tw})`;
      fctx.lineWidth = 1;
      fctx.beginPath();
      fctx.moveTo(p.x - s * 2, p.y); fctx.lineTo(p.x + s * 2, p.y);
      fctx.moveTo(p.x, p.y - s * 2); fctx.lineTo(p.x, p.y + s * 2);
      fctx.stroke();
      fctx.fillRect(p.x - s * 0.4, p.y - s * 0.4, s * 0.8, s * 0.8);
    }
    fctx.globalCompositeOperation = 'source-over';
  }

  function drawBg(t, now) {
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bctx.fillStyle = '#000';
    bctx.fillRect(0, 0, W, H);
    for (const s of STARS) {
      const a = 0.25 + 0.3 * Math.sin(now * 1.7 + s.ph * 3);
      if (a <= 0) continue;
      bctx.fillStyle = `rgba(210,210,195,${a})`;
      bctx.fillRect(s.x * W, s.y * H, s.s, s.s);
    }
    const fadeIn = smoothstep(0.2, 2.5, t) * (hasPhoto ? 1 - 0.8 * smoothstep(T_ASM, T_ASM + 2, t) : 1);
    if (fadeIn <= 0) return;
    bctx.textAlign = 'center'; bctx.textBaseline = 'middle';
    for (const w of WORDS) {
      const y = ((w.y + 9 * t + 560) % 1160 + 1160) % 1160 - 560;
      const x = w.x + 10 * Math.sin(t * 0.4 + w.ph);
      const sc = FOCAL / (CAM_Z - w.z);
      const px = OX + (CX + x * sc) * S, py = OY + (CY - y * sc) * S;
      const a = w.a * (0.7 + 0.3 * Math.sin(t * 1.7 + w.ph)) * fadeIn;
      bctx.font = `bold ${Math.max(5, 8.5 * sc * S)}px monospace`;
      bctx.fillStyle = w.gold ? `rgba(214,184,96,${a})` : `rgba(172,172,162,${a})`;
      bctx.fillText(w.w, px, py);
    }
  }

  // photo letters: white glyphs (offscreen WebGL) -> keep only where letters are -> paint the photo into them
  function compositePhoto() {
    pctx.setTransform(1, 0, 0, 1, 0, 0);
    pctx.clearRect(0, 0, ph.width, ph.height);
    if (!PHOTO || !photoR || !PHOTO_T.n) return;
    sortTarget(PHOTO_T);
    photoR.draw(PHOTO_T, ripU, false);
    pctx.drawImage(photoGlCanvas, 0, 0);
    if (PHOTO.ascii) return;                          // colours already in the characters
    pctx.globalCompositeOperation = 'source-in';
    const zc = 22, c = Math.cos(yaw1), s = Math.sin(yaw1);
    const proj = (x, y) => {
      const xr = c * x + s * zc, zr = -s * x + c * zc, sc = FOCAL / (CAM_Z - zr);
      return [(OX + (CX + xr * sc) * S) * dpr, (OY + (CY - y * sc) * S) * dpr];
    };
    const Lp = proj(-PHOTO.w / 2, PHOTO_Y), Rp = proj(PHOTO.w / 2, PHOTO_Y);
    const Tp = proj(0, PHOTO_Y + PHOTO.h / 2), Bp = proj(0, PHOTO_Y - PHOTO.h / 2);
    pctx.filter = 'contrast(1.25) brightness(1.35) saturate(1.2)';   // ignored where unsupported
    pctx.drawImage(PHOTO.img, PHOTO.sx, PHOTO.sy, PHOTO.sw, PHOTO.sh, Lp[0], Tp[1], Rp[0] - Lp[0], Bp[1] - Tp[1]);
    pctx.filter = 'none';
    pctx.globalCompositeOperation = 'source-atop';   // gentle lift so dark pixels still read on black
    pctx.fillStyle = 'rgba(255,245,225,0.06)';
    pctx.fillRect(0, 0, ph.width, ph.height);
    pctx.globalCompositeOperation = 'source-over';
  }

  function render(t, dt, now) {
    drawBg(t, now);
    updateRipples(now);
    if (t > 0 && A) {
      evaluate(t);
      sortTarget(MAIN);
      mainR.draw(MAIN, ripU, true);
      compositePhoto();
    } else {
      mainR.draw(null, ripU, false);
      pctx.setTransform(1, 0, 0, 1, 0, 0);
      pctx.clearRect(0, 0, ph.width, ph.height);
    }
    drawFx(dt, now, t);
  }

  // ------------------------------------------------------------------ app flow
  const startEl = document.getElementById('start');
  const muteBtn = document.getElementById('mute');
  const replayBtn = document.getElementById('replay');
  const music = document.getElementById('music');
  document.getElementById('forName').textContent = 'For ' + CFG.name;
  document.getElementById('tapText').textContent = CFG.startText;
  music.src = CFG.audio;

  let running = false, T = 0, last = performance.now(), ready = false;
  let frameTimes = 0, frameCount = 0;

  function loadImage(src) {
    return new Promise((res) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => { console.warn('Photo not found:', src); res(null); };
      im.src = src;
    });
  }
  function fontsReady() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    return Promise.race([
      document.fonts.load('700 100px "Dancing Script"').catch(() => {}),
      new Promise((r) => setTimeout(r, 2500)),
    ]);
  }

  async function prepare() {
    buildBouquet();
    BOUQUET_N = PTS.length;
    const img = await loadImage(CFG.photo);
    if (img && img.naturalWidth > 0) { buildPhoto(img, lowQuality); hasPhoto = true; }
    await fontsReady();
    buildMessage(lowQuality, hasPhoto);
    pack();
    ready = true;
  }

  function begin() {
    running = true; T = 0;
    startEl.classList.add('hide');
    muteBtn.classList.add('show');
    replayBtn.classList.remove('show');
    try { music.currentTime = 0; } catch (e) { /* not loaded yet */ }
    const p = music.play();
    if (p && p.catch) p.catch(() => {});
  }
  startEl.addEventListener('click', (e) => {
    e.stopPropagation();
    if (running) return;
    if (ready) { begin(); return; }
    startEl.querySelector('.tap').textContent = 'Loading…';
    const iv = setInterval(() => { if (ready) { clearInterval(iv); begin(); } }, 100);
  });
  replayBtn.addEventListener('click', (e) => { e.stopPropagation(); begin(); });
  muteBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    music.muted = !music.muted;
    muteBtn.textContent = music.muted ? '🔇' : '🔊';
  });
  document.addEventListener('visibilitychange', () => {
    if (!running) return;
    if (document.hidden) music.pause(); else { const p = music.play(); if (p && p.catch) p.catch(() => {}); }
  });
  window.addEventListener('pointerdown', onDown, { passive: true });
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerup', onUp, { passive: true });
  window.addEventListener('pointercancel', onUp, { passive: true });
  window.addEventListener('resize', resize);

  function loop(nowMs) {
    const dt = Math.min(0.1, Math.max(0, (nowMs - last) / 1000));
    last = nowMs;
    const now = nowMs / 1000;
    if (running && !document.hidden) {
      T += dt;
      if (T > T_REPLAY && !replayBtn.classList.contains('show')) replayBtn.classList.add('show');
      frameTimes += dt; frameCount++;
      if (frameCount === 90) {   // adaptive resolution for slower phones
        if (frameTimes / frameCount > 0.036 && dpr > 1) { dpr = Math.max(1, dpr - 0.5); resize(); }
        frameTimes = 0; frameCount = 0;
      }
    }
    render(running ? T : 0, dt, now);
    requestAnimationFrame(loop);
  }

  resize();
  if (DEBUG_T !== null) {
    startEl.style.display = 'none';
    prepare().then(() => { render(DEBUG_T, 0, DEBUG_T); window.__dbg = { MAIN, PTS, A, N }; document.title = 'ready'; })
      .catch((e) => { errBox.textContent += String(e && e.stack || e); });
  } else {
    prepare().catch((e) => { console.error(e); errBox.textContent = 'Error: ' + e.message; });
    requestAnimationFrame(loop);
  }
})();

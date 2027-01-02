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
  // 0-9.5 s roses grow from the soil and bloom, 9.5-11 s they gather into a wrapped bouquet with a red bow
  const T_SWIRL = 13.0;      // bouquet is pulled into a golden whirlpool
  const T_NOVA = 14.9;       // whirlpool collapses into a star and explodes (flash + shockwave)
  const T_ASM = 15.9;        // characters fly back and lock into the photo, centre first
  const T_SETTLE = 19.3;     // photo has swung round to face the viewer
  const T_CLEAR = 19.7;      // the hex art dissolves into the real photo, centre outward
  const CLEAR_DUR = 1.8;
  const T_RING = 20.9;       // mini roses bloom around the photo
  const T_TEXT = 22.1;       // the message is written
  const T_FIREWORKS = 25.5;  // letter fireworks, petals
  const T_REPLAY = 28.9;     // replay button appears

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
  const GLYPHS = 'abcdefghijklmnopqrstuvwxyz.*\u00b7\u2665,:;-~=+#%&@$0123456789ABCDEF'.split('');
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
  // [x, y on the bouquet dome, radius, order, rose colour]  (bud_* stay as buds)
  const HEADS = [
    [-165, 215, 84, 0, 'rose_pink'], [0, 232, 88, 0, 'rose_red'], [165, 212, 84, 0, 'rose_white'],
    [-252, 95, 82, 0, 'rose_white'], [-85, 100, 88, 0, 'rose_hot'], [85, 96, 88, 0, 'rose_white'], [252, 90, 82, 0, 'rose_light'],
    [-170, -25, 86, 0, 'rose_red'], [0, -20, 92, 0, 'rose_white'], [170, -28, 86, 0, 'rose_hot'],
    [-255, -145, 80, 0, 'rose_white'], [-85, -150, 86, 0, 'rose_light'], [85, -148, 86, 0, 'rose_red'], [255, -142, 80, 0, 'rose_pink'],
    [-130, -252, 76, 0, 'rose_pink'], [130, -250, 76, 0, 'rose_white'],
    [-300, 240, 34, 0, 'bud_red'], [306, 218, 34, 0, 'bud_white'], [-70, 308, 30, 0, 'bud_pink'], [120, 300, 32, 0, 'bud_red'], [350, 20, 30, 0, 'bud_pink'],
  ];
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
  function behindHeads(p, margin) {
    for (let i = 0; i < HEADS.length; i++) {
      const c = HEAD_FRAMES[i][0], rh = HEADS[i][2] * margin;
      const dx = p[0] - c[0], dy = p[1] - c[1];
      if (dx * dx + dy * dy < rh * rh && p[2] < c[2] + 60) return true;
    }
    return false;
  }

  // ---- roses (the mini roses around the photo use rose(); the bouquet roses are in buildGarden)
  const ROSES = {
    rose_red: { dark: [110, 6, 24], light: [214, 32, 58], tok: 'roseredlove' },
    rose_pink: { dark: [190, 66, 118], light: [250, 150, 190], tok: 'rosepink' },
    rose_hot: { dark: [168, 26, 86], light: [238, 88, 150], tok: 'rosepinklove' },
    rose_light: { dark: [200, 140, 156], light: [255, 214, 224], tok: 'roseblush' },
    rose_white: { dark: [88, 84, 90], light: [240, 236, 236], tok: 'rosewhite' },
  };

  function flowerPoint(pos, nn, col, tk, tb, u, mini, center, sz, two, al) {
    P(pos, nn, col, tk, tb, { ps: center, t0: tb + u * 0.45 + rand() * 0.1, dur: 0.9, al, sz: Math.max(0.6, sz - 0.6), flag: two, mode: 1, grp: 1 });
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

  function flowerHead(type, center, nrm, R, tb, mini) { return rose(center, nrm, R, tb, mini, ROSES[type] || ROSES.rose_red); }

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
        const col = jitter(mul([246, 214, 226], 0.8 + 0.2 * fold), 9);
        const ta = T_GATHER + 0.45 + 0.8 * hnorm + rand() * 0.12;
        const flat = y >= Y_PINCH ? [p[0] * 1.75, p[1] * 0.25 - 135, p[2] * 1.75] : [p[0], p[1] - 35, p[2]];
        P(p, nn, col, tokAt('paperwrap', ri * 3 + ci++), ta, { ps: flat, dur: 1.1, al: 0.72, sz: 0.75, flag: 1 });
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
    const orange = [212, 28, 60];   // red satin
    const RT = T_GATHER + 1.15 - 8.3;
    let k = 0;
    const band = [], bw = [];
    for (let i = 0; i < 80; i++) { const th = 2 * Math.PI * i / 79; band.push([69 * Math.sin(th), Y_PINCH, 69 * Math.cos(th)]); bw.push([0, 1, 0]); }
    for (const q of ribbonStrip(band, bw, 30)) {
      if (q.p[2] <= -10) continue;
      P(q.p, q.n, jitter(orange, 8), tokAt('ribbon', k++), RT + 8.3 + q.par * 0.4, { ps: [q.p[0] * 1.6, q.p[1], q.p[2] * 1.6], dur: 0.7, sz: 1.2, flag: 1 });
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
        P(q.p, q.n, jitter(orange, 8), tokAt('ribbon', k++), RT + 8.55 + q.par * 0.9, { ps: jitter(KNOT, 10), dur: 0.6, sz: 1.6, flag: 1 });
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
        P(q.p, q.n, jitter(mul(orange, 0.95), 8), tokAt('ribbon', 2 + k++), RT + 8.8 + q.par * 0.9, { ps: jitter(KNOT, 10), dur: 0.6, sz: 1.6, flag: 1 });
      }
    }
    for (const d of fibSphere(160)) {
      if (d[2] <= -0.2) continue;
      const p = [KNOT[0] + d[0] * 20, KNOT[1] + d[1] * 17, KNOT[2] + 10 + d[2] * 11];
      P(p, d, mul(orange, 0.92), tokAt('ribbon', k++), RT + 8.5, { dur: 0.4, sz: 1.2, al: 0.88 });
    }
  }

  // ------------------------------------------------------------------ rose garden -> bouquet
  // Stems grow out of the soil, leaves unfold, buds open into roses, then everything gathers
  // into the bouquet (HEAD_FRAMES). Positions are computed every frame from per-stem curves.
  const T_GATHER = 9.5, GATHER_DUR = 1.35;
  const SOIL_Y = -548;
  const STEMS = [], LEAVES = [];
  const bezT = (B, C, T, s) => norm([2 * (1 - s) * (C[0] - B[0]) + 2 * s * (T[0] - C[0]), 2 * (1 - s) * (C[1] - B[1]) + 2 * s * (T[1] - C[1]), 2 * (1 - s) * (C[2] - B[2]) + 2 * s * (T[2] - C[2])]);
  function G(part, k, d, pe, ps, ce, tok, sz, al, tx) {
    PTS.push({ kind: 2, pe: pe || [0, 0, 0], ps: ps || [0, 0, 0], n: [0, 0, 1], ce, cs: ce, te: tok, ts: tok, ta: 0, t0: 0, t1: 1, c0: 0, c1: 1,
      ae: al, as: al, sz, flag: 2, mode: 0, grp: 0, gd: [k, part, d[0] || 0, d[1] || 0, d[2] || 0, d[3] || 0], tx });
  }

  let lowQ = false;
  function buildGarden() {
    const order = HEADS.map((h, i) => i).sort((a, b) => HEADS[a][0] - HEADS[b][0]);
    HEADS.forEach((h, k) => {
      const [hx, hy, R, , type] = h;
      const bud = type.startsWith('bud');
      const [hp, hn] = HEAD_FRAMES[k];
      const rank = order.indexOf(k) / (HEADS.length - 1) * 2 - 1;       // left .. right
      const bx = rank * 300 + gauss() * 18, bz = gauss() * 55;
      const bF = [bx, SOIL_Y + 30 * (1 - rank * rank), bz];
      const tF = [rank * 390 + gauss() * 30, bud ? 470 + rand() * 110 : 150 + (hy + 240) / 480 * 330 + gauss() * 30, bz * 0.6 + 20];
      const cF = [(bF[0] + tF[0]) / 2 + gauss() * 70, (bF[1] + tF[1]) / 2 + gauss() * 40, (bF[2] + tF[2]) / 2 + 40];
      const bB = [hx * 0.08, Y_BOT - 20, 10], cB = [hx * 0.12, Y_PINCH - 10, 40];
      const tg = 0.3 + rand() * 1.5, gdur = 2.6 + rand() * 0.9;
      STEMS.push({ bF, cF, tF, bB, cB, tB: hp, nB: hn, R, bud, tg, gdur, ph: rand() * 6.28,
        tbud: tg + gdur - 0.3, tbloom: bud ? 7.5 + rand() : 6.2 + (1 - (hy + 240) / 480) * 1.2 + rand() * 0.9,
        gs: T_GATHER + rand() * 0.35 });
      const tx = T_SWIRL + rand() * 0.3 + clamp(1 - vlen(sub(hp, VC)) / 500, 0, 1) * 0.25;
      // stem: a dotted tube, two columns
      const len = vlen(sub(tF, bF)) * 1.05;
      const ns = Math.floor(len / 5);
      for (const ox of [-2.6, 2.6]) for (let j = 0; j < ns; j++) {
        G(0, k, [j / (ns - 1), ox, 0], null, null, jitter([84, 166, 118], 10), tokAt('stemgrowlife', j + k), 0.5, 0.92, tx);
      }
      // leaves along the stem
      const nl = bud ? 1 : 2 + (rand() < 0.5 ? 1 : 0);
      for (let q = 0; q < nl; q++) addLeaf(k, 0.22 + 0.5 * (q + rand() * 0.6) / nl, 70 + rand() * 40, q % 2 ? 1 : -1, false, tx);
      if (rand() < 0.7) addLeaf(k, 0.02, 140 + rand() * 120, rand() < 0.5 ? 1 : -1, true, tx);   // grass blade from the soil
      // rose head (bud shape + open shape, in the head's local frame)
      const pal = ROSES[bud ? type.replace('bud', 'rose') : type];
      const rings = bud ? 3 : 6;
      let idx = 0;
      for (let j = 0; j <= rings; j++) {
        const f = j / rings;
        const rr = R * (0.12 + 0.88 * f);
        const m = 3 + j;
        const h = R * 0.38 * Math.pow(1 - f, 0.8);
        const span = 2 * Math.PI / m * 1.2;
        const nq = Math.ceil(R * 0.88 / rings / 4.2) + 1;
        for (let p = 0; p < m; p++) {
          const pb = 0.85 + 0.3 * rand();   // each petal a little lighter or darker
          const a0 = j * 0.9 + p * 2 * Math.PI / m + gauss() * 0.08;
          const steps = Math.max(3, Math.floor(rr * span / (lowQ ? 6.6 : 5.6)));
          for (let s = 0; s < steps; s++) {
            const ang = a0 + span * s / (steps - 1);
            const sm = Math.sin(Math.PI * s / (steps - 1));
            for (let q = 0; q < nq; q++) {
              const r = rr * (1 + 0.12 * sm) - q * 4.2;
              if (r < 1) continue;
              const qf = q / nq;
              const ho = h + R * 0.05 * sm - q * 2.2 - R * 0.12 * f * f + R * 0.05 * f * Math.sin(3 * ang + j);   // outer petals flare down, ruffled
              const rb = R * 0.3 * (0.3 + 0.7 * f) * (0.7 + 0.3 * qf) * (1 - 0.15 * sm);
              const hb = R * (0.1 + 0.62 * (1 - qf)) * (0.75 + 0.25 * (1 - f));
              const col = mul(lerp3(pal.dark, pal.light, 0.3 + 0.7 * f), Math.min(1.15, (1 - 0.5 * qf) * (0.62 + 0.38 * sm) * pb));
              G(2, k, [f], [r * (1 + 0.05 * Math.sin(5 * ang + p)), ang, ho], [rb, ang * 0.5 + a0 * 0.5, hb], jitter(col, 7), tokAt(pal.tok, idx++), 2.2, 1, tx);
            }
          }
        }
      }
      // sepals: a green cup under the head
      for (let s = 0; s < 5; s++) for (let u = 0; u <= 1; u += 0.12) {
        const ang = s * 1.2566, r = R * (0.12 + 0.2 * u);
        G(2, k, [-1], [r, ang, -R * 0.08 - u * R * 0.05], [R * 0.08 + R * 0.24 * u, ang, R * 0.05 + u * R * 0.35], jitter([70, 150, 100], 8), tokAt('sepal', s), 0.8, 0.95, tx);
      }
    });
    // soil mound
    let si = 0;
    for (let x = -440; x <= 440; x += 9) for (let z = -220; z <= 140; z += 11) {
      const e = 1 - (x / 445) ** 2 - ((z + 40) / 185) ** 2;
      if (e < 0) continue;
      const y = SOIL_Y - 30 + 60 * Math.sqrt(e) + gauss() * 4;
      const c = jitter(lerp3([96, 52, 56], [172, 112, 110], rand()), 10);
      G(3, 0, [0.1 + Math.hypot(x, z) / 450 * 0.9], [x + gauss() * 2, y, z], null, c, rand() < 0.5 ? DOT : tokAt('soil', si++), 0.35, 0.75, T_SWIRL + rand() * 0.3);
    }
  }
  function addLeaf(k, s0, L, sgn, blade, tx) {
    const li = LEAVES.length;
    const st = STEMS[k];
    LEAVES.push({ k, s0, L, W: blade ? L * 0.09 : L * 0.3, sgn, blade, tl: st.tg + s0 * st.gdur + (blade ? 0 : 0.25), ph: rand() * 6.28 });
    const W = LEAVES[li].W;
    let idx = 0;
    for (let u = 0; u <= 1.001; u += 4.6 / L) {
      const half = Math.pow(Math.sin(Math.PI * Math.min(1, 0.08 + u)), blade ? 0.6 : 0.85) * (1 - (blade ? 0.2 : 0.35) * u);
      const nv = Math.max(1, Math.round(2 * half * W / 4.6));
      for (let vi = 0; vi <= nv; vi++) {
        const v = nv ? -half + 2 * half * vi / nv : 0;
        const mid = Math.exp(-(v * v) / 0.015);
        const col = lerp3(lerp3([52, 128, 88], [96, 186, 136], u * 0.6 + Math.abs(v) * 0.4), [150, 222, 176], mid * 0.6);
        G(blade ? 4 : 1, k, [li, u, v], null, null, jitter(col, 8), tokAt('leafgreen', idx++ + li), 0.75, 0.95, tx);
      }
    }
  }

  // per-frame state: each stem's curve sampled once (position + tangent), each leaf's frame once
  const NSAMP = 48;
  const ST = [], LF = [];
  let gatherAll = 0;
  function gardenFrame(t) {
    let gsum = 0;
    STEMS.forEach((st, k) => {
      const g = easeInOutCubic(clamp((t - st.gs) / GATHER_DUR, 0, 1));
      gsum += g;
      const sway = (1 - g) * Math.sin(1.1 * t + st.ph);
      const B = lerp3(st.bF, st.bB, g), C = lerp3(st.cF, st.cB, g), T = lerp3(st.tF, st.tB, g);
      C[0] += 14 * sway; T[0] += 22 * sway;
      const S_ = ST[k] || (ST[k] = { pos: new Float32Array((NSAMP + 1) * 3), tan: new Float32Array((NSAMP + 1) * 2) });
      for (let j = 0; j <= NSAMP; j++) {
        const u = j / NSAMP, kk = 1 - u;
        S_.pos[j * 3] = B[0] * kk * kk + 2 * C[0] * u * kk + T[0] * u * u;
        S_.pos[j * 3 + 1] = B[1] * kk * kk + 2 * C[1] * u * kk + T[1] * u * u;
        S_.pos[j * 3 + 2] = B[2] * kk * kk + 2 * C[2] * u * kk + T[2] * u * u;
        const tx = 2 * kk * (C[0] - B[0]) + 2 * u * (T[0] - C[0]), ty = 2 * kk * (C[1] - B[1]) + 2 * u * (T[1] - C[1]);
        const l = Math.hypot(tx, ty) || 1;
        S_.tan[j * 2] = tx / l; S_.tan[j * 2 + 1] = ty / l;
      }
      const tipT = bezT(B, C, T, 1);
      const nF = norm(add(mul(tipT, 0.7), [0, 0, 0.8]));
      const n = norm(lerp3(nF, st.nB, g));
      const [, a, b] = basis(n);
      S_.T = T; S_.n = n; S_.a = a; S_.b = b; S_.g = g;
      S_.grow = easeOutCubic(clamp((t - st.tg) / st.gdur, 0, 1));
      S_.bs = easeOutBack(clamp((t - st.tbud) / 0.9, 0, 1));
      S_.o = clamp((t - st.tbloom) / 2.4, 0, 1) * (st.bud ? 0.12 : 1);
    });
    gatherAll = STEMS.length ? gsum / STEMS.length : 0;
    LEAVES.forEach((L, li) => {
      const S_ = ST[L.k];
      const F = LF[li] || (LF[li] = { q: [0, 0, 0], d: [0, 0, 0], w: [0, 0] });
      F.ul = smoothstep(L.tl, L.tl + 1.4, t);
      F.reach = Math.pow(F.ul, 0.7);
      if (F.ul <= 0) return;
      const j = Math.round(L.s0 * NSAMP);
      F.q[0] = S_.pos[j * 3]; F.q[1] = S_.pos[j * 3 + 1]; F.q[2] = S_.pos[j * 3 + 2];
      const tx = S_.tan[j * 2], ty = S_.tan[j * 2 + 1];
      const sx = ty * L.sgn, sy = -tx * L.sgn;
      const ang = (L.blade ? 0.08 + 0.18 * F.ul : 0.2 + 0.75 * F.ul) + 0.06 * Math.sin(1.7 * t + L.ph) * (1 - S_.g);
      const ca = Math.cos(ang), sa = Math.sin(ang);
      F.d[0] = tx * ca + sx * sa; F.d[1] = ty * ca + sy * sa; F.d[2] = 0.25 * sa;
      const l = Math.hypot(F.d[0], F.d[1]) || 1;
      F.w[0] = -F.d[1] / l; F.w[1] = F.d[0] / l;
      F.wid = Math.min(1, F.ul * 1.3);
      F.al = L.blade ? 1 - smoothstep(0.2, 0.8, S_.g) : 1;
    });
  }
  // writes [x, y, z, alpha multiplier, brightness] into out; false if hidden
  function gardenPoint(i, t, out) {
    const gd = A.gd, o6 = i * 6;
    const part = gd[o6 + 1];
    if (part === 3) {                                     // soil
      const ap = smoothstep(gd[o6 + 2] * 0.9, gd[o6 + 2] * 0.9 + 0.5, t);
      if (ap <= 0) return false;
      out[0] = A.pe[i * 3]; out[1] = A.pe[i * 3 + 1]; out[2] = A.pe[i * 3 + 2];
      out[3] = ap * (1 - 0.75 * gatherAll); out[4] = 1;
      return true;
    }
    const S_ = ST[gd[o6]];
    if (part === 0) {                                     // stem
      const u = gd[o6 + 2];
      if (u > S_.grow) return false;
      const fj = u * NSAMP, j = Math.min(NSAMP - 1, Math.floor(fj)), fr = fj - j;
      const P_ = S_.pos, j3 = j * 3;
      const ox = gd[o6 + 3];
      out[0] = P_[j3] + (P_[j3 + 3] - P_[j3]) * fr + S_.tan[j * 2 + 1] * ox;
      out[1] = P_[j3 + 1] + (P_[j3 + 4] - P_[j3 + 1]) * fr - S_.tan[j * 2] * ox;
      out[2] = P_[j3 + 2] + (P_[j3 + 5] - P_[j3 + 2]) * fr;
      out[3] = Math.min(1, smoothstep(0, 0.04, S_.grow - u) + (u < 0.02 ? 1 : 0)); out[4] = 1 - 0.25 * Math.abs(ox) / 2.6;
      return true;
    }
    if (part === 1 || part === 4) {                       // leaf / grass blade
      const li = gd[o6 + 2], F = LF[li];
      if (!F || F.ul <= 0) return false;
      const u = gd[o6 + 3];
      if (u > F.reach) return false;
      const L = LEAVES[li], v = gd[o6 + 4];
      const ll = L.L * u, ww = L.W * v * F.wid;
      out[0] = F.q[0] + F.d[0] * ll + F.w[0] * ww;
      out[1] = F.q[1] + F.d[1] * ll + F.w[1] * ww - (L.blade ? 0.12 : 0.22) * L.L * u * u * F.ul;
      out[2] = F.q[2] + F.d[2] * ll + 0.5 * Math.abs(ww) + 4;
      out[3] = F.al; out[4] = 0.8 + 0.2 * (1 - Math.abs(v));
      return true;
    }
    // rose head
    if (S_.bs <= 0) return false;
    const f = gd[o6 + 2];
    const oj = f < 0 ? 1 : easeOutCubic(clamp((S_.o - (1 - f) * 0.35) / 0.65, 0, 1));
    const pe = A.pe, ps = A.ps, i3 = i * 3;
    const r = (ps[i3] + (pe[i3] - ps[i3]) * oj) * S_.bs;
    const an = ps[i3 + 1] + (pe[i3 + 1] - ps[i3 + 1]) * oj + (1 - oj) * 0.5;
    const h = (ps[i3 + 2] + (pe[i3 + 2] - ps[i3 + 2]) * oj) * S_.bs;
    const ca = Math.cos(an) * r, sa = Math.sin(an) * r;
    const T = S_.T, a = S_.a, b = S_.b, n = S_.n;
    out[0] = T[0] + a[0] * ca + b[0] * sa + n[0] * h;
    out[1] = T[1] + a[1] * ca + b[1] * sa + n[1] * h;
    out[2] = T[2] + a[2] * ca + b[2] * sa + n[2] * h;
    out[3] = f < 0 ? 1 : Math.min(1, S_.bs * 1.5); out[4] = f < 0 ? 1 : 0.72 + 0.28 * Math.max(oj, 0.3);
    return true;
  }

  function buildBouquet() {
    buildGarden();
    buildWrapper();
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
  // the name (config.js) as a hex dump: "Vijay" -> "56 69 6A 61 79 " repeated; -1 = gap between bytes
  function hexStream(text) {
    const bytes = Array.from(new TextEncoder().encode(text || 'Happy Birthday'));
    const out = [];
    bytes.forEach((b) => { const h = b.toString(16).toUpperCase().padStart(2, '0'); out.push(TOK[h[0]], TOK[h[1]], -1); });
    return out;
  }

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
    const HEX = hexStream(CFG.name);
    for (let j = 0; j < rows; j++) {
      const rowFrac = j / Math.max(rows - 1, 1);
      for (let i = 0; i < cols; i++) {
        const u = (i + 0.5) / cols * 2 - 1, v = (j + 0.5) / rows * 2 - 1;
        const r2 = u * u + v * v;
        if (r2 > 1 - 0.06 * rand()) continue;
        const k = j * cols + i;
        let te, ce, cs, al = 1;
        const hx = HEX[k % HEX.length];
        if (hx < 0) continue;                               // gap between hex bytes
        if (ascii) {
          const Lv = Ladj[k];
          if (Lv < 0.04) continue;                          // black stays empty, like real ASCII art
          // density follows brightness, but mid-tones stay fairly dense so colours read clearly
          te = hx;
          let r = px[k * 4] / 255, g = px[k * 4 + 1] / 255, b = px[k * 4 + 2] / 255;
          const m = (r + g + b) / 3;                        // saturation + brightness boost
          r = m + (r - m) * 1.25; g = m + (g - m) * 1.25; b = m + (b - m) * 1.25;
          const boost = 1.05 + 0.25 * Lv;
          ce = [255 * clamp(Math.pow(Math.max(r, 0), 0.75) * boost + 0.04, 0, 1),
                255 * clamp(Math.pow(Math.max(g, 0), 0.75) * boost + 0.04, 0, 1),
                255 * clamp(Math.pow(Math.max(b, 0), 0.75) * boost + 0.04, 0, 1)];
          cs = mul([255, 214, 130], 0.45 + 0.55 * Lv);      // gold ASCII before the colour scan
        } else {
          te = hx;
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
    const rx = w / 2 + 16, ry = h / 2 + 16;
    // small flowers blooming around the photo's edge
    [[225, 50], [-45, 46], [135, 38], [300, 34], [20, 30]].forEach(([deg, R], i) => {
      const ang = deg * Math.PI / 180;
      const c = [rx * Math.cos(ang), PHOTO_Y + ry * Math.sin(ang), 45];
      flowerHead(['rose_red', 'rose_pink', 'rose_white', 'rose_hot', 'rose_light'][i], c, [Math.cos(ang) * 0.25, 0.1 + Math.sin(ang) * 0.25, 1], R, T_RING + 0.5 + i * 0.3, true);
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
      grp: new Uint8Array(N), kind: new Uint8Array(N), tx: f(1), vr: f(1), vph: f(1), fd: f(1), pu: f(1), pv: f(1), gd: f(6) };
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
      if (p.gd) for (let d = 0; d < 6; d++) A.gd[i * 6 + d] = p.gd[d];
      if (p.tx !== undefined) A.tx[i] = p.tx;
      else if (p.grp === 0) {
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
  const GO = [0, 0, 0, 0, 0];
  let nowT = 0;
  const clearRadius = (t) => 1.25 * easeInOutCubic(clamp((t - T_CLEAR) / CLEAR_DUR, 0, 1));
  const hexTouches = [];      // {x, y: stage coords, t0}
  const TOUCH_R = 105;
  const touchEnv = (age) => smoothstep(0, 0.18, age) * (1 - smoothstep(1.4, 2.6, age));
  function touchHex(x, y) {
    let v = 0;
    for (const h of hexTouches) {
      const e = touchEnv(nowT - h.t0);
      if (e <= 0) continue;
      const dx = x - h.x, dy = y - h.y;
      v = Math.max(v, e * (1 - smoothstep(TOUCH_R * 0.55, TOUCH_R, Math.sqrt(dx * dx + dy * dy))));
    }
    return v;
  }
  function addHexTouch(cx, cy, now) {
    if (!hasPhoto || !PHOTO || T < T_CLEAR + CLEAR_DUR * 0.7) return;
    const sc = FOCAL / (CAM_Z - 20);
    const x = ((cx - OX) / S - CX) / sc, y = (CY - (cy - OY) / S) / sc;
    const u = x / (PHOTO.w / 2), v = (y - PHOTO_Y) / (PHOTO.h / 2);
    if (u * u + v * v > 1.3) return;                 // only on the photo
    const last = hexTouches[hexTouches.length - 1];
    if (last && now - last.t0 < 0.08 && Math.hypot(last.x - x, last.y - y) < 40) return;
    hexTouches.push({ x, y, t0: now });
    if (hexTouches.length > 24) hexTouches.shift();
  }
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
    gardenFrame(t);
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
        // locked in place: hex art -> dissolves into the real photo -> touched spots turn back into hex
        const flash = Math.max(0, 1 - (t - A.t1[i] - A.fd[i]) / 0.45);
        const rr = Math.sqrt(A.pu[i] * A.pu[i] + A.pv[i] * A.pv[i]);
        const rw = clearRadius(t);
        let vis = 1 - smoothstep(rr - 0.02, rr + 0.1, rw);
        const front = rw > 0 && rw < 1.3 ? Math.exp(-Math.pow((rw - rr) / 0.05, 2)) : 0;
        if (hexTouches.length) vis = Math.max(vis, touchHex(TX, TY));
        al = A.ae[i] * vis; sz = A.sz[i];
        if (al > 0.01) {
          if (PHOTO.ascii) emit(PHOTO_T, TX, TY, TZ, own[0], own[1], own[2], al, A.te[i], sz, true);
          else {
            const settle = smoothstep(T_SETTLE, T_SETTLE + 0.6, t);
            if (settle < 1) emit(MAIN, TX, TY, TZ, 1, 0.86, 0.55, al * (1 - settle), A.te[i], sz);
            if (settle > 0) emit(PHOTO_T, TX, TY, TZ, 1, 1, 1, al * settle, A.te[i], sz, true);
          }
        }
        if (flash + front > 0.02) emit(MAIN, TX, TY, TZ + 5, 1, 0.96, 0.82, Math.min(1, 0.7 * flash + 0.8 * front), A.te[i], sz);
        continue;
      }

      // ---- generic point (bouquet, frame, mini flowers, message)
      const grp = A.grp[i];
      let swirl = 0;
      if (grp === 0 && hasPhoto && t > A.tx[i]) {
        swirl = clamp((t - A.tx[i]) / 1.6, 0, 1);
        if (swirl >= 1) continue;
      }
      let x, y, z, r, g, b, al, tok;
      if (A.kind[i] === 2) {            // rose garden point
        if (!gardenPoint(i, t, GO)) continue;
        x = GO[0]; y = GO[1]; z = GO[2];
        const br = GO[4] * (0.8 + 0.2 * clamp((z + 150) / 350, 0, 1)) * (1 - 0.45 * gatherAll * (1 - clamp((z + 20) / 170, 0, 1)));   // back roses sit in shadow
        r = ce[i3] * br; g = ce[i3 + 1] * br; b = ce[i3 + 2] * br;
        al = A.ae[i] * GO[3]; tok = A.te[i];
      } else {
        const ain = smoothstep(ta, ta + 0.35, t);
        const lin = clamp((t - A.t0[i]) / Math.max(A.t1[i] - A.t0[i], 1e-6), 0, 1);
        const md = A.mode[i];
        const mp = md === 1 ? easeOutBack(lin) : md === 2 ? easeInOutCubic(lin) : easeOutCubic(lin);
        const cl = clamp((t - A.c0[i]) / Math.max(A.c1[i] - A.c0[i], 1e-6), 0, 1);
        const mc = easeOutCubic(cl);
        x = ps[i3] + (pe[i3] - ps[i3]) * mp;
        y = ps[i3 + 1] + (pe[i3 + 1] - ps[i3 + 1]) * mp;
        z = ps[i3 + 2] + (pe[i3 + 2] - ps[i3 + 2]) * mp;
        r = cs[i3] + (ce[i3] - cs[i3]) * mc;
        g = cs[i3 + 1] + (ce[i3 + 1] - cs[i3 + 1]) * mc;
        b = cs[i3 + 2] + (ce[i3 + 2] - cs[i3 + 2]) * mc;
        tok = cl > 0.5 ? A.te[i] : A.ts[i];
        al = (A.as[i] + (A.ae[i] - A.as[i]) * mc) * ain;
        const flag = A.flag[i];
        if (flag !== 2) {
          const M = grp === 0 ? R0 : R1;
          const n0 = nn[i3], n1 = nn[i3 + 1], n2 = nn[i3 + 2];
          const s = shade(M[0] * n0 + M[1] * n1 + M[2] * n2, M[3] * n0 + M[4] * n1 + M[5] * n2, M[6] * n0 + M[7] * n1 + M[8] * n2, flag);
          r *= s; g *= s; b *= s;
        }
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
        const zk = 1 + 0.2 * (1 - smoothstep(0, 0.55, swirl));   // the garden fills the screen
        rx *= zk; ry = ry * zk + 300 * (zk - 1);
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
    // ---- rose petals drifting down around the finished bouquet
    if (t > T_GATHER + 0.6 && t < T_SWIRL + 0.6) {
      const fade = 1 - smoothstep(T_SWIRL, T_SWIRL + 0.6, t);
      for (let j = 0; j < 26; j++) {
        const t0 = T_GATHER + 0.6 + hash(j + 3) * 1.6;
        if (t < t0) continue;
        const age = t - t0, p = age / 5;
        const px = (hash(j + 11) * 2 - 1) * 520 + 50 * Math.sin(age * 1.3 + j);
        const py = 720 - p * 1500, pz = -40 + hash(j + 17) * 200;
        const rc = [[0.86, 0.12, 0.25], [0.98, 0.6, 0.75], [0.96, 0.94, 0.94], [0.93, 0.36, 0.6]][j % 4];
        const spin = age * (1.5 + hash(j) * 2) + j;
        const ax = Math.cos(spin), ay = Math.sin(spin) * 0.5;
        for (let q = 0; q < 7; q++) {             // a little oval petal of glyphs
          const u = (q - 3) / 3, v = (q % 2 ? 1 : -1) * 0.4 * Math.sqrt(1 - u * u);
          emit(MAIN, px + (u * ax - v * ay) * 12, py + (u * ay + v * ax) * 12, pz, rc[0], rc[1], rc[2], 0.9 * fade, tokAt('petal', j + q), 1.2);
        }
      }
    }
    if (t < T_FIREWORKS) return;
    // ---- falling rose petals
    for (let j = 0; j < 22; j++) {
      const t0 = T_FIREWORKS + j * 0.5;
      if (t < t0) continue;
      const p = ((t - t0) / 9 + hash(j + 7)) % 1;
      const x = (hash(j + 30) * 2 - 1) * 520 + 40 * Math.sin(t * 0.9 + j * 2);
      emit(MAIN, x, 820 - p * 1640, -60 + hash(j + 90) * 120, 0.96, 0.45 + 0.4 * hash(j + 5), 0.6, 0.8 * Math.sin(Math.PI * p), tokAt('petal', j), 5);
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
    addHexTouch(e.clientX, e.clientY, now);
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
    addHexTouch(e.clientX, e.clientY, now);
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

  // photo layer: the real photo (revealed from the centre, with holes where touched) under the hex glyphs
  const glyphCv = document.createElement('canvas'), clearCv = document.createElement('canvas');
  function photoRect() {
    const sc = FOCAL / (CAM_Z - 22);
    const x0 = (OX + (CX - PHOTO.w / 2 * sc) * S) * dpr, x1 = (OX + (CX + PHOTO.w / 2 * sc) * S) * dpr;
    const y0 = (OY + (CY - (PHOTO_Y + PHOTO.h / 2) * sc) * S) * dpr, y1 = (OY + (CY - (PHOTO_Y - PHOTO.h / 2) * sc) * S) * dpr;
    return { x0, y0, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, sc };
  }
  function ellipseFill(c, cx, cy, rx, ry, stops) {   // elliptical radial gradient, stops in unit radius
    c.save(); c.translate(cx, cy); c.scale(rx, ry);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    stops.forEach(([o, col]) => g.addColorStop(clamp(o, 0, 1), col));
    c.fillStyle = g; c.fillRect(-1.5, -1.5, 3, 3); c.restore();
  }
  function compositePhoto(t) {
    pctx.setTransform(1, 0, 0, 1, 0, 0);
    pctx.clearRect(0, 0, ph.width, ph.height);
    if (!PHOTO || !photoR) return;
    const R = photoRect();
    const rw = clearRadius(t);
    if (rw > 0) {                                     // the real, clear photo
      if (clearCv.width !== ph.width || clearCv.height !== ph.height) { clearCv.width = ph.width; clearCv.height = ph.height; }
      const c = clearCv.getContext('2d');
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = 'source-over';
      c.clearRect(0, 0, clearCv.width, clearCv.height);
      c.filter = 'contrast(1.06) saturate(1.08)';
      c.drawImage(PHOTO.img, PHOTO.sx, PHOTO.sy, PHOTO.sw, PHOTO.sh, R.x0, R.y0, R.w, R.h);
      c.filter = 'none';
      c.globalCompositeOperation = 'destination-in';   // soft oval edge + growing reveal circle
      const edge = Math.min(1, rw);
      ellipseFill(c, R.cx, R.cy, R.w / 2, R.h / 2, [[0, '#000'], [Math.max(0, Math.min(0.9, edge - 0.08)), '#000'], [Math.min(0.999, edge + 0.0001), 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,0)']]);
      c.globalCompositeOperation = 'destination-out';  // touched spots show the hex underneath
      const pxPerUnit = R.sc * S * dpr;
      for (const h of hexTouches) {
        const e = touchEnv(nowT - h.t0);
        if (e <= 0) continue;
        const hx = (OX + (CX + h.x * R.sc) * S) * dpr, hy = (OY + (CY - h.y * R.sc) * S) * dpr, rad = TOUCH_R * pxPerUnit;
        const g = c.createRadialGradient(hx, hy, 0, hx, hy, rad);
        g.addColorStop(0, `rgba(0,0,0,${e})`); g.addColorStop(0.55, `rgba(0,0,0,${e})`); g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = g; c.fillRect(hx - rad, hy - rad, rad * 2, rad * 2);
      }
      pctx.drawImage(clearCv, 0, 0);
    }
    if (!PHOTO_T.n) return;
    sortTarget(PHOTO_T);
    photoR.draw(PHOTO_T, ripU, false);
    if (PHOTO.ascii) { pctx.drawImage(photoGlCanvas, 0, 0); return; }   // colours already in the characters
    // no pixel access (opened as a local file): paint the photo into white glyphs
    if (glyphCv.width !== ph.width || glyphCv.height !== ph.height) { glyphCv.width = ph.width; glyphCv.height = ph.height; }
    const g = glyphCv.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, glyphCv.width, glyphCv.height);
    g.drawImage(photoGlCanvas, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.filter = 'contrast(1.25) brightness(1.35) saturate(1.2)';
    g.drawImage(PHOTO.img, PHOTO.sx, PHOTO.sy, PHOTO.sw, PHOTO.sh, R.x0, R.y0, R.w, R.h);
    g.filter = 'none';
    g.globalCompositeOperation = 'source-over';
    pctx.drawImage(glyphCv, 0, 0);
  }

  function render(t, dt, now) {
    nowT = now;
    drawBg(t, now);
    updateRipples(now);
    if (t > 0 && A) {
      evaluate(t);
      sortTarget(MAIN);
      mainR.draw(MAIN, ripU, true);
      compositePhoto(t);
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
    lowQ = lowQuality;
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
    running = true; T = 0; hexTouches.length = 0;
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
    prepare().then(() => {
      const tq = QS.get('touch');
      if (tq) { T = DEBUG_T; const [tx, ty] = tq.split(',').map(Number); resize(); addHexTouch(tx, ty, DEBUG_T - 0.6); }
      render(DEBUG_T, 0, DEBUG_T); window.__dbg = { MAIN, PTS, A, N }; document.title = 'ready'; })
      .catch((e) => { errBox.textContent += String(e && e.stack || e); });
  } else {
    prepare().catch((e) => { console.error(e); errBox.textContent = 'Error: ' + e.message; });
    requestAnimationFrame(loop);
  }
})();

/* Particle photo reveal – vanilla JS + Canvas */
(() => {
  'use strict';

  const IMG_SRC = 'assets/photo.webp';

  const skyCv = document.getElementById('sky');
  const skyCtx = skyCv.getContext('2d');
  const cv = document.getElementById('art');
  const ctx = cv.getContext('2d');
  const msg = document.getElementById('message');
  const glowEl = document.getElementById('glow');

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SPEED = reduceMotion ? 0.6 : 1;
  const MASK_SRC = 'assets/mask.png';
  const PORTRAIT_MONO = true;  // true = black & white stipple like the reference, false = real colours
  const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
  const TONES = [12, 78, 156, 232];
  const PORTRAIT_H = 1.1;     // portrait height as a fraction of the moon diameter
  const PORTRAIT_TOP = 0.05;  // portrait top edge relative to moon top

  /* ---- timeline (seconds) ---- */
  const BLACK_HOLD   = 0.6 * SPEED;  // pure black
  const APPEAR_SPAN  = 1.8 * SPEED;  // particles pop in across this window
  const ASSEMBLE_AT  = 2.3 * SPEED;  // assembly begins
  const MAX_DELAY    = 2.6 * SPEED;  // spread of start delays
  const DUR_MIN      = 2.2 * SPEED;
  const DUR_VAR      = 1.6 * SPEED;
  const END_T        = ASSEMBLE_AT + MAX_DELAY + DUR_MIN + DUR_VAR + 0.05;

  /* ---- helpers ---- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
  const easeInOutCubic = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  /* ---- state ---- */
  let img = null;
  let maskImg = null;
  let W = 0, H = 0, dpr = 1;
  let n = 0, step = 2;
  let sx, sy, tx, ty, ox, oy, delay, dur, appear, ph, sz0;
  let cFinal, cMid, cStart;
  let flySize = 2;
  let stars = [];
  let dust = [];
  let cloudCv = null;
  let t0 = 0;
  let done = false;
  let msgTimer = null;
  let frameCount = 0;

  /* soft glow sprite for sparkles */
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 32;
  (function () {
    const c = sprite.getContext('2d');
    const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 32, 32);
  })();

  /* draw `source` into a cols x rows grid at (dx,dy,dw,dh) (grid units), return pixels */
  function renderGrid(source, dx, dy, dw, dh, cols, rows) {
    let cur = source;
    let cw = source.naturalWidth || source.width;
    let ch = source.naturalHeight || source.height;
    const tw = Math.max(1, Math.round(dw)), th = Math.max(1, Math.round(dh));
    while (cw / 2 > tw && ch / 2 > th) {
      cw = Math.ceil(cw / 2); ch = Math.ceil(ch / 2);
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const x = c.getContext('2d');
      x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
      x.drawImage(cur, 0, 0, cw, ch);
      cur = c;
    }
    const out = document.createElement('canvas');
    out.width = cols; out.height = rows;
    const o = out.getContext('2d', { willReadFrequently: true });
    o.imageSmoothingEnabled = true; o.imageSmoothingQuality = 'high';
    o.drawImage(cur, dx, dy, dw, dh);
    return o.getImageData(0, 0, cols, rows).data;
  }

  /* ---- procedural moon surface ---- */
  function hash2(x, y) {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y) {
    let s = 0, a = 0.5;
    for (let o = 0; o < 5; o++) { s += a * vnoise(x, y); x *= 2.03; y *= 2.03; a *= 0.5; }
    return s;
  }
  function makeCraters() {
    const r = mulberry32(4242), list = [];
    for (let q = 0; q < 150; q++) {
      const a = r() * 6.283, d = Math.sqrt(r()) * 0.95;
      list.push({ x: Math.cos(a) * d, y: Math.sin(a) * d, r: 0.014 + Math.pow(r(), 2.8) * 0.13 });
    }
    return list;
  }
  function moonLum(u, v, craters) {
    let L = 0.62 + 0.5 * (fbm(u * 2.4 + 7, v * 2.4 + 3) - 0.5) + 0.24 * (fbm(u * 9, v * 9) - 0.5) + 0.1 * (fbm(u * 22, v * 22) - 0.5);
    const m = fbm(u * 1.3 + 20, v * 1.3 + 11);
    L -= 0.26 * clamp01((m - 0.5) / 0.14);                 // dark maria
    for (let q = 0; q < craters.length; q++) {
      const c = craters[q];
      const d = Math.hypot(u - c.x, v - c.y) / c.r;
      if (d < 1) L -= 0.13 * (1 - d * d);
      if (d < 1.8) {                                   // soft lit rim on the upper-left side
        const k = (d - 1.0) / 0.3;
        const side = 0.5 - 0.5 * (((u - c.x) + (v - c.y)) / (Math.SQRT2 * c.r * Math.max(d, 0.001)));
        L += 0.2 * Math.exp(-k * k) * (0.06 + 0.94 * side * side);
      }
    }
    return Math.max(0.24, Math.min(0.97, L));
  }

  /* ---- layout + particle build ---- */
  function build() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = window.innerWidth, ch = window.innerHeight;
    W = Math.round(cw * dpr); H = Math.round(ch * dpr);
    skyCv.width = cv.width = W;
    skyCv.height = cv.height = H;

    const iw = img.naturalWidth, ih = img.naturalHeight;

    const padX = Math.min(cw * 0.06, 48);
    const padTop = Math.min(ch * 0.04, 34);
    const fontPx = Math.max(20, Math.min(cw * 0.046, 43));
    const msgBlock = fontPx * 1.3 + 30;                   // text height + gap
    const availW = (cw - padX * 2) * dpr;
    const availH = (ch - padTop - msgBlock - 16) * dpr;
    const D = Math.min(availW, availH);                   // moon diameter (device px)

    /* particle budget by device capability */
    const small = Math.min(cw, ch) < 600;
    const cores = navigator.hardwareConcurrency || 4;
    let target = small ? 17000 : (cores >= 8 ? 70000 : 38000);
    if (cores <= 4) target *= 0.7;
    if (navigator.deviceMemory && navigator.deviceMemory <= 2) target *= 0.6;

    step = Math.max(2, Math.round(Math.sqrt((D * D * 0.785) / target)));
    const cols = Math.max(8, Math.floor(D / step));
    const rows = cols;
    const gw = cols * step, gh = rows * step;
    const x0 = Math.round((W - gw) / 2);
    const y0 = Math.round(padTop * dpr + (availH - gh) / 2);

    /* portrait cut-out placed on the moon: tall, centred, face in the upper half */
    const imgHc = rows * PORTRAIT_H;
    const imgWc = imgHc * iw / ih;
    const dxc = (cols - imgWc) / 2;
    const dyc = rows * PORTRAIT_TOP;

    let data, mdata;
    try {
      data = renderGrid(img, dxc, dyc, imgWc, imgHc, cols, rows);
      mdata = maskImg ? renderGrid(maskImg, dxc, dyc, imgWc, imgHc, cols, rows) : null;
    } catch (e) {
      console.error('Cannot read pixel data. Serve the folder over http(s) instead of opening index.html via file://.', e);
      return false;
    }
    const craters = makeCraters();

    const cap = cols * rows;
    sx = new Float32Array(cap); sy = new Float32Array(cap);
    tx = new Float32Array(cap); ty = new Float32Array(cap);
    ox = new Float32Array(cap); oy = new Float32Array(cap);
    delay = new Float32Array(cap); dur = new Float32Array(cap);
    appear = new Float32Array(cap); ph = new Float32Array(cap);
    sz0 = new Uint8Array(cap);
    cFinal = new Array(cap); cMid = new Array(cap); cStart = new Array(cap);
    flySize = Math.max(Math.round(dpr * 1.6), Math.round(step * 0.5));

    const rnd = mulberry32(20261219);
    const cx = x0 + gw / 2, cy = y0 + gh / 2;
    const maxR = gw / 2;
    const rad2 = (cols / 2) * (cols / 2);

    let i = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const ddx = c + 0.5 - cols / 2, ddy = r + 0.5 - rows / 2;
        if (ddx * ddx + ddy * ddy > rad2) continue;          // outside the moon
        const k = (r * cols + c) * 4;

        /* moon surface, with the portrait stippled over it where the mask says "person" */
        const thr = (BAYER[r & 3][c & 3] + 0.5) / 16;
        const L = moonLum(ddx / (cols / 2), ddy / (rows / 2), craters) * 255;
        let ma = mdata ? mdata[k] / 255 : 1;
        const xi = c + 0.5 - dxc;                            // dissolve near the photo's left/right edges
        ma *= clamp01(Math.min(xi, imgWc - xi) / (imgWc * 0.14));
        let R, G, B;
        if (ma >= 0.15 + 0.7 * thr) {
          if (PORTRAIT_MONO) {
            let g = (0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2]) / 255;
            g = Math.pow(clamp01((g - 0.03) / 0.86), 1.12);
            const v = g + (thr - 0.5) * 0.3;
            const t = TONES[v < 0.25 ? 0 : v < 0.5 ? 1 : v < 0.75 ? 2 : 3];
            R = Math.round(t * 0.96); G = Math.round(t * 0.97); B = t;
          } else {
            R = data[k]; G = data[k + 1]; B = data[k + 2];
          }
        } else {
          R = Math.round(L * 0.95); G = Math.round(L * 0.96); B = Math.round(L);
        }

        tx[i] = x0 + c * step;
        ty[i] = y0 + r * step;
        sx[i] = rnd() * W;
        sy[i] = rnd() * H;

        const dx = tx[i] - sx[i], dy = ty[i] - sy[i];
        const len = Math.hypot(dx, dy) || 1;
        const amp = (rnd() * 2 - 1) * (30 + rnd() * 110) * dpr;
        ox[i] = (-dy / len) * amp;
        oy[i] = (dx / len) * amp;

        const radial = Math.min(1, Math.hypot(tx[i] - cx, ty[i] - cy) / maxR);
        delay[i] = MAX_DELAY * (0.6 * rnd() + 0.4 * radial);
        dur[i] = DUR_MIN + rnd() * DUR_VAR;
        appear[i] = BLACK_HOLD + rnd() * APPEAR_SPAN;
        ph[i] = rnd() * 6.2832;
        sz0[i] = Math.max(2, Math.round((1.1 + rnd() * 1.6) * dpr));

        cFinal[i] = 'rgb(' + R + ',' + G + ',' + B + ')';
        const m = 0.35, sm = 0.72;
        cMid[i] = 'rgb(' + Math.round(R + (255 - R) * m) + ',' + Math.round(G + (255 - G) * m) + ',' + Math.round(B + (255 - B) * m) + ')';
        cStart[i] = 'rgb(' + Math.round(R + (255 - R) * sm) + ',' + Math.round(G + (255 - G) * sm) + ',' + Math.round(B + (255 - B) * sm) + ')';
        i++;
      }
    }
    n = i;

    /* sparkling dust just outside the moon's rim */
    const dr = mulberry32(31337), moonR = gw / 2;
    dust = [];
    const dustN = small ? 500 : 1100;
    for (let q = 0; q < dustN; q++) {
      const ang = dr() * 6.2832, rr = moonR * (1.01 + Math.pow(dr(), 2.4) * 0.2);
      dust.push({ x: cx + Math.cos(ang) * rr, y: cy + Math.sin(ang) * rr, s: Math.max(1, Math.round((0.7 + dr() * 1.1) * dpr)), a: 0.3 + dr() * 0.7, sp: 1 + dr() * 3, p: dr() * 6.28 });
    }

    /* soft clouds in the corners (rendered once) */
    cloudCv = document.createElement('canvas');
    const CS = 0.5;
    cloudCv.width = Math.round(W * CS); cloudCv.height = Math.round(H * CS);
    const cc = cloudCv.getContext('2d');
    const cr = mulberry32(99);
    const clusters = [[0.03, 1.02, 0.26], [0.98, 1.02, 0.28], [1.03, 0.7, 0.13], [-0.03, 0.82, 0.11], [0.93, 0.0, 0.09]];
    const unit = Math.min(cloudCv.width, cloudCv.height * 1.2);
    clusters.forEach(cl => {
      const ccx = cl[0] * cloudCv.width, ccy = cl[1] * cloudCv.height, spread = cl[2] * unit;
      for (let pass = 0; pass < 2; pass++) {
        const count = pass === 0 ? 60 : 70;
        for (let q = 0; q < count; q++) {
          const gx = (cr() + cr() + cr() - 1.5) * 1.3, gy = (cr() + cr() + cr() - 1.5) * 0.9;
          const bx = ccx + gx * spread, by = ccy + gy * spread * 0.8;
          const br = spread * (pass === 0 ? 0.35 + cr() * 0.4 : 0.14 + cr() * 0.22);
          const ox2 = pass === 0 ? 0 : -br * 0.3, oy2 = pass === 0 ? 0 : -br * 0.35;
          const g = cc.createRadialGradient(bx + ox2, by + oy2, 0, bx, by, br);
          if (pass === 0) { g.addColorStop(0, 'rgba(46,48,70,0.20)'); g.addColorStop(1, 'rgba(58,60,84,0)'); }
          else { g.addColorStop(0, 'rgba(100,104,140,0.085)'); g.addColorStop(1, 'rgba(120,124,160,0)'); }
          cc.fillStyle = g;
          cc.fillRect(bx - br, by - br, br * 2, br * 2);
        }
      }
    });

    /* stars */
    const sr = mulberry32(777);
    const count = Math.min(260, Math.round((W * H) / (dpr * dpr * 5500)));
    stars = [];
    for (let i = 0; i < count; i++) {
      stars.push({
        x: sr() * W, y: sr() * H,
        r: (0.6 + sr() * 1.4) * dpr,
        a: 0.25 + sr() * 0.65,
        sp: 0.6 + sr() * 1.8,
        p: sr() * 6.28,
        cross: sr() < 0.05
      });
    }

    /* position message + halo under/around the photograph */
    const imgBottomCss = (y0 + gh) / dpr;
    msg.style.top = Math.round(imgBottomCss + 18) + 'px';
    const gs = gw / dpr;
    glowEl.style.width = glowEl.style.height = gs + 'px';
    glowEl.style.left = (cx / dpr) + 'px';
    glowEl.style.top = (cy / dpr) + 'px';
    return true;
  }

  /* ---- drawing ---- */
  function drawSky(t) {
    skyCtx.clearRect(0, 0, W, H);

    const cf = clamp01((t - 1.2) / 3.5);
    if (cf > 0 && cloudCv) {
      skyCtx.globalAlpha = cf;
      const off = Math.sin(t * 0.06) * 8 * dpr;
      skyCtx.drawImage(cloudCv, off - 12 * dpr, 0, W + 24 * dpr, H);
      skyCtx.globalAlpha = 1;
    }

    const fade = clamp01((t - 0.9) / 2.2);
    skyCtx.fillStyle = '#fff';
    if (fade > 0) {
      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        const tw = 0.55 + 0.45 * Math.sin(t * s.sp + s.p);
        skyCtx.globalAlpha = s.a * tw * fade;
        const d = Math.max(1, Math.round(s.r));
        skyCtx.fillRect(Math.round(s.x), Math.round(s.y), d, d);
        if (s.cross) {
          const l = Math.round(s.r * 4);
          skyCtx.fillRect(Math.round(s.x - l), Math.round(s.y), l * 2 + d, 1);
          skyCtx.fillRect(Math.round(s.x), Math.round(s.y - l), 1, l * 2 + d);
        }
      }
    }

    const df = clamp01((t - ASSEMBLE_AT - 1.5 * SPEED) / (4 * SPEED));
    if (df > 0) {
      for (let i = 0; i < dust.length; i++) {
        const d = dust[i];
        skyCtx.globalAlpha = d.a * df * (0.5 + 0.5 * Math.sin(t * d.sp + d.p));
        skyCtx.fillRect(Math.round(d.x), Math.round(d.y), d.s, d.s);
      }
    }
    skyCtx.globalAlpha = 1;
  }

  function drawParticles(t) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, W, H);
    const driftAmp = 3 * dpr;
    const sparkle = [];
    const SP = Math.PI;

    for (let i = 0; i < n; i++) {
      if (t < appear[i]) continue;
      const local = (t - ASSEMBLE_AT - delay[i]) / dur[i];
      let x, y, s, col;

      if (local >= 1) {
        x = tx[i]; y = ty[i]; s = step; col = cFinal[i];
      } else if (local <= 0) {
        x = sx[i] + Math.sin(t * 0.9 + ph[i]) * driftAmp;
        y = sy[i] + Math.cos(t * 0.7 + ph[i]) * driftAmp;
        s = sz0[i]; col = cStart[i];
        if (i % 37 === 0) sparkle.push(x, y, 1);
      } else {
        const e = easeInOutCubic(local);
        const sw = Math.sin(SP * e);
        const dk = 1 - clamp01(local * 6);
        x = sx[i] + (tx[i] - sx[i]) * e + ox[i] * sw + Math.sin(t * 0.9 + ph[i]) * driftAmp * dk;
        y = sy[i] + (ty[i] - sy[i]) * e + oy[i] * sw + Math.cos(t * 0.7 + ph[i]) * driftAmp * dk;
        const grow = clamp01((local - 0.6) / 0.4);
        s = Math.round(flySize + (step - flySize) * grow);
        col = local < 0.45 ? cStart[i] : (local < 0.85 ? cMid[i] : cFinal[i]);
        if (i % 37 === 0) sparkle.push(x, y, 1 - local);
      }
      ctx.fillStyle = col;
      ctx.fillRect(Math.round(x), Math.round(y), s, s);
    }

    /* additive glow on a sparse subset */
    if (sparkle.length) {
      ctx.globalCompositeOperation = 'lighter';
      const g = 12 * dpr;
      for (let k = 0; k < sparkle.length; k += 3) {
        ctx.globalAlpha = 0.25 + 0.75 * sparkle[k + 2];
        ctx.drawImage(sprite, sparkle[k] - g / 2, sparkle[k + 1] - g / 2, g, g);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  function renderFinal() {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, W, H);
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = cFinal[i];
      ctx.fillRect(tx[i], ty[i], step, step);
    }
  }

  function finish() {
    done = true;
    renderFinal();
    glowEl.classList.add('on');
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => msg.classList.add('show'), 600);
  }

  /* ---- main loop ---- */
  function frame(now) {
    if (!t0) t0 = now;
    const t = (now - t0) / 1000;
    frameCount++;

    if (!done) {
      drawSky(t);
      drawParticles(t);
      if (t >= END_T) finish();
    } else if ((frameCount & 1) === 0) {
      drawSky(t);                 // only the stars keep twinkling (cheap, 30fps)
    }
    requestAnimationFrame(frame);
  }

  /* ---- resize ---- */
  let resizeTimer = null;
  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!img) return;
      if (build() && done) renderFinal();
    }, 180);
  }
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  /* ---- start ---- */
  function start() {
    if (!build()) return;
    requestAnimationFrame(frame);
  }

  function loadImg(src) {
    return new Promise(res => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => res(im);
      im.onerror = () => { console.error('Could not load ' + src + ' - check the assets folder.'); res(null); };
      im.src = src;
    });
  }
  Promise.all([loadImg(IMG_SRC), loadImg(MASK_SRC)]).then(([photo, mask]) => {
    if (!photo) return;
    img = photo; maskImg = mask;
    if (document.fonts && document.fonts.ready) {
      Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 800))]).then(start);
    } else start();
  });
})();

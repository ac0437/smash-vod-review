// Digit reader for the percent counters (a port of tools/python/hud.py and read_clip3.py).
//
// Input is the RGBA pixels of one player's reading area, already scaled to the 720p
// reference size by hud.js. The digits are found as bright or warm-colored shapes with a
// dark outline (toMasks + components), then each shape is matched against trained digit
// shapes (nearest). readPlayer puts the whole number and the decimal digit together.
function prepModels(M) {
  const o = {};
  for (const k of ["big", "dec"]) {
    const m = M[k];
    o[k] = { w: m.w, h: m.h, labels: m.labels, n: m.labels.length, cen: Float32Array.from(m.data) };
  }
  return o;
}
function toMasks(rgba, w, h) {
  const n = w * h,
    fill = new Uint8Array(n),
    dark = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4],
      g = rgba[i * 4 + 1],
      b = rgba[i * 4 + 2];
    const mx = Math.max(r, g, b),
      mn = Math.min(r, g, b),
      d = mx - mn;
    const v = mx,
      s = mx ? Math.round((255 * d) / mx) : 0;
    let hh = 0;
    if (d) {
      if (mx === r) hh = (60 * (g - b)) / d;
      else if (mx === g) hh = 120 + (60 * (b - r)) / d;
      else hh = 240 + (60 * (r - g)) / d;
      if (hh < 0) hh += 360;
      hh = Math.round(hh / 2);
    }
    const white = s < 90 && v > 215,
      warm = (hh < 40 || hh > 160) && s >= 90 && v > 140;
    fill[i] = white || warm ? 1 : 0;
    dark[i] = v < 70 ? 1 : 0;
  }
  // dilate dark by 3x3 (separable)
  const hd = new Uint8Array(n),
    dd = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      hd[o + x] = dark[o + x] | (x > 0 ? dark[o + x - 1] : 0) | (x < w - 1 ? dark[o + x + 1] : 0);
    }
  }
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      dd[o + x] = hd[o + x] | (y > 0 ? hd[o - w + x] : 0) | (y < h - 1 ? hd[o + w + x] : 0);
    }
  }
  return { fill, dd };
}
function components(fill, dd, w, h, minFrac = 0.55) {
  const n = w * h,
    lab = new Int32Array(n),
    stack = new Int32Array(n);
  let id = 0;
  const out = [];
  const stamp = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (!fill[s] || lab[s]) continue;
    id++;
    let sp = 0;
    stack[sp++] = s;
    lab[s] = id;
    let minx = w,
      maxx = 0,
      miny = h,
      maxy = 0,
      area = 0;
    const px = [];
    while (sp) {
      const p = stack[--sp];
      px.push(p);
      area++;
      const y = (p / w) | 0,
        x = p - y * w;
      if (x < minx) minx = x;
      if (x > maxx) maxx = x;
      if (y < miny) miny = y;
      if (y > maxy) maxy = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (fill[q] && !lab[q]) {
            lab[q] = id;
            stack[sp++] = q;
          }
        }
      }
    }
    const cw = maxx - minx + 1,
      ch = maxy - miny + 1;
    if (area < 12 || ch < 5 || ch > 56 || cw > 50) continue;
    let ring = 0,
      rd = 0;
    for (const p of px) {
      const y = (p / w) | 0,
        x = p - y * w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (lab[q] !== id && stamp[q] !== id) {
            stamp[q] = id;
            ring++;
            if (dd[q]) rd++;
          }
        }
      }
    }
    if (rd / Math.max(1, ring) < minFrac) continue;
    const g = new Uint8Array(cw * ch);
    for (const p of px) {
      const y = (p / w) | 0,
        x = p - y * w;
      g[(y - miny) * cw + (x - minx)] = 1;
    }
    out.push({ x: minx, y: miny, w: cw, h: ch, a: area, g });
  }
  return out;
}
function areaResize(g, sw, sh, dw, dh) {
  // INTER_AREA style: weights = overlap of source pixel spans with each destination pixel span
  const tmp = new Float32Array(dw * sh);
  const sx = sw / dw,
    sy = sh / dh;
  for (let y = 0; y < sh; y++)
    for (let x = 0; x < dw; x++) {
      const a = x * sx,
        b = (x + 1) * sx;
      let s = 0,
        ws = 0;
      for (let i = Math.floor(a); i < Math.ceil(b) && i < sw; i++) {
        const o = Math.min(b, i + 1) - Math.max(a, i);
        s += g[y * sw + i] * o;
        ws += o;
      }
      tmp[y * dw + x] = s / ws;
    }
  const out = new Float32Array(dw * dh);
  for (let x = 0; x < dw; x++)
    for (let y = 0; y < dh; y++) {
      const a = y * sy,
        b = (y + 1) * sy;
      let s = 0,
        ws = 0;
      for (let i = Math.floor(a); i < Math.ceil(b) && i < sh; i++) {
        const o = Math.min(b, i + 1) - Math.max(a, i);
        s += tmp[i * dw + x] * o;
        ws += o;
      }
      out[y * dw + x] = Math.round((255 * s) / ws) / 255;
    }
  return out;
}
function nearest(c, model) {
  const v = areaResize(c.g, c.w, c.h, model.w, model.h),
    D = model.w * model.h;
  let best = 1e9,
    bi = 0;
  for (let k = 0; k < model.n; k++) {
    let d = 0;
    const o = k * D;
    for (let i = 0; i < D; i++) {
      const t = model.cen[o + i] - v[i];
      d += t * t;
      if (d >= best) break;
    }
    if (d < best) {
      best = d;
      bi = k;
    }
  }
  return [model.labels[bi] || "?", best];
}
function readPlayer(rgba, w, h, xdec, M, DT = 22) {
  const { fill, dd } = toMasks(rgba, w, h);
  const comps = components(fill, dd, w, h);
  const bigs = comps.filter((c) => c.h >= 36 && c.w <= 40).sort((a, b) => a.x - b.x);
  if (!bigs.length) return null;
  const chain = [bigs[bigs.length - 1]];
  for (let i = bigs.length - 2; i >= 0; i--) {
    const c = bigs[i];
    const gap = chain[0].x - (c.x + c.w);
    if (gap <= 14) chain.unshift(c);
    else break;
  }
  let digs = "";
  for (const c of chain) {
    const [l, d] = nearest(c, M.big);
    if (l === "?" || d > 20) return null;
    digs += l;
  }
  const decs = comps.filter(
    (c) => c.h >= 13 && c.h <= 20 && Math.abs(c.x - xdec) <= 9 && c.w <= 16,
  );
  if (!decs.length) return null;
  const [l, d] = nearest(decs[0], M.dec);
  if (l === "?" || d > DT) return null;
  return Math.round((parseInt(digs, 10) + parseInt(l, 10) / 10) * 10) / 10;
}

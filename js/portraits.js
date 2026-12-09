// Character recognition from the HUD portrait next to each percent.
// faceFeat turns a portrait crop (positioned by hud.js) into an 18x23 edge fingerprint;
// recognize compares it with the fingerprints of characters the app already knows.
const FW = 18,
  FH = 23,
  FACE_MAX = 0.8;
function faceFeat(rgba, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++)
    g[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  const P = (x, y) => {
    if (x < 0) x = -x;
    if (x >= w) x = 2 * w - 2 - x;
    if (y < 0) y = -y;
    if (y >= h) y = 2 * h - 2 - y;
    return g[y * w + x];
  };
  const m = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const gx =
        P(x + 1, y - 1) +
        2 * P(x + 1, y) +
        P(x + 1, y + 1) -
        (P(x - 1, y - 1) + 2 * P(x - 1, y) + P(x - 1, y + 1));
      const gy =
        P(x - 1, y + 1) +
        2 * P(x, y + 1) +
        P(x + 1, y + 1) -
        (P(x - 1, y - 1) + 2 * P(x, y - 1) + P(x + 1, y - 1));
      m[y * w + x] = Math.sqrt(gx * gx + gy * gy);
    }
  const t = new Float32Array(FW * FH),
    sx = w / FW,
    sy = h / FH;
  for (let Y = 0; Y < FH; Y++)
    for (let X = 0; X < FW; X++) {
      let s = 0,
        ws = 0;
      const ax = X * sx,
        bx = (X + 1) * sx,
        ay = Y * sy,
        by = (Y + 1) * sy;
      for (let y = Math.floor(ay); y < Math.ceil(by) && y < h; y++) {
        const oy = Math.min(by, y + 1) - Math.max(ay, y);
        for (let x = Math.floor(ax); x < Math.ceil(bx) && x < w; x++) {
          const o = (Math.min(bx, x + 1) - Math.max(ax, x)) * oy;
          s += m[y * w + x] * o;
          ws += o;
        }
      }
      t[Y * FW + X] = s / ws;
    }
  let mu = 0;
  for (const x of t) mu += x;
  mu /= t.length;
  let sd = 0;
  for (const x of t) sd += (x - mu) * (x - mu);
  sd = Math.sqrt(sd / t.length) + 1e-6;
  for (let i = 0; i < t.length; i++) t[i] = (t[i] - mu) / sd;
  return t;
}
function faceDist(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s / a.length);
}
function faceMedian(list) {
  const n = list[0].length,
    out = new Array(n);
  for (let i = 0; i < n; i++) {
    const v = list.map((f) => f[i]).sort((x, y) => x - y);
    out[i] = v[v.length >> 1];
  }
  return out;
}
function recognize(f, known) {
  let best = null,
    bd = 1e9;
  for (const k of known) {
    const d = faceDist(f, k.f);
    if (d < bd) {
      bd = d;
      best = k;
    }
  }
  return best && bd <= FACE_MAX ? { name: best.name, d: bd } : null;
}

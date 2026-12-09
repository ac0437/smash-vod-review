// Character recognition from the HUD portrait next to each percent counter.
//
// portraitFingerprint turns a portrait crop (positioned by hud.js) into a small "edge map":
// how strongly the brightness changes at each point, shrunk to 18x23 and normalized. Edges
// stay the same when the portrait's background color or the video's brightness changes, so
// the same character gives nearly the same fingerprint in every video.
// recognizeCharacter compares a fingerprint with the ones the app already knows.

const FINGERPRINT_W = 18,
  FINGERPRINT_H = 23;
// Same character: about 0.4 apart. Different characters: about 1.3. Anything above this
// counts as unknown.
const MAX_MATCH_DISTANCE = 0.8;

function portraitFingerprint(rgba, width, height) {
  // brightness of each pixel
  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++)
    gray[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  // reads past the border are mirrored back inside, as OpenCV does
  const at = (x, y) => {
    if (x < 0) x = -x;
    if (x >= width) x = 2 * width - 2 - x;
    if (y < 0) y = -y;
    if (y >= height) y = 2 * height - 2 - y;
    return gray[y * width + x];
  };

  // edge strength (Sobel filter)
  const edges = new Float32Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const dx =
        at(x + 1, y - 1) +
        2 * at(x + 1, y) +
        at(x + 1, y + 1) -
        (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy =
        at(x - 1, y + 1) +
        2 * at(x, y + 1) +
        at(x + 1, y + 1) -
        (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      edges[y * width + x] = Math.sqrt(dx * dx + dy * dy);
    }

  // shrink to fingerprint size, averaging over areas
  const out = new Float32Array(FINGERPRINT_W * FINGERPRINT_H);
  const cellW = width / FINGERPRINT_W,
    cellH = height / FINGERPRINT_H;
  for (let cy = 0; cy < FINGERPRINT_H; cy++)
    for (let cx = 0; cx < FINGERPRINT_W; cx++) {
      const x0 = cx * cellW,
        x1 = (cx + 1) * cellW,
        y0 = cy * cellH,
        y1 = (cy + 1) * cellH;
      let sum = 0,
        weight = 0;
      for (let y = Math.floor(y0); y < Math.ceil(y1) && y < height; y++) {
        const overlapY = Math.min(y1, y + 1) - Math.max(y0, y);
        for (let x = Math.floor(x0); x < Math.ceil(x1) && x < width; x++) {
          const overlap = (Math.min(x1, x + 1) - Math.max(x0, x)) * overlapY;
          sum += edges[y * width + x] * overlap;
          weight += overlap;
        }
      }
      out[cy * FINGERPRINT_W + cx] = sum / weight;
    }

  // normalize to mean 0 and standard deviation 1
  let mean = 0;
  for (const v of out) mean += v;
  mean /= out.length;
  let variance = 0;
  for (const v of out) variance += (v - mean) * (v - mean);
  const spread = Math.sqrt(variance / out.length) + 1e-6;
  for (let i = 0; i < out.length; i++) out[i] = (out[i] - mean) / spread;
  return out;
}

// Root-mean-square difference between two fingerprints.
function fingerprintDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum / a.length);
}

// Combines fingerprints taken on several frames, value by value, so one frame with a
// character or an effect in front of the portrait doesn't spoil the result.
function medianFingerprint(list) {
  const size = list[0].length,
    out = new Array(size);
  for (let i = 0; i < size; i++) {
    const values = list.map((f) => f[i]).sort((x, y) => x - y);
    out[i] = values[values.length >> 1];
  }
  return out;
}

// known: [{ name, f }] where f is a fingerprint. Returns { name, distance } or null.
function recognizeCharacter(fingerprint, known) {
  let best = null,
    bestDistance = Infinity;
  for (const k of known) {
    const d = fingerprintDistance(fingerprint, k.f);
    if (d < bestDistance) {
      bestDistance = d;
      best = k;
    }
  }
  return best && bestDistance <= MAX_MATCH_DISTANCE
    ? { name: best.name, distance: bestDistance }
    : null;
}

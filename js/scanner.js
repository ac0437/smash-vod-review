// Digit reader for the percent counters (a port of tools/python/hud.py and read_clip3.py).
//
// Input is the RGBA pixels of one player's reading area, already scaled to the 720p
// reference size by hud.js. Reading happens in three steps:
//   1. findDigitMasks: mark pixels that look like digit fill (white or warm-colored) and
//      pixels that look like the dark outline drawn around every HUD digit.
//   2. findOutlinedShapes: group fill pixels into shapes and keep the ones that are mostly
//      surrounded by outline. That throws away most of the stage behind the HUD.
//   3. readPercent: pick the big whole-number digits and the small decimal digit, and match
//      each against trained digit shapes (matchDigit).

// Size limits for the shapes, at reference scale.
const BIG_DIGIT = { minHeight: 36, maxWidth: 40, maxGapBetween: 14 };
const DECIMAL_DIGIT = { minHeight: 13, maxHeight: 20, maxWidth: 16, maxOffset: 9 };
const SHAPE = { minArea: 12, minHeight: 5, maxHeight: 56, maxWidth: 50, minOutlined: 0.55 };
// How far a digit may be from its closest trained shape before the reading is rejected.
const MAX_BIG_DISTANCE = 20;
const MAX_DECIMAL_DISTANCE = 22;

// Turns the raw model data (js/data/models.js) into typed arrays for fast matching.
// Each model is a set of trained shapes ("centroids"), each with a digit label.
function prepareDigitModels(raw) {
  const models = {};
  for (const kind of ["big", "dec"]) {
    const m = raw[kind];
    models[kind] = {
      width: m.w,
      height: m.h,
      labels: m.labels,
      count: m.labels.length,
      centroids: Float32Array.from(m.data),
    };
  }
  return models;
}

// Step 1. Returns two masks, one byte per pixel:
//   fill:    1 where the pixel could be digit fill (near-white, or saturated red/orange/yellow
//            as the percent changes color with damage)
//   outline: 1 where the pixel is dark, or next to a dark pixel
// The color thresholds use OpenCV's HSV scale (hue 0-180, saturation and value 0-255) so they
// match the Python reader the models were trained with.
function findDigitMasks(rgba, width, height) {
  const count = width * height;
  const fill = new Uint8Array(count);
  const dark = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const r = rgba[i * 4],
      g = rgba[i * 4 + 1],
      b = rgba[i * 4 + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    const value = max;
    const saturation = max ? Math.round((255 * chroma) / max) : 0;
    let hue = 0;
    if (chroma) {
      if (max === r) hue = (60 * (g - b)) / chroma;
      else if (max === g) hue = 120 + (60 * (b - r)) / chroma;
      else hue = 240 + (60 * (r - g)) / chroma;
      if (hue < 0) hue += 360;
      hue = Math.round(hue / 2);
    }
    const isWhite = saturation < 90 && value > 215;
    const isWarm = (hue < 40 || hue > 160) && saturation >= 90 && value > 140;
    fill[i] = isWhite || isWarm ? 1 : 0;
    dark[i] = value < 70 ? 1 : 0;
  }
  return { fill, outline: grow3x3(dark, width, height) };
}

// Marks every pixel that has a marked pixel within its 3x3 neighborhood (a dilation),
// done as a horizontal pass and then a vertical pass.
function grow3x3(mask, width, height) {
  const across = new Uint8Array(width * height);
  const grown = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const left = x > 0 ? mask[row + x - 1] : 0;
      const right = x < width - 1 ? mask[row + x + 1] : 0;
      across[row + x] = mask[row + x] | left | right;
    }
  }
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const up = y > 0 ? across[row - width + x] : 0;
      const down = y < height - 1 ? across[row + width + x] : 0;
      grown[row + x] = across[row + x] | up | down;
    }
  }
  return grown;
}

// Step 2. Groups touching fill pixels (8-connected) into shapes and returns the ones of a
// digit-like size whose border is mostly outline. Each shape is
//   { x, y, width, height, area, pixels }
// where pixels is a width*height mask of the shape cut out of its bounding box.
function findOutlinedShapes(fill, outline, width, height) {
  const count = width * height;
  const shapeId = new Int32Array(count); // which shape each pixel belongs to (0 = none yet)
  const borderSeen = new Int32Array(count); // last shape that counted this pixel as border
  const stack = new Int32Array(count);
  const shapes = [];
  let id = 0;

  // visits the 8 neighbors of pixel p that lie inside the image
  const forEachNeighbor = (p, visit) => {
    const y = (p / width) | 0,
      x = p - y * width;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= height) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= width) continue;
        visit(ny * width + nx);
      }
    }
  };

  for (let start = 0; start < count; start++) {
    if (!fill[start] || shapeId[start]) continue;

    // flood-fill one shape
    id++;
    const members = [];
    let top = 0;
    stack[top++] = start;
    shapeId[start] = id;
    let minX = width,
      maxX = 0,
      minY = height,
      maxY = 0;
    while (top) {
      const p = stack[--top];
      members.push(p);
      const y = (p / width) | 0,
        x = p - y * width;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      forEachNeighbor(p, (q) => {
        if (fill[q] && !shapeId[q]) {
          shapeId[q] = id;
          stack[top++] = q;
        }
      });
    }

    const w = maxX - minX + 1,
      h = maxY - minY + 1;
    const area = members.length;
    if (area < SHAPE.minArea || h < SHAPE.minHeight || h > SHAPE.maxHeight || w > SHAPE.maxWidth)
      continue;

    // how much of the ring of pixels around the shape is outline
    let border = 0,
      outlined = 0;
    for (const p of members) {
      forEachNeighbor(p, (q) => {
        if (shapeId[q] !== id && borderSeen[q] !== id) {
          borderSeen[q] = id;
          border++;
          if (outline[q]) outlined++;
        }
      });
    }
    if (outlined / Math.max(1, border) < SHAPE.minOutlined) continue;

    const pixels = new Uint8Array(w * h);
    for (const p of members) {
      const y = (p / width) | 0,
        x = p - y * width;
      pixels[(y - minY) * w + (x - minX)] = 1;
    }
    shapes.push({ x: minX, y: minY, width: w, height: h, area, pixels });
  }
  return shapes;
}

// Resizes a mask to the model's size by averaging over areas (like OpenCV's INTER_AREA):
// each output pixel is the overlap-weighted mean of the input pixels it covers.
// Returns values from 0 to 1, rounded to 1/255 steps as an 8-bit image would be.
function resizeByArea(mask, srcW, srcH, dstW, dstH) {
  const stepX = srcW / dstW,
    stepY = srcH / dstH;
  const averageSpan = (from, to, limit, valueAt) => {
    let sum = 0,
      weight = 0;
    for (let i = Math.floor(from); i < Math.ceil(to) && i < limit; i++) {
      const overlap = Math.min(to, i + 1) - Math.max(from, i);
      sum += valueAt(i) * overlap;
      weight += overlap;
    }
    return sum / weight;
  };
  const columns = new Float32Array(dstW * srcH); // after resizing horizontally
  for (let y = 0; y < srcH; y++)
    for (let x = 0; x < dstW; x++)
      columns[y * dstW + x] = averageSpan(
        x * stepX,
        (x + 1) * stepX,
        srcW,
        (i) => mask[y * srcW + i],
      );
  const out = new Float32Array(dstW * dstH);
  for (let x = 0; x < dstW; x++)
    for (let y = 0; y < dstH; y++) {
      const v = averageSpan(y * stepY, (y + 1) * stepY, srcH, (i) => columns[i * dstW + x]);
      out[y * dstW + x] = Math.round(255 * v) / 255;
    }
  return out;
}

// Returns [label, distance] for the trained shape closest to this shape. The distance is
// the sum of squared pixel differences at model size; "?" marks shapes that aren't digits.
function matchDigit(shape, model) {
  const sample = resizeByArea(shape.pixels, shape.width, shape.height, model.width, model.height);
  const size = model.width * model.height;
  let bestDistance = 1e9,
    bestIndex = 0;
  for (let k = 0; k < model.count; k++) {
    let distance = 0;
    const offset = k * size;
    for (let i = 0; i < size; i++) {
      const diff = model.centroids[offset + i] - sample[i];
      distance += diff * diff;
      if (distance >= bestDistance) break; // already worse than the best one
    }
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = k;
    }
  }
  return [model.labels[bestIndex] || "?", bestDistance];
}

// Step 3. Reads one counter. `decimalX` is where the decimal digit's left edge should be.
// Returns the percent (for example 37.4), or null if it can't be read in this frame
// (hidden by the damage flash, covered by a character, and so on).
function readPercent(rgba, width, height, decimalX, models) {
  const { fill, outline } = findDigitMasks(rgba, width, height);
  const shapes = findOutlinedShapes(fill, outline, width, height);

  // whole number: the rightmost big digit plus any big digits right next to it
  const bigs = shapes
    .filter((s) => s.height >= BIG_DIGIT.minHeight && s.width <= BIG_DIGIT.maxWidth)
    .sort((a, b) => a.x - b.x);
  if (!bigs.length) return null;
  const number = [bigs[bigs.length - 1]];
  for (let i = bigs.length - 2; i >= 0; i--) {
    const gap = number[0].x - (bigs[i].x + bigs[i].width);
    if (gap > BIG_DIGIT.maxGapBetween) break;
    number.unshift(bigs[i]);
  }
  let digits = "";
  for (const shape of number) {
    const [label, distance] = matchDigit(shape, models.big);
    if (label === "?" || distance > MAX_BIG_DISTANCE) return null;
    digits += label;
  }

  // decimal: a small digit at the expected spot
  const decimal = shapes.find(
    (s) =>
      s.height >= DECIMAL_DIGIT.minHeight &&
      s.height <= DECIMAL_DIGIT.maxHeight &&
      Math.abs(s.x - decimalX) <= DECIMAL_DIGIT.maxOffset &&
      s.width <= DECIMAL_DIGIT.maxWidth,
  );
  if (!decimal) return null;
  const [label, distance] = matchDigit(decimal, models.dec);
  if (label === "?" || distance > MAX_DECIMAL_DISTANCE) return null;

  return Math.round((parseInt(digits, 10) + parseInt(label, 10) / 10) * 10) / 10;
}

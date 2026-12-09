// HUD layout: where each player's percent counter and portrait sit in the video.
//
// The digit reader (scanner.js) was trained on 1280x720 recordings, so it expects a
// "reading area" of a fixed size around each percent counter. A layout stores, for each
// side of the screen, where that reading area is in the actual video and how much bigger
// or smaller it is. Each video frame is cropped there and scaled back to the reference
// size before it is read, so any resolution or HUD position works the same way.
//
// A side's position is an "anchor": { right, top, scale }, in video pixels.
//   right: the right edge of the reading area (just past the % sign)
//   top:   the top of the reading area
//   scale: how many video pixels one reference pixel covers (1 for 720p, 1.5 for 1080p)

const SIDE_NAMES = ["left", "right"];

// Geometry of a percent counter at reference scale, measured on 720p recordings.
// Positions are relative to the reading area's right edge (x) and top (y).
const REF = {
  areaHeight: 74,
  areaWidth: [175, 135], // the left side has more room to its left
  decimalLeft: -45, // left edge of the small decimal digit
  decimalTop: 46,
  decimalHeight: 16,
  bigTop: 19, // top of the big whole-number digits
  bigHeight: 42,
  bigGapToDecimal: 4, // space between the last big digit and the decimal digit
  portrait: { left: -214, right: -142, top: -6, bottom: 86 },
  portraitSize: [72, 92],
};

// Where the counters sit in a standard 1280x720 recording.
const LAYOUT_720 = [
  { right: 480, top: 598, scale: 1 },
  { right: 975, top: 598, scale: 1 },
];

// The 720p layout stretched to another video size. Right for any recording of the
// full game screen, whatever its resolution.
function defaultLayout(videoWidth, videoHeight) {
  const sx = videoWidth / 1280,
    sy = videoHeight / 720;
  return LAYOUT_720.map((a) => ({ right: a.right * sx, top: a.top * sy, scale: sy }));
}

function readingRect(side, anchor) {
  const w = REF.areaWidth[side] * anchor.scale;
  return { x: anchor.right - w, y: anchor.top, w, h: REF.areaHeight * anchor.scale };
}

function portraitRect(anchor) {
  const p = REF.portrait,
    s = anchor.scale;
  return {
    x: anchor.right + p.left * s,
    y: anchor.top + p.top * s,
    w: (p.right - p.left) * s,
    h: (p.bottom - p.top) * s,
  };
}

// Reads both counters (and, on request, both portraits) from a video frame.
// `source` is anything drawImage accepts: the playing <video>, or a canvas holding a frame.
class FrameReader {
  constructor(layout, models) {
    this.layout = layout;
    this.models = models;
    this.areas = [0, 1].map((side) => makeCanvas(REF.areaWidth[side], REF.areaHeight));
    this.portraits = [0, 1].map(() => makeCanvas(...REF.portraitSize));
  }

  // Returns [leftPercent, rightPercent]; a value is null when it can't be read this frame.
  readPercents(source) {
    return [0, 1].map((side) => {
      const r = readingRect(side, this.layout[side]);
      const { ctx, canvas } = this.areas[side];
      ctx.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decimalX = canvas.width + REF.decimalLeft;
      return readPercent(img.data, img.width, img.height, decimalX, this.models);
    });
  }

  // Returns the two portrait fingerprints (see portraits.js).
  readPortraits(source) {
    return [0, 1].map((side) => {
      const r = portraitRect(this.layout[side]);
      const { ctx, canvas } = this.portraits[side];
      ctx.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return portraitFingerprint(img.data, img.width, img.height);
    });
  }
}

function makeCanvas(w, h) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  return { canvas, ctx: canvas.getContext("2d", { willReadFrequently: true }) };
}

// Turns a rough box the user drew around one percent counter into an exact anchor.
//
// It tries a range of scales. At each one it shrinks or enlarges the box to reference
// size and looks for the counter's signature: a big digit followed, 4 px later, by a
// small decimal digit whose top sits 27 px lower. The best match fixes the scale and
// position. Returns { anchor, value } or null when no counter is found in the box.
function snapToCounter(frame, box, side, models) {
  const margin = 0.35;
  const crop = {
    x: Math.max(0, box.x - box.w * margin),
    y: Math.max(0, box.y - box.h * margin),
  };
  crop.w = Math.min(frame.width - crop.x, box.w * (1 + 2 * margin));
  crop.h = Math.min(frame.height - crop.y, box.h * (1 + 2 * margin));

  // A box drawn around "0.0%" is usually 1.0 to 1.8 times the big-digit height.
  const minScale = Math.max(0.15, box.h / (REF.bigHeight * 2.6));
  const maxScale = box.h / (REF.bigHeight * 0.6);

  let best = null;
  for (let s = minScale; s <= maxScale; s *= 1.03) {
    const w = Math.round(crop.w / s),
      h = Math.round(crop.h / s);
    if (w < 20 || h < 20 || w * h > 1500000) continue;
    const { ctx } = makeCanvas(w, h);
    ctx.drawImage(frame, crop.x, crop.y, crop.w, crop.h, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const { fill, outline } = findDigitMasks(img.data, w, h);
    const shapes = findOutlinedShapes(fill, outline, w, h);
    const bigs = shapes.filter((c) => c.height >= 36 && c.height <= 50 && c.width <= 40);
    const decimals = shapes.filter((c) => c.height >= 13 && c.height <= 20 && c.width <= 16);
    for (const d of decimals) {
      for (const b of bigs) {
        const gap = d.x - (b.x + b.width);
        const drop = d.y - b.y;
        if (Math.abs(gap - REF.bigGapToDecimal) > 4) continue;
        if (Math.abs(drop - (REF.decimalTop - REF.bigTop)) > 4) continue;
        const score =
          Math.abs(b.height - REF.bigHeight) +
          Math.abs(d.height - REF.decimalHeight) +
          Math.abs(drop - (REF.decimalTop - REF.bigTop));
        if (best && score >= best.score) continue;
        best = {
          score,
          anchor: {
            right: crop.x + (d.x - REF.decimalLeft) * s,
            top: crop.y + (b.y - REF.bigTop) * s,
            scale: s,
          },
        };
      }
    }
  }
  if (!best) return null;
  // Confirm the reader can read the number with the snapped anchor.
  const layout = [best.anchor, best.anchor];
  const value = new FrameReader(layout, models).readPercents(frame)[side];
  return { anchor: best.anchor, value };
}

// Once both sides are set, the distance between the two counters gives the scale much
// more precisely than one digit's height (they are 495 px apart in a 720p recording).
function refineScale(layout) {
  const [a, b] = layout;
  if (!a || !b) return layout;
  const s = (b.right - a.right) / (LAYOUT_720[1].right - LAYOUT_720[0].right);
  const close = (x) => Math.abs(s - x.scale) / x.scale < 0.12;
  if (!(s > 0) || !close(a) || !close(b)) return layout;
  return layout.map((x) => ({ ...x, scale: s }));
}

// Copies the current frame of a video element into a canvas at full resolution.
function grabFrame(video) {
  const { canvas, ctx } = makeCanvas(video.videoWidth, video.videoHeight);
  ctx.drawImage(video, 0, 0);
  return canvas;
}

// Seeks a hidden copy of the video to a few points and counts how often each counter
// can be read with the given layout. Used to decide whether a layout fits a video
// before spending a full scan on it.
async function checkLayout(url, layout, models, samples = 8) {
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.src = url;
  await new Promise((res, rej) => {
    video.onloadeddata = res;
    video.onerror = () => rej(new Error("This browser could not decode the video."));
  });
  const reader = new FrameReader(layout, models);
  const hits = [0, 0];
  for (let i = 0; i < samples; i++) {
    video.currentTime = video.duration * (0.08 + (0.84 * i) / Math.max(1, samples - 1));
    await new Promise((res) => (video.onseeked = res));
    await new Promise((res) => setTimeout(res, 30));
    const frame = grabFrame(video);
    reader.readPercents(frame).forEach((v, side) => {
      if (v != null) hits[side]++;
    });
  }
  video.removeAttribute("src");
  video.load();
  return { hits, samples, ok: hits[0] >= 3 && hits[1] >= 3 };
}

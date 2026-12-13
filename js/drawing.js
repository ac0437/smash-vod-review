// Drawing on the video, in the style of Excalidraw: pen, laser, rectangle, diamond, circle,
// arrow, line and text, plus select (move, delete) and eraser.
//
// Every drawing belongs to the video frame it was drawn on. When the video is paused on that
// frame (or one frame either side) the drawing shows and can be edited. During playback it
// shows for DRAWING_HOLD_S seconds as the video passes that moment, fading out at the end.
// The laser leaves a glowing trail that fades on its own and is never saved.
//
// Drawings are saved per match as { <frame>: [shape, ...] }. Shape positions are fractions of
// the video's width and height (0 to 1), so they line up at any player size. Shapes are
//   { type: "pen", points: [[x, y], ...], color }
//   { type: "rect" | "diamond" | "ellipse" | "arrow" | "line", x1, y1, x2, y2, color }
//   { type: "text", x, y, text, color }

const DRAWING_HOLD_S = 1.2; // how long a drawing stays up while the video plays past it
const DRAWING_FADE_S = 0.4; // the last part of that, fading out
const LASER_FADE_MS = 900;
const STROKE = 0.005; // line width, as a fraction of the video's height
const TEXT_SIZE = 0.045; // text height, as a fraction of the video's height
const HIT_DISTANCE_PX = 8; // how close a click must be to a shape to pick it
const DRAW_COLORS = ["#ff4d4d", "#ffd23f", "#4dd2ff", "#7cfc6a", "#ffffff"];

const drawCanvas = $("draw-canvas");
const drawCtx = drawCanvas.getContext("2d");

const drawing = {
  frames: {}, // the match's drawings: { frame: [shape, ...] }
  active: false, // the toolbar is open and the pointer draws
  tool: "pen",
  color: DRAW_COLORS[0],
  draft: null, // the shape being drawn right now
  selected: null, // { frame, index } of the selected shape
  dragFrom: null, // where a move started, for the select tool
  laser: [], // [{ x, y, at }] points of the laser trail
  undo: [], // [{ frame, shapes }] snapshots taken before each change
};

// ---------- storage ----------

const drawingKey = (match) => "vod-draw-" + match.id;

function loadDrawings(match) {
  drawing.frames = match ? storage.getJSON(drawingKey(match), {}) : {};
  drawing.selected = null;
  drawing.undo = [];
  renderDrawings();
}

function saveDrawings() {
  if (!app.match) return;
  for (const frame of Object.keys(drawing.frames))
    if (!drawing.frames[frame].length) delete drawing.frames[frame];
  storage.setJSON(drawingKey(app.match), drawing.frames);
  renderTrack(); // the timeline shows a marker per drawn frame
}

// Frames that have drawings, as numbers, for the timeline markers.
function drawnFrames() {
  return Object.keys(drawing.frames)
    .map(Number)
    .filter((f) => drawing.frames[f].length);
}

// ---------- which frame we're on ----------

const currentFrame = () => Math.round((video.currentTime || 0) * fps());

// The frame whose drawings are editable now: the current frame, or a drawn frame one frame
// away (stepping can land a frame off).
function editFrame() {
  const now = currentFrame();
  for (const f of [now, now - 1, now + 1])
    if (drawing.frames[f] && drawing.frames[f].length) return f;
  return now;
}

// The drawings to show at this moment, each with its opacity.
function visibleDrawings() {
  const shown = [];
  if (video.paused || drawing.active) {
    const f = editFrame();
    if (drawing.frames[f]) shown.push({ frame: f, alpha: 1 });
    return shown;
  }
  const now = video.currentTime;
  for (const f of drawnFrames()) {
    const since = now - f / fps();
    if (since < -0.5 / fps() || since > DRAWING_HOLD_S) continue;
    const fadeStart = DRAWING_HOLD_S - DRAWING_FADE_S;
    shown.push({
      frame: f,
      alpha: since < fadeStart ? 1 : 1 - (since - fadeStart) / DRAWING_FADE_S,
    });
  }
  return shown;
}

// ---------- screen <-> video coordinates ----------

// Where the video picture sits inside the player (it's letterboxed to keep its shape).
function videoBox() {
  const width = drawCanvas.clientWidth,
    height = drawCanvas.clientHeight;
  const vw = video.videoWidth || 16,
    vh = video.videoHeight || 9;
  const scale = Math.min(width / vw, height / vh);
  const w = vw * scale,
    h = vh * scale;
  return { left: (width - w) / 2, top: (height - h) / 2, width: w, height: h };
}

function toScreen(x, y, box = videoBox()) {
  return [box.left + x * box.width, box.top + y * box.height];
}

function fromPointer(event) {
  const rect = drawCanvas.getBoundingClientRect(),
    box = videoBox();
  return [
    (event.clientX - rect.left - box.left) / box.width,
    (event.clientY - rect.top - box.top) / box.height,
  ];
}

// ---------- drawing the shapes ----------

let redrawQueued = false;
function renderDrawings() {
  if (redrawQueued) return;
  redrawQueued = true;
  requestAnimationFrame(() => {
    redrawQueued = false;
    paintDrawings();
  });
}

function paintDrawings() {
  const ratio = window.devicePixelRatio || 1;
  const width = drawCanvas.clientWidth,
    height = drawCanvas.clientHeight;
  if (
    drawCanvas.width !== Math.round(width * ratio) ||
    drawCanvas.height !== Math.round(height * ratio)
  ) {
    drawCanvas.width = Math.round(width * ratio);
    drawCanvas.height = Math.round(height * ratio);
  }
  drawCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
  drawCtx.clearRect(0, 0, width, height);
  const box = videoBox();

  for (const { frame, alpha } of visibleDrawings()) {
    drawCtx.globalAlpha = alpha;
    drawing.frames[frame].forEach((shape, index) => {
      paintShape(shape, box);
      const sel = drawing.selected;
      if (drawing.active && sel && sel.frame === frame && sel.index === index)
        paintSelection(shape, box);
    });
  }
  drawCtx.globalAlpha = 1;
  if (drawing.draft) paintShape(drawing.draft, box);
  paintLaser(box);
}

function paintShape(shape, box) {
  const ctx = drawCtx;
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = shape.color;
  ctx.lineWidth = Math.max(2, STROKE * box.height);
  ctx.lineCap = ctx.lineJoin = "round";
  // a dark edge keeps light colors visible on bright stages
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 3;

  if (shape.type === "text") {
    const [x, y] = toScreen(shape.x, shape.y, box);
    ctx.font = `600 ${Math.round(TEXT_SIZE * box.height)}px "Segoe Print", "Comic Sans MS", system-ui, sans-serif`;
    ctx.textBaseline = "top";
    shape.text
      .split("\n")
      .forEach((line, i) => ctx.fillText(line, x, y + i * TEXT_SIZE * box.height * 1.2));
    ctx.restore();
    return;
  }

  ctx.beginPath();
  if (shape.type === "pen") {
    shape.points.forEach(([px, py], i) => {
      const [x, y] = toScreen(px, py, box);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    if (shape.points.length === 1)
      ctx.lineTo(...toScreen(shape.points[0][0] + 0.0001, shape.points[0][1], box));
  } else {
    const [x1, y1] = toScreen(shape.x1, shape.y1, box);
    const [x2, y2] = toScreen(shape.x2, shape.y2, box);
    if (shape.type === "rect")
      ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    else if (shape.type === "ellipse")
      ctx.ellipse(
        (x1 + x2) / 2,
        (y1 + y2) / 2,
        Math.abs(x2 - x1) / 2,
        Math.abs(y2 - y1) / 2,
        0,
        0,
        2 * Math.PI,
      );
    else if (shape.type === "diamond") {
      const cx = (x1 + x2) / 2,
        cy = (y1 + y2) / 2;
      ctx.moveTo(cx, y1);
      ctx.lineTo(x2, cy);
      ctx.lineTo(cx, y2);
      ctx.lineTo(x1, cy);
      ctx.closePath();
    } else {
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      if (shape.type === "arrow") {
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const head = Math.max(10, Math.min(28, Math.hypot(x2 - x1, y2 - y1) * 0.3));
        for (const side of [-1, 1]) {
          ctx.moveTo(x2, y2);
          ctx.lineTo(
            x2 - head * Math.cos(angle + side * 0.5),
            y2 - head * Math.sin(angle + side * 0.5),
          );
        }
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

function paintSelection(shape, box) {
  const b = shapeBounds(shape, box);
  drawCtx.save();
  drawCtx.strokeStyle = "#5b9bff";
  drawCtx.lineWidth = 1.5;
  drawCtx.setLineDash([5, 4]);
  drawCtx.strokeRect(b.left - 6, b.top - 6, b.right - b.left + 12, b.bottom - b.top + 12);
  drawCtx.restore();
}

function paintLaser(box) {
  const now = performance.now();
  drawing.laser = drawing.laser.filter((p) => now - p.at < LASER_FADE_MS);
  if (drawing.laser.length < 2) {
    if (drawing.laser.length) renderDrawings(); // keep going until the last point fades
    return;
  }
  const ctx = drawCtx;
  ctx.save();
  ctx.lineCap = ctx.lineJoin = "round";
  for (let i = 1; i < drawing.laser.length; i++) {
    const a = drawing.laser[i - 1],
      b = drawing.laser[i];
    if (b.at - a.at > 120) continue; // a new stroke
    const life = 1 - (now - b.at) / LASER_FADE_MS;
    ctx.strokeStyle = `rgba(255, 60, 60, ${life})`;
    ctx.shadowColor = "rgba(255, 40, 40, 0.9)";
    ctx.shadowBlur = 12;
    ctx.lineWidth = Math.max(2, STROKE * box.height) * (0.4 + life);
    ctx.beginPath();
    ctx.moveTo(...toScreen(a.x, a.y, box));
    ctx.lineTo(...toScreen(b.x, b.y, box));
    ctx.stroke();
  }
  ctx.restore();
  renderDrawings(); // keep fading
}

// ---------- picking shapes ----------

// The shape's outline box on screen.
function shapeBounds(shape, box) {
  if (shape.type === "text") {
    const [x, y] = toScreen(shape.x, shape.y, box);
    drawCtx.font = `600 ${Math.round(TEXT_SIZE * box.height)}px system-ui, sans-serif`;
    const lines = shape.text.split("\n");
    const w = Math.max(...lines.map((l) => drawCtx.measureText(l).width));
    return {
      left: x,
      top: y,
      right: x + w,
      bottom: y + lines.length * TEXT_SIZE * box.height * 1.2,
    };
  }
  const pts =
    shape.type === "pen"
      ? shape.points
      : [
          [shape.x1, shape.y1],
          [shape.x2, shape.y2],
        ];
  const xs = pts.map((p) => toScreen(p[0], p[1], box)[0]),
    ys = pts.map((p) => toScreen(p[0], p[1], box)[1]);
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  };
}

function distanceToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax,
    dy = by - ay;
  const t =
    dx || dy
      ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
      : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// How far a screen point is from the shape's lines (0 inside text).
function distanceToShape(shape, px, py, box) {
  const S = (x, y) => toScreen(x, y, box);
  const segments = (pts) =>
    Math.min(...pts.slice(1).map((p, i) => distanceToSegment(px, py, pts[i], p)), Infinity);
  if (shape.type === "text") {
    const b = shapeBounds(shape, box);
    return px >= b.left && px <= b.right && py >= b.top && py <= b.bottom ? 0 : Infinity;
  }
  if (shape.type === "pen") {
    const pts = shape.points.map((p) => S(p[0], p[1]));
    return pts.length === 1 ? Math.hypot(px - pts[0][0], py - pts[0][1]) : segments(pts);
  }
  const [x1, y1] = S(shape.x1, shape.y1),
    [x2, y2] = S(shape.x2, shape.y2);
  if (shape.type === "line" || shape.type === "arrow")
    return segments([
      [x1, y1],
      [x2, y2],
    ]);
  if (shape.type === "rect")
    return segments([
      [x1, y1],
      [x2, y1],
      [x2, y2],
      [x1, y2],
      [x1, y1],
    ]);
  if (shape.type === "diamond") {
    const cx = (x1 + x2) / 2,
      cy = (y1 + y2) / 2;
    return segments([
      [cx, y1],
      [x2, cy],
      [cx, y2],
      [x1, cy],
      [cx, y1],
    ]);
  }
  // ellipse: distance from the outline, approximated by scaling to a unit circle
  const rx = Math.abs(x2 - x1) / 2 || 1,
    ry = Math.abs(y2 - y1) / 2 || 1;
  const nx = (px - (x1 + x2) / 2) / rx,
    ny = (py - (y1 + y2) / 2) / ry;
  return Math.abs(Math.hypot(nx, ny) - 1) * Math.min(rx, ry);
}

// The topmost shape under a screen point on the editable frame, or null.
function shapeAt(px, py) {
  const frame = editFrame(),
    shapes = drawing.frames[frame] || [],
    box = videoBox();
  for (let i = shapes.length - 1; i >= 0; i--)
    if (distanceToShape(shapes[i], px, py, box) <= HIT_DISTANCE_PX) return { frame, index: i };
  return null;
}

// ---------- editing ----------

function remember(frame) {
  drawing.undo.push({ frame, shapes: JSON.parse(JSON.stringify(drawing.frames[frame] || [])) });
  if (drawing.undo.length > 100) drawing.undo.shift();
}

function addShape(shape) {
  const frame = editFrame();
  remember(frame);
  (drawing.frames[frame] = drawing.frames[frame] || []).push(shape);
  saveDrawings();
  renderDrawings();
}

function deleteShape({ frame, index }) {
  remember(frame);
  drawing.frames[frame].splice(index, 1);
  drawing.selected = null;
  saveDrawings();
  renderDrawings();
}

function undoDrawing() {
  const last = drawing.undo.pop();
  if (!last) return;
  drawing.frames[last.frame] = last.shapes;
  drawing.selected = null;
  saveDrawings();
  renderDrawings();
}

function clearFrameDrawings() {
  const frame = editFrame();
  if (!drawing.frames[frame] || !drawing.frames[frame].length) return;
  remember(frame);
  drawing.frames[frame] = [];
  drawing.selected = null;
  saveDrawings();
  renderDrawings();
}

function moveShape(shape, dx, dy) {
  if (shape.type === "text") {
    shape.x += dx;
    shape.y += dy;
  } else if (shape.type === "pen") shape.points = shape.points.map(([x, y]) => [x + dx, y + dy]);
  else {
    shape.x1 += dx;
    shape.x2 += dx;
    shape.y1 += dy;
    shape.y2 += dy;
  }
}

// ---------- pointer input ----------

drawCanvas.addEventListener("pointerdown", (event) => {
  if (!drawing.active || !video.videoWidth) return;
  event.preventDefault();
  drawCanvas.setPointerCapture(event.pointerId);
  const [x, y] = fromPointer(event);
  const rect = drawCanvas.getBoundingClientRect();
  const px = event.clientX - rect.left,
    py = event.clientY - rect.top;
  const tool = drawing.tool;

  if (tool === "laser") {
    drawing.laser.push({ x, y, at: performance.now() });
    drawing.draft = null;
  } else if (tool === "select") {
    drawing.selected = shapeAt(px, py);
    if (drawing.selected) {
      remember(drawing.selected.frame);
      drawing.dragFrom = [x, y];
    }
  } else if (tool === "eraser") {
    const hit = shapeAt(px, py);
    if (hit) deleteShape(hit);
    drawing.erasing = true;
  } else if (tool === "text") {
    startTextInput(x, y);
    return;
  } else if (tool === "pen") {
    drawing.draft = { type: "pen", points: [[x, y]], color: drawing.color };
  } else {
    drawing.draft = { type: tool, x1: x, y1: y, x2: x, y2: y, color: drawing.color };
  }
  drawing.pointerDown = true;
  renderDrawings();
});

drawCanvas.addEventListener("pointermove", (event) => {
  if (!drawing.active || !drawing.pointerDown) return;
  const [x, y] = fromPointer(event);
  const tool = drawing.tool;
  if (tool === "laser") drawing.laser.push({ x, y, at: performance.now() });
  else if (tool === "select" && drawing.selected && drawing.dragFrom) {
    const shape = drawing.frames[drawing.selected.frame][drawing.selected.index];
    moveShape(shape, x - drawing.dragFrom[0], y - drawing.dragFrom[1]);
    drawing.dragFrom = [x, y];
  } else if (tool === "eraser") {
    const rect = drawCanvas.getBoundingClientRect();
    const hit = shapeAt(event.clientX - rect.left, event.clientY - rect.top);
    if (hit) deleteShape(hit);
  } else if (drawing.draft && drawing.draft.type === "pen") drawing.draft.points.push([x, y]);
  else if (drawing.draft) {
    drawing.draft.x2 = x;
    drawing.draft.y2 = y;
  }
  renderDrawings();
});

drawCanvas.addEventListener("pointerup", () => {
  if (!drawing.active || !drawing.pointerDown) return;
  drawing.pointerDown = false;
  const draft = drawing.draft;
  drawing.draft = null;
  if (drawing.tool === "select" && drawing.dragFrom) {
    drawing.dragFrom = null;
    saveDrawings();
  }
  if (draft) {
    const box = videoBox();
    const tiny =
      draft.type !== "pen" &&
      Math.hypot((draft.x2 - draft.x1) * box.width, (draft.y2 - draft.y1) * box.height) < 4;
    if (!tiny) addShape(draft);
  }
  renderDrawings();
});

// Text: an input box at the click; Enter (without Shift) or clicking away keeps it, Esc cancels.
function startTextInput(x, y) {
  const box = videoBox();
  const [sx, sy] = toScreen(x, y, box);
  const input = document.createElement("textarea");
  input.className = "draw-text-input";
  input.rows = 1;
  input.style.left = sx + "px";
  input.style.top = sy + "px";
  input.style.color = drawing.color;
  input.style.fontSize = Math.round(TEXT_SIZE * box.height) + "px";
  $("stage").appendChild(input);
  setTimeout(() => input.focus(), 0);
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    const text = input.value.trim();
    input.remove();
    if (keep && text) addShape({ type: "text", x, y, text, color: drawing.color });
  };
  input.addEventListener("keydown", (event) => {
    event.stopPropagation(); // typing shouldn't trigger shortcuts
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      finish(true);
    } else if (event.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
}

// ---------- the toolbar ----------

const DRAW_TOOLS = [
  { id: "select", key: "v", label: "Select and move (V)" },
  { id: "pen", key: "p", label: "Pen (P)" },
  { id: "laser", key: "k", label: "Laser pointer (K)" },
  { id: "rect", key: "r", label: "Rectangle (R)" },
  { id: "diamond", key: "d", label: "Diamond (D)" },
  { id: "ellipse", key: "o", label: "Circle (O)" },
  { id: "arrow", key: "a", label: "Arrow (A)" },
  { id: "line", key: "l", label: "Line (L)" },
  { id: "text", key: "t", label: "Text (T)" },
  { id: "eraser", key: "e", label: "Eraser (E)" },
];

const TOOL_ICONS = {
  select: '<path d="M6 3l12 9-5.5 1.2L15 20l-2.5 1-2.6-6.6L6 18z"/>',
  pen: '<path d="M4 20l1.2-4.2L16 5l3 3L8.2 18.8z"/><path d="M14 7l3 3"/>',
  laser: '<circle cx="8" cy="16" r="2.4"/><path d="M10 14l9-9M14 5h5v5"/>',
  rect: '<rect x="4" y="6" width="16" height="12" rx="1.5"/>',
  diamond: '<path d="M12 3l9 9-9 9-9-9z"/>',
  ellipse: '<circle cx="12" cy="12" r="8"/>',
  arrow: '<path d="M4 12h15M13 6l6 6-6 6"/>',
  line: '<path d="M4 12h16"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  eraser: '<path d="M4 16l9-9 6 6-6 6H8z"/><path d="M9 20h11"/>',
};

function buildDrawToolbar() {
  const bar = $("draw-toolbar");
  const icon = (id) =>
    `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TOOL_ICONS[id]}</svg>`;
  bar.innerHTML =
    `<div class="draw-group">` +
    DRAW_TOOLS.map(
      (t) =>
        `<button class="draw-tool" data-tool="${t.id}" title="${t.label}" aria-label="${t.label}">${icon(t.id)}</button>`,
    ).join("") +
    `</div><div class="draw-group">` +
    DRAW_COLORS.map(
      (c) =>
        `<button class="draw-color" data-color="${c}" title="Color" aria-label="Color ${c}" style="--swatch:${c}"></button>`,
    ).join("") +
    `</div><div class="draw-group">` +
    `<button id="draw-undo" title="Undo (Ctrl+Z)">Undo</button>` +
    `<button id="draw-clear" title="Remove the drawings on this frame">Clear frame</button>` +
    `<button id="draw-done" class="primary" title="Stop drawing (Esc)">Done</button></div>`;
  bar
    .querySelectorAll(".draw-tool")
    .forEach((b) => (b.onclick = () => setDrawTool(b.dataset.tool)));
  bar
    .querySelectorAll(".draw-color")
    .forEach((b) => (b.onclick = () => setDrawColor(b.dataset.color)));
  $("draw-undo").onclick = undoDrawing;
  $("draw-clear").onclick = clearFrameDrawings;
  $("draw-done").onclick = () => setDrawing(false);
  updateDrawToolbar();
}

function updateDrawToolbar() {
  document
    .querySelectorAll(".draw-tool")
    .forEach((b) => b.classList.toggle("on", b.dataset.tool === drawing.tool));
  document
    .querySelectorAll(".draw-color")
    .forEach((b) => b.classList.toggle("on", b.dataset.color === drawing.color));
  drawCanvas.dataset.tool = drawing.tool;
}

function setDrawTool(tool) {
  drawing.tool = tool;
  if (tool !== "select") drawing.selected = null;
  updateDrawToolbar();
  renderDrawings();
}

function setDrawColor(color) {
  drawing.color = color;
  // recolor the selected shape too
  const sel = drawing.selected;
  if (sel) {
    remember(sel.frame);
    drawing.frames[sel.frame][sel.index].color = color;
    saveDrawings();
  }
  updateDrawToolbar();
  renderDrawings();
}

// Opens or closes the toolbar. Drawing pauses the video so you draw on one frame.
function setDrawing(on) {
  if (on && !video.videoWidth) {
    $("drop-zone").hidden = false;
    return;
  }
  drawing.active = on;
  drawing.selected = null;
  drawing.draft = null;
  if (on) video.pause();
  $("draw-toolbar").hidden = !on;
  $("draw-toggle").classList.toggle("on", on);
  drawCanvas.classList.toggle("drawing", on);
  renderDrawings();
}

// Keyboard shortcuts while the toolbar is open. Returns true when it handled the key.
function handleDrawingKey(event) {
  if (!drawing.active) return false;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    undoDrawing();
    return true;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.key === "Escape") {
    setDrawing(false);
    return true;
  }
  if ((event.key === "Delete" || event.key === "Backspace") && drawing.selected) {
    deleteShape(drawing.selected);
    return true;
  }
  const tool = DRAW_TOOLS.find((t) => t.key === event.key.toLowerCase());
  if (tool) {
    setDrawTool(tool.id);
    return true;
  }
  return false;
}

// Keep the drawings in step with the video: every displayed frame while playing, and after
// seeks and steps while paused.
function followVideo() {
  renderDrawings();
  if (!video.paused) video.requestVideoFrameCallback(followVideo);
}
video.addEventListener("play", () => video.requestVideoFrameCallback(followVideo));
video.addEventListener("seeked", renderDrawings);
video.addEventListener("pause", renderDrawings);
window.addEventListener("resize", renderDrawings);

buildDrawToolbar();

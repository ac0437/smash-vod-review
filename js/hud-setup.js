// "Set HUD position": shows a still frame over the video, and the user drags a rough box
// around each player's percent. Each box snaps to the digits (snapToCounter in hud.js),
// and the reading for each side is shown so the user can tell it worked.

const hudCanvas = $("hud-canvas");
let setup = null; // while open: { frame, layout, readings, problems, dragStart, dragBox, fit, reason }

function openHudSetup(reason = "") {
  if (!video.src || !video.videoWidth) {
    $("drop-zone").hidden = false;
    return;
  }
  if (runningScan) {
    runningScan.cancelled = true;
    runningScan = null;
  }
  video.pause();
  const layout = current.layout || defaultLayout(video.videoWidth, video.videoHeight);
  setup = {
    layout: layout.slice(),
    readings: [null, null],
    problems: ["", ""],
    dragStart: null,
    dragBox: null,
    reason,
  };
  hudCanvas.hidden = false;
  captureSetupFrame();
}

function closeHudSetup() {
  setup = null;
  hudCanvas.hidden = true;
}

// Freezes the video's current frame and reads it with the current boxes.
function captureSetupFrame() {
  setup.frame = grabFrame(video);
  setup.readings = new FrameReader(setup.layout, MODELS).readPercents(setup.frame);
  drawSetup();
  renderSetupPanel();
}

function renderSetupPanel() {
  const describe = (side) => {
    if (setup.problems[side]) return `<span class="bad-text">${setup.problems[side]}</span>`;
    const value = setup.readings[side];
    return value != null
      ? `reads <b>${value.toFixed(1)}%</b>`
      : `<span class="bad-text">can't read a number here</span>`;
  };
  const ready = setup.readings[0] != null && setup.readings[1] != null;
  setStatus(
    `<div class="setup-help"><b>Set HUD position.</b> ${setup.reason ? escapeHtml(setup.reason) + " " : ""}` +
      `Pick a frame where both percents are visible and not flashing, then drag a box around each player's percent number, including the % sign. The box can be rough; it snaps to the digits.</div>` +
      `<div class="setup-sides"><span>Left: ${describe(0)}</span><span>Right: ${describe(1)}</span></div>` +
      `<div class="setup-buttons">` +
      `<button id="setup-back">&#8592; 1s</button><button id="setup-forward">1s &#8594;</button>` +
      `<button id="setup-standard">Use standard position</button>` +
      `<button id="setup-scan" class="primary" ${ready ? "" : "disabled"}>Scan with these positions</button>` +
      `<button id="setup-cancel">Cancel</button></div>`,
  );
  $("setup-back").onclick = () => moveSetupFrame(-1);
  $("setup-forward").onclick = () => moveSetupFrame(1);
  $("setup-standard").onclick = () => {
    setup.layout = defaultLayout(video.videoWidth, video.videoHeight);
    setup.problems = ["", ""];
    captureSetupFrame();
  };
  $("setup-cancel").onclick = () => {
    closeHudSetup();
    setStatus(`HUD setup closed. <button class="open-hud-setup">Set HUD position</button>`);
  };
  $("setup-scan").onclick = () => {
    const layout = setup.layout.map((anchor) => ({ ...anchor }));
    rememberHudLayout(video.videoWidth, video.videoHeight, layout);
    closeHudSetup();
    startScan(layout);
  };
}

function moveSetupFrame(seconds) {
  video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + seconds));
  video.addEventListener("seeked", () => setup && captureSetupFrame(), { once: true });
}

// Draws the frame fitted inside the canvas, with the reading area (solid) and portrait
// area (dashed) for each side: green when that side reads, red when it doesn't.
function drawSetup() {
  const pixelRatio = window.devicePixelRatio || 1;
  const width = hudCanvas.clientWidth,
    height = hudCanvas.clientHeight;
  hudCanvas.width = Math.round(width * pixelRatio);
  hudCanvas.height = Math.round(height * pixelRatio);
  const ctx = hudCanvas.getContext("2d");
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);

  const frame = setup.frame;
  const scale = Math.min(width / frame.width, height / frame.height);
  const fit = {
    scale,
    left: (width - frame.width * scale) / 2,
    top: (height - frame.height * scale) / 2,
  };
  setup.fit = fit;
  ctx.drawImage(frame, fit.left, fit.top, frame.width * scale, frame.height * scale);

  const outline = (rect, color, dashed) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash(dashed ? [5, 4] : []);
    ctx.strokeRect(
      fit.left + rect.x * scale,
      fit.top + rect.y * scale,
      rect.w * scale,
      rect.h * scale,
    );
    ctx.restore();
  };
  setup.layout.forEach((anchor, side) => {
    const value = setup.readings[side];
    const color = value != null ? "#3ddc84" : "#ff5c5c";
    const area = readingRect(side, anchor);
    outline(area, color, false);
    outline(portraitRect(anchor), color, true);
    ctx.font = "600 13px system-ui, sans-serif";
    ctx.fillStyle = color;
    const label =
      (side ? "Right" : "Left") + (value != null ? ": " + value.toFixed(1) + "%" : ": not read");
    ctx.fillText(label, fit.left + area.x * scale, fit.top + area.y * scale - 6);
  });
  if (setup.dragBox) outline(setup.dragBox, "#ffd23f", false);
}

// pointer position on the canvas -> pixel position in the video frame
function framePoint(event) {
  const box = hudCanvas.getBoundingClientRect(),
    fit = setup.fit;
  const clamp = (value, max) => Math.max(0, Math.min(max, value));
  return {
    x: clamp((event.clientX - box.left - fit.left) / fit.scale, setup.frame.width),
    y: clamp((event.clientY - box.top - fit.top) / fit.scale, setup.frame.height),
  };
}

hudCanvas.addEventListener("pointerdown", (event) => {
  if (!setup) return;
  hudCanvas.setPointerCapture(event.pointerId);
  setup.dragStart = framePoint(event);
  setup.dragBox = { ...setup.dragStart, w: 0, h: 0 };
});

hudCanvas.addEventListener("pointermove", (event) => {
  if (!setup || !setup.dragStart) return;
  const a = setup.dragStart,
    b = framePoint(event);
  setup.dragBox = {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(b.x - a.x),
    h: Math.abs(b.y - a.y),
  };
  drawSetup();
});

hudCanvas.addEventListener("pointerup", () => {
  if (!setup || !setup.dragStart) return;
  const box = setup.dragBox;
  setup.dragStart = null;
  setup.dragBox = null;
  if (!box || box.w < 6 || box.h < 6) return drawSetup(); // a click, not a box

  // the box belongs to whichever half of the screen its center is in
  const side = box.x + box.w / 2 < setup.frame.width / 2 ? 0 : 1;
  const snapped = snapToCounter(setup.frame, box, side, MODELS);
  if (snapped && snapped.value != null) {
    setup.layout[side] = snapped.anchor;
    setup.layout = refineScale(setup.layout);
    setup.readings = new FrameReader(setup.layout, MODELS).readPercents(setup.frame);
    setup.problems[side] = "";
  } else {
    setup.problems[side] = snapped
      ? "found the counter but couldn't read it; try a frame where it isn't flashing"
      : "no percent found in that box; draw it around just the number and % sign";
  }
  drawSetup();
  renderSetupPanel();
});

window.addEventListener("resize", () => setup && drawSetup());

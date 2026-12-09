// Reading a whole video: plays a hidden copy, reads both counters on every frame it gets,
// and turns the readings into a match (timeline.js). The open video is called the "current
// video" here: its file, a URL the browser can play, and the HUD position being used.

const current = { file: null, url: null, layout: null };
let runningScan = null; // { cancelled, replaced } for the scan in progress

const COMMON_FPS = [24, 25, 30, 48, 50, 60, 120];

// Plays the video at up to 3x speed in a hidden <video> and reads every frame the browser
// delivers. Calls onProgress(fraction) and, every two seconds, onPartial(readings) so the
// page can show hits before the scan finishes. Resolves with
//   { fps, frameCount, left, right, portraits }
// where left/right are percent readings per frame (null where unread).
async function scanVideo(url, layout, scan, onProgress, onPartial) {
  const hidden = document.createElement("video");
  hidden.muted = true;
  hidden.playsInline = true;
  hidden.preload = "auto";
  hidden.src = url;
  await new Promise((resolve, reject) => {
    hidden.onloadedmetadata = resolve;
    hidden.onerror = () => reject(new Error("This browser could not decode the video."));
  });
  const duration = hidden.duration;
  const reader = new FrameReader(layout, MODELS);
  const samples = []; // [time, leftPercent, rightPercent]
  const portraits = [[], []]; // fingerprints from several frames, per side
  let shortestFrameGap = 1 / 30; // the video's frame interval, learned as frames arrive

  // Playback speed adapts so the reader keeps up: if frames are being skipped it slows
  // down, and if every frame is being read it speeds up.
  let speed = 2;
  hidden.playbackRate = speed;
  let windowStart = performance.now(),
    windowMediaStart = 0,
    framesInWindow = 0,
    lastPartial = performance.now();

  try {
    await new Promise((resolve, reject) => {
      const onFrame = (now, frameInfo) => {
        if (scan.cancelled) return reject(new Error("cancelled"));
        const time = frameInfo.mediaTime;
        const [left, right] = reader.readPercents(hidden);
        if (left != null && right != null && portraits[0].length < 15 && samples.length % 9 === 0)
          reader.readPortraits(hidden).forEach((f, side) => portraits[side].push(f));
        samples.push([time, left, right]);
        framesInWindow++;
        onProgress(time / duration);

        if (samples.length > 1) {
          const gap = time - samples[samples.length - 2][0];
          if (gap > 0.004 && gap < shortestFrameGap) shortestFrameGap = gap;
        }
        if (performance.now() - lastPartial > 2000) {
          lastPartial = performance.now();
          onPartial(toFrames(samples, shortestFrameGap, duration), portraits);
        }
        if (performance.now() - windowStart > 1500 && samples.length > 20) {
          const delivered =
            framesInWindow / Math.max(1, (time - windowMediaStart) / shortestFrameGap);
          if (delivered < 0.9 && speed > 0.5) speed = Math.max(0.5, speed * 0.75);
          else if (delivered > 0.97 && speed < 3) speed = Math.min(3, speed * 1.15);
          hidden.playbackRate = speed;
          windowStart = performance.now();
          windowMediaStart = time;
          framesInWindow = 0;
        }
        hidden.requestVideoFrameCallback(onFrame);
      };
      hidden.onended = () => resolve();
      hidden.onerror = () => reject(new Error("Playback failed during the scan."));
      hidden.requestVideoFrameCallback(onFrame);
      hidden.play().catch(reject);
      // a paused hidden video stops delivering frames, so also watch for cancel separately
      const watch = setInterval(() => {
        if (scan.cancelled) {
          clearInterval(watch);
          reject(new Error("cancelled"));
        }
      }, 250);
      hidden.addEventListener("ended", () => clearInterval(watch));
    });
  } finally {
    hidden.pause();
  }
  hidden.removeAttribute("src");
  hidden.load();

  // the frame interval from the first 200 frames, rounded to a common frame rate
  const gaps = [];
  for (let i = 1; i < Math.min(samples.length, 200); i++) {
    const gap = samples[i][0] - samples[i - 1][0];
    if (gap > 0) gaps.push(gap);
  }
  const result = toFrames(samples, gaps.length ? Math.min(...gaps) : 1 / 60, duration);
  return {
    ...result,
    portraits:
      portraits[0].length >= 3
        ? [medianFingerprint(portraits[0]), medianFingerprint(portraits[1])]
        : null,
  };
}

// Places the timed samples into per-frame arrays.
function toFrames(samples, frameGap, duration) {
  const guess = Math.round(1 / (frameGap || 1 / 60));
  const fps = COMMON_FPS.reduce((best, f) =>
    Math.abs(f - guess) < Math.abs(best - guess) ? f : best,
  );
  const frameCount = Math.max(1, Math.round(duration * fps));
  const left = new Array(frameCount).fill(null),
    right = new Array(frameCount).fill(null);
  for (const [time, l, r] of samples) {
    const frame = Math.round(time * fps);
    if (frame >= 0 && frame < frameCount) {
      left[frame] = l;
      right[frame] = r;
    }
  }
  return { fps, frameCount, left, right };
}

const withIds = (events) => events.map((e, id) => ({ id, ...e }));

// Fills in player names from the portraits, except names the user typed.
function recognizePlayers(match) {
  const known = knownPortraits();
  for (const side of [0, 1]) {
    if (match.namedByUser[side]) continue;
    const found = recognizeCharacter(match.portraits[side], known);
    match.recognized[side] = !!found;
    match.players[side] = found ? found.name : PLACEHOLDER_NAMES[side];
  }
  if (app.match === match) {
    $("left-name").value = match.players[0];
    $("right-name").value = match.players[1];
    renderAll();
  }
}

// Scans the current video and shows the result as it comes in.
async function startScan(layout = current.layout) {
  const { file, url } = current;
  current.layout = layout;
  if (runningScan) runningScan.cancelled = true;
  const scan = { cancelled: false };
  runningScan = scan;
  const startedAt = performance.now();

  setStatus(
    `<b>Reading the damage counters…</b> <span id="scan-progress">0%</span> <button id="scan-cancel">Cancel</button>` +
      `<div class="progress-bar"><i id="scan-bar"></i></div>` +
      `<span class="muted">The page is playing your video in the background and reading both percent counters to find every hit. Keep this tab open and visible until it finishes. The video stays on your device.</span>`,
  );
  $("scan-cancel").onclick = () => (scan.cancelled = true);

  const match = {
    id: "scanning",
    label: "Reading: " + file.name,
    fileName: file.name,
    fps: 60,
    frameCount: Math.round((video.duration || 0) * 60),
    players: PLACEHOLDER_NAMES.slice(),
    portraits: null,
    layout,
    events: [],
    scanning: true,
    namedByUser: [false, false],
    recognized: [false, false],
  };
  putMatch(match);
  showMatch(match.id);

  const showProgress = (fraction) => {
    $("scan-bar").style.width = (fraction * 100).toFixed(1) + "%";
    const elapsed = (performance.now() - startedAt) / 1000;
    const left = fraction > 0.02 ? (elapsed * (1 - fraction)) / fraction : null;
    $("scan-progress").textContent =
      (fraction * 100).toFixed(0) +
      "%" +
      (left != null ? " · about " + Math.ceil(left) + "s left" : "");
  };
  const showPartial = (frames, portraits) => {
    if (!app.matches.includes(match)) return; // replaced by another video
    if (!match.portraits && portraits[0].length >= 3) {
      match.portraits = portraits.map(medianFingerprint);
      recognizePlayers(match);
    }
    match.fps = frames.fps;
    match.events = withIds(buildEvents(frames.left, frames.right, false));
    if (app.match !== match) return;
    const typingATag = $("hit-list").contains(document.activeElement);
    if (!typingATag) renderHitList();
    renderTrack();
    renderTagCount();
    renderStats();
  };

  try {
    const result = await scanVideo(url, layout, scan, showProgress, showPartial);
    if (result.portraits) {
      match.portraits = result.portraits;
      recognizePlayers(match);
    }
    removeMatch(match);
    const storageKey = scanStorageKey(file, video.duration || 0);
    const done = {
      id: matchIdFor(storageKey),
      label: "Scanned: " + file.name,
      fileName: file.name,
      storageKey,
      fps: result.fps,
      frameCount: result.frameCount,
      players: match.players.slice(),
      portraits: match.portraits,
      layout,
      events: withIds(buildEvents(result.left, result.right)),
    };
    saveScan(done);
    putMatch(done);
    showMatch(done.id);
    reportScanDone(done, match, (performance.now() - startedAt) / 1000);
  } catch (err) {
    if (err.message === "cancelled" && scan.replaced) {
      removeMatch(match); // another video was opened
    } else if (err.message === "cancelled") {
      // keep what was found so far, unsaved
      match.id = "partial";
      match.label = "Partial (cancelled): " + file.name;
      match.scanning = false;
      app.matches = app.matches.filter((m) => m.id !== "partial" || m === match);
      renderMatchMenu();
      if (runningScan === scan)
        setStatus(
          `Scan cancelled. <button class="rescan">Scan this video again</button> or use <b>Open video</b> above to pick a different one.`,
        );
    } else {
      setStatus(
        `The scan failed: ${escapeHtml(err.message || err)}. This browser may not be able to decode the file. <button class="rescan">Try again</button>`,
        "bad",
      );
    }
  } finally {
    if (runningScan === scan) runningScan = null;
  }
}

function reportScanDone(done, scanned, seconds) {
  const hits = done.events.filter((e) => e.kind === "hit").length;
  const stocks = done.events.filter((e) => e.kind === "stock").length;
  const recognized = [0, 1]
    .filter((side) => scanned.recognized[side])
    .map((side) => `recognized <b>${escapeHtml(done.players[side])}</b> on the ${SIDES[side]}`);
  const unknown = [0, 1]
    .filter((side) => !scanned.recognized[side] && !scanned.namedByUser[side])
    .map((side) => SIDES[side]);
  setStatus(
    `<b>Done.</b> Found ${hits} hits and ${stocks} stock losses in ${Math.round(seconds)}s. ` +
      (recognized.length ? `From the portraits I ${recognized.join(" and ")}. ` : "") +
      (unknown.length
        ? `I don't know the character on the ${unknown.join(" or ")} yet: type their name in the box above once and the page will recognize that portrait next time. `
        : "") +
      `<button class="rescan">Scan again</button> <button class="open-hud-setup">Set HUD position</button>`,
    "ok",
  );
  // point at the name boxes that still need a name
  [0, 1]
    .filter((side) => !scanned.recognized[side])
    .forEach((side) => {
      const box = $(side ? "right-name" : "left-name");
      box.classList.remove("flash");
      void box.offsetWidth; // restart the animation
      box.classList.add("flash");
    });
}

// Before a full scan, checks whether the counters are where we expect: first the last HUD
// position the user set for a video of this size, then the standard layout scaled to this
// video. If neither reads, opens HUD setup so the user can point to the counters.
async function findHudThenScan() {
  const file = current.file;
  const width = video.videoWidth,
    height = video.videoHeight;
  const candidates = [lastHudLayout(width, height), defaultLayout(width, height)].filter(Boolean);
  setStatus(`<b>Looking for the percent counters…</b>`);
  for (const layout of candidates) {
    let check;
    try {
      check = await checkLayout(current.url, layout, MODELS);
    } catch (e) {
      setStatus(`The video could not be read: ${escapeHtml(e.message)}`, "bad");
      return;
    }
    if (file !== current.file) return; // another video was opened meanwhile
    if (check.ok) return startScan(layout);
  }
  current.layout = defaultLayout(width, height);
  openHudSetup(
    "I couldn't find the percent counters in this video, so the HUD may be in a different spot or size.",
  );
}

function setStatus(html, tone = "") {
  const box = $("status");
  box.hidden = !html;
  box.className = "status " + tone;
  box.innerHTML = html || "";
}

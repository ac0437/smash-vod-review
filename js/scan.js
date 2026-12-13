// Reading a whole video: plays a hidden copy, reads both counters on every frame it gets,
// and turns the readings into a match (timeline.js). The open video is called the "current
// video" here: its file, a URL the browser can play, and the HUD position being used.

const current = { file: null, url: null, layout: null };
let runningScan = null; // { cancelled, replaced } for the scan in progress

const COMMON_FPS = [24, 25, 30, 48, 50, 60, 120];

// Plays the video at up to 3x speed in a <video> element and reads every frame the browser
// delivers. Calls onProgress(fraction), onNote(message or "") when the scan has to wait, and,
// every two seconds, onPartial(readings) so the page can show hits before the scan finishes.
// Resolves with
//   { fps, frameCount, left, right, portraits, unread }
// where left/right are percent readings per frame (null where unread) and unread lists the
// stretches of the video, in seconds, that never delivered a frame: [[from, to], ...].
//
// Browsers only hand out frames while they are drawing the page, so:
//  - the scanning video is shown as a small preview in the status box (a video nobody can
//    see may stop getting frames), and
//  - when the tab goes to the background the scan pauses, and it resumes when the tab is
//    back in front. Otherwise the video would keep playing with no frames to read.
// If frames still stop arriving while the video plays, it steps back to the last frame read
// and tries again, and gives up with an error after several tries.
const MIN_SPEED = 0.5;
const MAX_SPEED = 4;
const STALL_AFTER_MS = 2500;
const MAX_STALL_RETRIES = 5;
const UNREAD_GAP_S = 3;

async function scanVideo(url, layout, scan, onProgress, onPartial, onNote = () => {}) {
  const player = document.createElement("video");
  player.className = "scan-preview";
  player.muted = true;
  player.playsInline = true;
  player.preload = "auto";
  player.src = url;
  const slot = document.getElementById("scan-preview-slot");
  if (slot) slot.appendChild(player);
  await new Promise((resolve, reject) => {
    player.onloadedmetadata = resolve;
    player.onerror = () => reject(new Error("This browser could not decode the video."));
  });
  const duration = player.duration;
  const reader = new FrameReader(layout, MODELS);
  const samples = []; // [time, leftPercent, rightPercent]
  const portraits = [[], []]; // fingerprints from several frames, per side
  let shortestFrameGap = 1 / 30; // the video's frame interval, learned as frames arrive

  // Playback speed adapts so every frame gets read: some hits show on the counter for only
  // two or three frames. Browsers hand out at most one frame per screen refresh, so a 60 fps
  // video scans at about 1x on a 60 Hz screen and 2x on a 120 Hz one.
  let speed = 2;
  player.playbackRate = speed;
  let windowStart = performance.now(),
    windowMediaStart = 0,
    framesInWindow = 0,
    lastPartial = performance.now();

  let lastFrameAt = performance.now(), // wall-clock time the last frame arrived
    stallRetries = 0,
    pausedInBackground = false,
    watchdog = null,
    onVisibility = null;

  try {
    await new Promise((resolve, reject) => {
      const onFrame = (now, frameInfo) => {
        if (scan.cancelled) return reject(new Error("cancelled"));
        lastFrameAt = performance.now();
        stallRetries = 0;
        const time = frameInfo.mediaTime;
        const [left, right] = reader.readPercents(player);
        if (left != null && right != null && portraits[0].length < 15 && samples.length % 9 === 0)
          reader.readPortraits(player).forEach((f, side) => portraits[side].push(f));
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
          const readsPerSecond = framesInWindow / Math.max(0.001, time - windowMediaStart);
          const target = 0.95 / shortestFrameGap; // nearly every frame
          if (readsPerSecond < target) speed = Math.max(MIN_SPEED, speed * 0.75);
          else if (readsPerSecond > target * 1.2) speed = Math.min(MAX_SPEED, speed * 1.15);
          player.playbackRate = speed;
          windowStart = performance.now();
          windowMediaStart = time;
          framesInWindow = 0;
        }
        player.requestVideoFrameCallback(onFrame);
      };

      // pause while the tab is in the background, resume when it's back in front
      onVisibility = () => {
        if (document.hidden && !pausedInBackground) {
          pausedInBackground = true;
          player.pause();
          onNote(
            "Paused: this tab is in the background. The scan continues when you come back to it.",
          );
        } else if (!document.hidden && pausedInBackground) {
          pausedInBackground = false;
          lastFrameAt = performance.now();
          player.play().catch(() => {});
          onNote("");
        }
      };
      document.addEventListener("visibilitychange", onVisibility);

      // checks for cancel, and for frames that stopped arriving while the video plays
      watchdog = setInterval(() => {
        if (scan.cancelled) return reject(new Error("cancelled"));
        if (pausedInBackground || player.paused || player.ended) return;
        if (performance.now() - lastFrameAt < STALL_AFTER_MS) return;
        stallRetries++;
        if (stallRetries > MAX_STALL_RETRIES)
          return reject(
            new Error(
              "the browser stopped giving the page video frames. Keep this tab in front and try again",
            ),
          );
        const lastRead = samples.length ? samples[samples.length - 1][0] : 0;
        player.currentTime = Math.max(0, lastRead - 0.1);
        player.play().catch(() => {});
        lastFrameAt = performance.now();
      }, 500);

      player.onended = () => resolve();
      player.onerror = () => reject(new Error("Playback failed during the scan."));
      player.requestVideoFrameCallback(onFrame);
      player.play().catch(reject);
      onVisibility(); // the tab may already be in the background
    });
  } finally {
    clearInterval(watchdog);
    if (onVisibility) document.removeEventListener("visibilitychange", onVisibility);
    player.pause();
    player.removeAttribute("src");
    player.load();
    player.remove();
  }

  // the frame interval from the first 200 frames, rounded to a common frame rate
  const gaps = [];
  for (let i = 1; i < Math.min(samples.length, 200); i++) {
    const gap = samples[i][0] - samples[i - 1][0];
    if (gap > 0) gaps.push(gap);
  }
  const result = toFrames(samples, gaps.length ? Math.min(...gaps) : 1 / 60, duration);
  return {
    ...result,
    unread: unreadStretches(samples, duration),
    portraits:
      portraits[0].length >= 3
        ? [medianFingerprint(portraits[0]), medianFingerprint(portraits[1])]
        : null,
  };
}

// Stretches of the video longer than UNREAD_GAP_S that no frame came from.
function unreadStretches(samples, duration) {
  const times = samples.map((s) => s[0]).sort((a, b) => a - b);
  const edges = [0, ...times, duration];
  const stretches = [];
  for (let i = 1; i < edges.length; i++)
    if (edges[i] - edges[i - 1] > UNREAD_GAP_S) stretches.push([edges[i - 1], edges[i]]);
  return stretches;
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
      `<span id="scan-note" class="bad-text"></span>` +
      `<div class="progress-bar"><i id="scan-bar"></i></div>` +
      `<span id="scan-preview-slot"></span>` +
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
    const showNote = (text) => {
      if (runningScan === scan && $("scan-note")) $("scan-note").textContent = text;
    };
    const result = await scanVideo(url, layout, scan, showProgress, showPartial, showNote);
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
    reportScanDone(done, match, (performance.now() - startedAt) / 1000, result.unread);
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
        `The scan stopped: ${escapeHtml(err.message || err)}. <button class="rescan">Try again</button>`,
        "bad",
      );
    }
  } finally {
    if (runningScan === scan) runningScan = null;
  }
}

function reportScanDone(done, scanned, seconds, unread) {
  const hits = done.events.filter((e) => e.kind === "hit").length;
  const stocks = done.events.filter((e) => e.kind === "stock").length;
  const recognized = [0, 1]
    .filter((side) => scanned.recognized[side])
    .map((side) => `recognized <b>${escapeHtml(done.players[side])}</b> on the ${SIDES[side]}`);
  const unknown = [0, 1]
    .filter((side) => !scanned.recognized[side] && !scanned.namedByUser[side])
    .map((side) => SIDES[side]);
  const missed = unread.length
    ? `<b>Part of the video wasn't read</b> (${unread
        .map(([a, b]) => formatTime(a) + "–" + formatTime(b))
        .join(
          ", ",
        )}), so hits there are missing. This happens when the browser stops drawing the page; keep this tab in front and scan again. `
    : "";
  setStatus(
    (unread.length ? "" : "<b>Done.</b> ") +
      `Found ${hits} hits and ${stocks} stock losses in ${Math.round(seconds)}s. ` +
      missed +
      (recognized.length ? `From the portraits I ${recognized.join(" and ")}. ` : "") +
      (unknown.length
        ? `I don't know the character on the ${unknown.join(" or ")} yet: type their name in the box above once and the page will recognize that portrait next time. `
        : "") +
      `<button class="rescan">Scan again</button> <button class="open-hud-setup">Set HUD position</button>`,
    unread.length ? "bad" : "ok",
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

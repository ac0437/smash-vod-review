// "Export clips": a highlight video of every hit by one player (or both), joined together.
//
// For each hit it takes the moment from `before` seconds earlier to `after` seconds later.
// Clips that overlap or nearly touch are merged, so a combo plays through once. The browser
// plays each clip in a hidden-from-the-layout video, draws it onto a canvas (with an
// optional label), and records the canvas and the sound with MediaRecorder. Recording runs in
// real time, so the export takes as long as the finished video.

const MERGE_GAP_S = 0.3; // clips closer than this become one
const EXPORT_TYPES = [
  "video/mp4;codecs=avc1.42E01F,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

let runningExport = null; // { cancelled }

// The moments to include: [{ from, to, hits: [event, ...] }], in seconds.
function exportSegments(match, attackerSides, before, after, duration) {
  const hits = match.events.filter((e) => e.kind === "hit" && attackerSides.includes(1 - e.victim));
  const segments = [];
  for (const e of hits) {
    const t = eventTime(e);
    const from = Math.max(0, t - before),
      to = Math.min(duration, t + after);
    const last = segments[segments.length - 1];
    if (last && from <= last.to + MERGE_GAP_S) {
      last.to = Math.max(last.to, to);
      last.hits.push(e);
    } else segments.push({ from, to, hits: [e] });
  }
  return segments;
}

function openExportPanel() {
  const match = app.match;
  if (!match || !match.events.some((e) => e.kind === "hit")) {
    setStatus("Scan a video first: the export uses the hits it found.");
    return;
  }
  if (!video.src) {
    setStatus("Open the video for this match first, so its clips can be recorded.");
    $("drop-zone").hidden = false;
    return;
  }
  const [left, right] = match.players.map(escapeHtml);
  setStatus(
    `<div class="export-form">` +
      `<b>Export clips.</b> Makes one video of every hit, with a few seconds around each.` +
      `<div class="export-fields">` +
      `<label>Hits by <select id="export-who">` +
      `<option value="0">${left} (left)</option><option value="1">${right} (right)</option><option value="both">Both players</option>` +
      `</select></label>` +
      `<label>Seconds before <input id="export-before" type="number" min="0" max="10" step="0.5" value="2"></label>` +
      `<label>Seconds after <input id="export-after" type="number" min="0" max="10" step="0.5" value="1"></label>` +
      `<label class="check"><input id="export-labels" type="checkbox" checked> Show a label on each clip</label>` +
      `</div><div id="export-summary" class="muted"></div>` +
      `<div class="setup-buttons"><button id="export-start" class="primary">Export</button><button id="export-close">Cancel</button></div>` +
      `</div>`,
  );
  const summarize = () => {
    const segs = currentExportSegments();
    const total = segs.reduce((s, g) => s + g.to - g.from, 0);
    const hits = segs.reduce((s, g) => s + g.hits.length, 0);
    $("export-summary").textContent = segs.length
      ? `${hits} hits in ${segs.length} clips, ${formatTime(total)} long. Recording takes about that long; keep this tab in front.`
      : "No hits for that player.";
    $("export-start").disabled = !segs.length;
  };
  ["export-who", "export-before", "export-after"].forEach((id) =>
    $(id).addEventListener("input", summarize),
  );
  $("export-start").onclick = () => runExport(currentExportSegments(), $("export-labels").checked);
  $("export-close").onclick = () => setStatus("");
  summarize();
}

function currentExportSegments() {
  const who = $("export-who").value;
  const sides = who === "both" ? [0, 1] : [+who];
  const before = Math.max(0, +$("export-before").value || 0),
    after = Math.max(0, +$("export-after").value || 0);
  return exportSegments(app.match, sides, before, after, video.duration || Infinity);
}

async function runExport(segments, withLabels) {
  if (runningExport) runningExport.cancelled = true;
  if (runningScan) {
    setStatus("Wait for the scan to finish before exporting.");
    return;
  }
  const job = { cancelled: false };
  runningExport = job;
  video.pause();
  const total = segments.reduce((s, g) => s + g.to - g.from, 0);
  setStatus(
    `<b>Recording clips…</b> <span id="export-progress">0%</span> <button id="export-cancel">Cancel</button>` +
      `<span id="export-note" class="bad-text"></span>` +
      `<div class="progress-bar"><i id="export-bar"></i></div>` +
      `<span class="muted">Keep this tab in front until it finishes; recording pauses when it's in the background.</span>` +
      `<span id="export-preview-slot"></span>`,
  );
  $("export-cancel").onclick = () => (job.cancelled = true);

  try {
    const { blob, type } = await recordSegments(segments, withLabels, job, (done) => {
      $("export-bar").style.width = ((done / total) * 100).toFixed(1) + "%";
      $("export-progress").textContent = `${formatTime(done)} of ${formatTime(total)}`;
    });
    const extension = type.startsWith("video/mp4") ? "mp4" : "webm";
    const base = (app.match.fileName || "match").replace(/\.[^.]+$/, "");
    const name = `${base} - hits.${extension}`;
    const url = URL.createObjectURL(blob);
    setStatus(
      `<b>Done.</b> ${segments.length} clips, ${formatTime(total)}, ${(blob.size / 1e6).toFixed(1)} MB. ` +
        `<a class="btn primary" id="export-download" href="${url}" download="${escapeHtml(name)}">Download ${escapeHtml(name)}</a> ` +
        `<button class="export-open">Export again</button>`,
      "ok",
    );
    $("export-download").click(); // start the download right away
  } catch (err) {
    setStatus(
      err.message === "cancelled"
        ? `Export cancelled. <button class="export-open">Export clips</button>`
        : `The export stopped: ${escapeHtml(err.message || err)}. <button class="export-open">Try again</button>`,
      err.message === "cancelled" ? "" : "bad",
    );
  } finally {
    if (runningExport === job) runningExport = null;
  }
}

// Plays each segment and records it. Resolves with { blob, type }.
async function recordSegments(segments, withLabels, job, onProgress) {
  const type = EXPORT_TYPES.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error("this browser can't record video");

  const player = document.createElement("video");
  player.className = "scan-preview";
  player.playsInline = true;
  player.preload = "auto";
  player.src = current.url;
  const slot = $("export-preview-slot");
  if (slot) slot.appendChild(player);
  await new Promise((resolve, reject) => {
    player.onloadedmetadata = resolve;
    player.onerror = () => reject(new Error("the video couldn't be loaded"));
  });

  const canvas = document.createElement("canvas");
  canvas.width = player.videoWidth;
  canvas.height = player.videoHeight;
  const ctx = canvas.getContext("2d");

  // picture from the canvas, sound from the video (routed only into the recording)
  const stream = canvas.captureStream(fps());
  let audio = null;
  try {
    audio = new AudioContext();
    const source = audio.createMediaElementSource(player);
    const out = audio.createMediaStreamDestination();
    source.connect(out);
    out.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    audio.resume();
  } catch (e) {
    audio = null; // no sound in the export
  }

  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((resolve) => (recorder.onstop = resolve));

  const paint = (segment) => {
    ctx.drawImage(player, 0, 0, canvas.width, canvas.height);
    if (withLabels) paintClipLabel(ctx, segment, player.currentTime, canvas);
  };

  let doneBefore = 0;
  try {
    recorder.start(1000);
    recorder.pause();
    for (const segment of segments) {
      if (job.cancelled) throw new Error("cancelled");
      await waitWhileHidden(job);
      player.currentTime = segment.from;
      await new Promise((resolve) => (player.onseeked = resolve));
      paint(segment);
      recorder.resume();
      await player.play();
      await new Promise((resolve, reject) => {
        const onFrame = () => {
          if (job.cancelled) return reject(new Error("cancelled"));
          if (document.hidden) {
            // the browser stops drawing; pause the recording until the tab is back
            player.pause();
            recorder.pause();
            waitWhileHidden(job).then(() => {
              recorder.resume();
              player.play();
              player.requestVideoFrameCallback(onFrame);
            }, reject);
            return;
          }
          paint(segment);
          onProgress(doneBefore + Math.min(player.currentTime, segment.to) - segment.from);
          if (player.currentTime >= segment.to || player.ended) return resolve();
          player.requestVideoFrameCallback(onFrame);
        };
        player.requestVideoFrameCallback(onFrame);
      });
      player.pause();
      recorder.pause();
      doneBefore += segment.to - segment.from;
    }
    recorder.stop();
    await stopped;
  } finally {
    if (recorder.state !== "inactive") recorder.stop();
    player.pause();
    player.removeAttribute("src");
    player.load();
    player.remove();
    if (audio) audio.close();
  }
  if (job.cancelled) throw new Error("cancelled");
  return { blob: new Blob(chunks, { type: type.split(";")[0] }), type };
}

function waitWhileHidden(job) {
  if (!document.hidden) return Promise.resolve();
  const note = $("export-note");
  if (note)
    note.textContent =
      "Paused: this tab is in the background. Recording continues when you come back.";
  return new Promise((resolve, reject) => {
    const check = setInterval(() => {
      if (job.cancelled) {
        clearInterval(check);
        reject(new Error("cancelled"));
      } else if (!document.hidden) {
        clearInterval(check);
        if ($("export-note")) $("export-note").textContent = "";
        resolve();
      }
    }, 250);
  });
}

// "Ike hits Sora  24.2% → 28.5%" for the hit nearest the playhead, plus the video time.
function paintClipLabel(ctx, segment, time, canvas) {
  let hit = segment.hits[0];
  for (const e of segment.hits) if (eventTime(e) <= time + 0.1) hit = e;
  const text = `${attackerName(hit)} hits ${victimName(hit)}   ${hit.from.toFixed(1)}% → ${hit.to.toFixed(1)}%   ${formatTime(time)}`;
  const size = Math.round(canvas.height * 0.032);
  ctx.save();
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  const pad = size * 0.45;
  const w = ctx.measureText(text).width + pad * 2;
  ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
  ctx.fillRect(size * 0.6, size * 0.6, w, size + pad * 1.4);
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "top";
  ctx.fillText(text, size * 0.6 + pad, size * 0.6 + pad * 0.7);
  ctx.restore();
}

document.addEventListener("click", (event) => {
  const target = event.target.closest && event.target.closest("button");
  if (target && target.classList.contains("export-open")) openExportPanel();
});

// Starts the app: connects buttons, inputs and keyboard shortcuts, and lists the scans saved
// in this browser. Loaded last, after all the other scripts.

const MODELS = prepareDigitModels(window.MODELS_RAW);

// ---------- opening a video ----------

function openVideo(file) {
  if (!file) return;
  if (runningScan) {
    runningScan.cancelled = true;
    runningScan.replaced = true;
    runningScan = null;
  }
  if (setup) closeHudSetup();
  if (current.url) URL.revokeObjectURL(current.url);
  current.file = file;
  current.url = URL.createObjectURL(file);
  current.layout = null;
  video.src = current.url;
  $("drop-zone").hidden = true;
  video.load();
}

// Once the browser knows the video's size and length: show its saved scan if there is one,
// otherwise find the HUD and scan it.
video.addEventListener("loadedmetadata", () => {
  if (!current.file) return;
  const storageKey = scanStorageKey(current.file, video.duration);
  const saved = loadScan(storageKey, "Scanned: " + current.file.name);
  if (saved) {
    current.layout = saved.layout || defaultLayout(video.videoWidth, video.videoHeight);
    putMatch(saved);
    showMatch(saved.id);
    setStatus(
      `Loaded the saved scan of this video from this browser. <button class="rescan">Scan again</button> <button class="open-hud-setup">Set HUD position</button>`,
      "ok",
    );
    return;
  }
  renderTrack();
  findHudThenScan();
});

for (const id of ["file-input", "open-video-input"]) {
  $(id).addEventListener("change", (event) => {
    const file = event.target.files[0];
    event.target.value = ""; // so choosing the same file again still fires "change"
    openVideo(file);
  });
}
$("stage").addEventListener("dragover", (event) => event.preventDefault());
$("stage").addEventListener("dragenter", (event) => event.preventDefault());
$("stage").addEventListener("drop", (event) => {
  event.preventDefault();
  openVideo(event.dataTransfer.files[0]);
});

// Buttons inside status messages are recreated with each message, so they're handled here.
document.addEventListener("click", (event) => {
  const target = event.target.closest && event.target.closest("button");
  if (!target) return;
  if (target.classList.contains("open-hud-setup")) openHudSetup();
  if (target.classList.contains("rescan") && current.file) startScan();
});

// ---------- player names ----------

function applyNamesFromInputs() {
  const match = app.match;
  if (!match) return;
  const typed = [$("left-name").value.trim(), $("right-name").value.trim()].map(
    (name, side) => name || PLACEHOLDER_NAMES[side],
  );
  for (const side of [0, 1]) {
    if (typed[side] === match.players[side]) continue;
    if (match.namedByUser) match.namedByUser[side] = true; // a scan in progress keeps it
    if (match.portraits) rememberPortrait(typed[side], match.portraits[side]);
  }
  match.players = typed;
  if (match.storageKey) saveScan(match);
  renderAll();
}

$("left-name").addEventListener("change", applyNamesFromInputs);
$("right-name").addEventListener("change", applyNamesFromInputs);
$("swap-sides").addEventListener("click", () => {
  const left = $("left-name").value;
  $("left-name").value = $("right-name").value;
  $("right-name").value = left;
  applyNamesFromInputs();
});
$("match-picker").addEventListener("change", (event) => showMatch(event.target.value));

// ---------- playback controls ----------

$("step-back").onclick = () => stepFrames(-1);
$("step-forward").onclick = () => stepFrames(1);
$("prev-hit").onclick = () => jumpToEvent(-1);
$("next-hit").onclick = () => jumpToEvent(1);
$("draw-toggle").onclick = () => setDrawing(!drawing.active);
document.querySelectorAll("[data-rate]").forEach((button) => {
  button.onclick = () => {
    video.playbackRate = +button.dataset.rate;
    document.querySelectorAll("[data-rate]").forEach((b) => b.classList.toggle("on", b === button));
  };
});
$("track").addEventListener("click", (event) => {
  const box = $("track").getBoundingClientRect();
  if (video.duration) video.currentTime = ((event.clientX - box.left) / box.width) * video.duration;
});
// changing the lead-in or detection delay moves the hit times
for (const id of ["lead-in", "detect-delay"]) $(id).addEventListener("change", renderAll);

setInterval(updatePlayhead, 100);
video.addEventListener("timeupdate", updatePlayhead);
video.addEventListener("seeked", updatePlayhead);
video.addEventListener("loadedmetadata", renderTrack);

document.addEventListener("keydown", (event) => {
  if (["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName)) return;
  if (handleDrawingKey(event)) {
    event.preventDefault();
    return;
  }
  const actions = {
    " ": () => (video.paused ? video.play() : video.pause()),
    ",": () => stepFrames(-1),
    ".": () => stepFrames(1),
    "[": () => jumpToEvent(-1),
    "]": () => jumpToEvent(1),
  };
  if (!actions[event.key]) return;
  event.preventDefault();
  actions[event.key]();
});

// ---------- exporting tags ----------

$("copy-tags").onclick = async () => {
  if (!app.match) return;
  const tagged = app.match.events
    .filter((e) => e.kind === "hit" && app.tags[e.frame])
    .map((e) => ({
      match: app.match.fileName,
      time: +eventTime(e).toFixed(2),
      attacker: attackerName(e),
      damage_step: +(e.to - e.from).toFixed(1),
      move: app.tags[e.frame],
    }));
  const text = JSON.stringify(tagged, null, 1);
  const output = $("tags-output");
  output.hidden = false;
  output.value = text;
  output.select();
  const button = $("copy-tags");
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
  } catch (e) {
    button.textContent = "Select and copy below";
  }
  setTimeout(() => (button.textContent = "Copy my tags"), 2000);
};

// ---------- start ----------

for (const key of savedScanKeys()) {
  const match = loadScan(key, "Saved: " + key.split("|")[1]);
  if (match) app.matches.push(match);
}
renderMatchMenu();
if (app.matches.length) showMatch(app.matches[0].id);
else renderAll();

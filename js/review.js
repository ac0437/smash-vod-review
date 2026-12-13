// Shows one match: the hit list, the timeline under the video, the stats panel and
// playback controls. A match looks like
//   {
//     id, label, fileName, storageKey,   // storageKey: where the scan is saved (storage.js)
//     fps, frameCount,
//     players: [leftName, rightName],
//     portraits: [leftFingerprint, rightFingerprint] or null,
//     layout: HUD position (hud.js) or null,
//     events: timeline events (timeline.js), each with an `id`,
//     scanning: true while the scan is still running,
//   }

const $ = (id) => document.getElementById(id);
const video = $("video");

const PLACEHOLDER_NAMES = ["Left player", "Right player"];
const SIDES = ["left", "right"];

const app = {
  matches: [], // everything in the Match menu
  match: null, // the one on screen
  tags: {}, // move tags for the match on screen, by hit frame
  currentEventId: null, // the event the playhead is at
};

// ---------- names and times ----------

const victimName = (e) => app.match.players[e.victim];
const attackerName = (e) => app.match.players[1 - e.victim];
const attackerSide = (e) => SIDES[1 - e.victim];

const fps = () => (app.match ? app.match.fps : 60);
const detectDelay = () => +$("detect-delay").value || 0;
const leadIn = () => +$("lead-in").value || 0;

// When an event happened in the video, in seconds. A hit is only seen on the counter
// some frames after it lands, so hit times are moved back by the detection delay.
function eventTime(e) {
  const frame = e.kind === "hit" ? e.frame - detectDelay() : e.frame;
  return Math.max(0, frame / fps());
}

function formatTime(seconds) {
  seconds = Math.max(0, seconds);
  const minutes = Math.floor(seconds / 60);
  return minutes + ":" + (seconds % 60).toFixed(1).padStart(4, "0");
}

function escapeHtml(text) {
  return String(text).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
}

// ---------- showing a match ----------

function showMatch(id) {
  const match = app.matches.find((m) => m.id === id);
  if (!match) return;
  app.match = match;
  app.tags = loadTags(match);
  app.currentEventId = null;
  $("tags-output").hidden = true; // an export from another match
  $("match-picker").value = id;
  $("left-name").value = match.players[0];
  $("right-name").value = match.players[1];
  loadDrawings(match);
  renderAll();
}

// Adds a match to the menu, replacing any with the same id.
function putMatch(match) {
  app.matches = app.matches.filter((m) => m.id !== match.id);
  app.matches.push(match);
  renderMatchMenu();
}

function removeMatch(match) {
  app.matches = app.matches.filter((m) => m !== match);
  renderMatchMenu();
}

function renderMatchMenu() {
  $("match-picker").innerHTML = app.matches
    .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`)
    .join("");
  if (app.match && app.matches.includes(app.match)) $("match-picker").value = app.match.id;
}

function renderAll() {
  renderHitList();
  renderTrack();
  renderTagCount();
  renderStats();
}

// ---------- hit list ----------

function renderHitList() {
  const list = $("hit-list");
  list.innerHTML = "";
  const events = app.match ? app.match.events : [];
  if (!events.length) {
    const message =
      app.match && app.match.scanning
        ? "Reading this video. Hits appear here as they are found."
        : "No hits found yet. Choose a video and the scan starts on its own.";
    list.innerHTML = `<div class="empty">${message}</div>`;
    return;
  }
  for (const e of events) list.appendChild(e.kind === "hit" ? hitRow(e) : stockRow(e));
}

function hitRow(e) {
  const row = eventRow(e);
  row.querySelector(".who").innerHTML =
    `<span class="side-${attackerSide(e)}">${escapeHtml(attackerName(e))}</span> hits ` +
    escapeHtml(victimName(e));
  row.querySelector(".damage").textContent =
    `${e.from.toFixed(1)}% → ${e.to.toFixed(1)}% (+${(e.to - e.from).toFixed(1)})`;

  const tag = document.createElement("input");
  tag.id = "tag-" + e.id;
  tag.placeholder = "Which move was it?";
  tag.setAttribute("list", movesListFor(attackerName(e)));
  tag.value = app.tags[e.frame] || "";
  tag.addEventListener("click", (ev) => ev.stopPropagation()); // typing shouldn't seek
  tag.addEventListener("keydown", (ev) => ev.stopPropagation()); // or trigger shortcuts
  tag.addEventListener("input", () => {
    if (tag.value) app.tags[e.frame] = tag.value;
    else delete app.tags[e.frame];
    saveTags(app.match, app.tags);
    renderTagCount();
  });
  row.appendChild(tag);
  return row;
}

function stockRow(e) {
  const row = eventRow(e);
  row.classList.add("stock-row");
  row.querySelector(".who").textContent =
    `${victimName(e)} loses ${e.final ? "the last stock (game end)" : "a stock"}`;
  row.querySelector(".damage").textContent = `${e.from.toFixed(1)}% → 0%`;
  return row;
}

function eventRow(e) {
  const row = document.createElement("div");
  row.className = "row";
  row.tabIndex = 0;
  row.dataset.id = e.id;
  row.innerHTML = `<div class="time">${formatTime(eventTime(e))}</div><div><div class="who"></div><div class="damage"></div></div>`;
  row.addEventListener("click", () => playFrom(e));
  row.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") playFrom(e);
  });
  return row;
}

// A <datalist> of the character's moves for the tag box (only characters with move data).
function movesListFor(character) {
  const moves = window.MOVES[character];
  if (!moves) return "";
  const id = "moves-" + character;
  if (!$(id)) {
    const list = document.createElement("datalist");
    list.id = id;
    list.innerHTML = moves.map((m) => `<option value="${escapeHtml(m)}">`).join("");
    document.body.appendChild(list);
  }
  return id;
}

function renderTagCount() {
  const hits = app.match ? app.match.events.filter((e) => e.kind === "hit") : [];
  const tagged = hits.filter((e) => app.tags[e.frame]).length;
  $("tag-count").textContent = `${tagged} of ${hits.length} hits tagged`;
}

// ---------- timeline under the video ----------

function renderTrack() {
  const track = $("track");
  track.querySelectorAll(".tick").forEach((t) => t.remove());
  const duration = video.duration || (app.match ? app.match.frameCount / fps() : 60);
  for (const e of app.match ? app.match.events : []) {
    const tick = document.createElement("div");
    tick.className = "tick " + (e.kind === "stock" ? "stock" : "side-" + attackerSide(e));
    tick.style.left = (eventTime(e) / duration) * 100 + "%";
    tick.dataset.id = e.id;
    track.appendChild(tick);
  }
  // a marker above the line for each moment with drawings on it
  for (const frame of app.match ? drawnFrames() : []) {
    const mark = document.createElement("div");
    mark.className = "tick drawn";
    mark.title = "Drawing at " + formatTime(frame / fps());
    mark.style.left = (frame / fps() / duration) * 100 + "%";
    mark.onclick = (event) => {
      event.stopPropagation();
      video.pause();
      video.currentTime = (frame + 0.5) / fps();
    };
    track.appendChild(mark);
  }
  const [left, right] = app.match ? app.match.players : PLACEHOLDER_NAMES;
  $("legend").innerHTML =
    `<span><i class="dot side-left"></i>Hit by <b>${escapeHtml(left)}</b> (left side)</span>` +
    `<span><i class="dot side-right"></i>Hit by <b>${escapeHtml(right)}</b> (right side)</span>` +
    `<span><i class="dot stock"></i>Stock lost</span>` +
    `<span><i class="dot drawn"></i>Drawing</span>`;
}

// ---------- stats ----------

function computeStats(match) {
  const hits = match.events.filter((e) => e.kind === "hit");
  const stocks = match.events.filter((e) => e.kind === "stock");
  const damage = (list) => list.reduce((sum, e) => sum + e.to - e.from, 0);

  const perSide = [0, 1].map((side) => {
    const landed = hits.filter((e) => e.victim !== side); // hits this side's player landed
    const steps = landed.map((e) => e.to - e.from);
    // Hits it took to take each of the opponent's stocks. The last group may still be going.
    const groups = [];
    let after = -1;
    for (const stock of stocks.filter((e) => e.victim !== side)) {
      const group = landed.filter((e) => e.frame > after && e.frame <= stock.frame);
      groups.push({ frame: stock.frame, hits: group.length, damage: damage(group), taken: true });
      after = stock.frame;
    }
    const ongoing = landed.filter((e) => e.frame > after);
    if (ongoing.length)
      groups.push({
        frame: ongoing[ongoing.length - 1].frame,
        hits: ongoing.length,
        damage: damage(ongoing),
        taken: false,
      });
    const kos = groups.filter((g) => g.taken);
    return {
      hits: landed.length,
      dealt: damage(landed),
      taken: damage(hits.filter((e) => e.victim === side)),
      average: landed.length ? damage(landed) / landed.length : 0,
      biggest: steps.length ? Math.max(...steps) : 0,
      kos: kos.length,
      hitsPerKo: kos.length ? kos.reduce((sum, g) => sum + g.hits, 0) / kos.length : null,
      groups,
    };
  });

  // a trade: both players' percents rose within half a second of each other
  const tradeWindow = Math.round(match.fps / 2);
  let trades = 0;
  for (const a of hits.filter((e) => e.victim === 1))
    for (const b of hits.filter((e) => e.victim === 0))
      if (Math.abs(a.frame - b.frame) <= tradeWindow) trades++;

  return { perSide, trades };
}

function renderStats() {
  const panel = $("stats");
  if (!app.match || !app.match.events.length) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  const { perSide, trades } = computeStats(app.match);
  const [L, R] = perSide;
  const [left, right] = app.match.players.map(escapeHtml);
  const one = (x) => x.toFixed(1);
  const row = (label, l, r) => `<tr><td>${label}</td><td>${l}</td><td>${r}</td></tr>`;
  panel.innerHTML = `<h2>Match stats</h2>
    <table>
      <tr><th></th><th class="side-left">${left}</th><th class="side-right">${right}</th></tr>
      ${row("Hits landed", L.hits, R.hits)}
      ${row("Damage dealt", one(L.dealt) + "%", one(R.dealt) + "%")}
      ${row("Damage taken", one(L.taken) + "%", one(R.taken) + "%")}
      ${row("Percent per hit (avg)", one(L.average), one(R.average))}
      ${row("Percent per hit (max)", one(L.biggest), one(R.biggest))}
      ${row("KOs taken from the opponent", L.kos, R.kos)}
      ${row("Hits per KO (avg)", L.hitsPerKo == null ? "-" : one(L.hitsPerKo), R.hitsPerKo == null ? "-" : one(R.hitsPerKo))}
      <tr><td>Trades</td><td colspan="2" class="center">${trades}</td></tr>
    </table>
    <h2>Hits it took to take each stock</h2>
    <div class="stock-groups"></div>
    <p class="note">Hits are visible percent steps, so a flurry hidden by the damage flash counts as one. Damage totals are exact. A trade is both players' percents rising within half a second.</p>`;

  const groupsBox = panel.querySelector(".stock-groups");
  perSide.forEach((stats, side) => {
    stats.groups.forEach((g, i) => {
      const button = document.createElement("button");
      button.className = "stock-group";
      const what = g.taken ? "took stock " + (i + 1) : "in progress";
      button.innerHTML =
        `<span><b class="side-${SIDES[side]}">${escapeHtml(app.match.players[side])}</b> ${what}: ${g.hits} hit${g.hits === 1 ? "" : "s"}</span>` +
        `<span class="meta">${one(g.damage)}% · ${formatTime(g.frame / fps())}</span>`;
      button.onclick = () => playFromSeconds(g.frame / fps() - 3);
      groupsBox.appendChild(button);
    });
  });
}

// ---------- playback ----------

function playFrom(e) {
  playFromSeconds(eventTime(e) - leadIn());
}

function playFromSeconds(seconds) {
  if (!video.src) {
    $("drop-zone").hidden = false; // no video open yet: show the file chooser
    return;
  }
  video.currentTime = Math.max(0, seconds);
  video.play().catch(() => {});
}

function stepFrames(count) {
  video.pause();
  video.currentTime = Math.max(0, (video.currentTime || 0) + count / fps());
}

// Jumps to the next or previous event from the current position.
function jumpToEvent(direction) {
  const now = video.currentTime || 0;
  const events = app.match ? app.match.events : [];
  const startOf = (e) => Math.max(0, eventTime(e) - leadIn());
  if (direction > 0) {
    const next = events.find((e) => startOf(e) > now + 0.3);
    if (next) playFrom(next);
  } else {
    const earlier = events.filter((e) => startOf(e) < now - 1.2);
    if (earlier.length) playFrom(earlier[earlier.length - 1]);
  }
}

// Moves the playhead and highlights the event the video has most recently passed.
function updatePlayhead() {
  const now = video.currentTime || 0;
  $("clock").textContent = formatTime(now) + " · f" + Math.round(now * fps());
  $("playhead").style.left = (now / (video.duration || 1)) * 100 + "%";

  let current = null;
  for (const e of app.match ? app.match.events : []) {
    if (eventTime(e) <= now + 0.05) current = e;
    else break;
  }
  const id = current ? current.id : null;
  if (id === app.currentEventId) return;
  app.currentEventId = id;
  document.querySelectorAll(".current").forEach((el) => el.classList.remove("current"));
  if (!current) return;
  const row = document.querySelector(`#hit-list .row[data-id="${id}"]`);
  if (row) {
    row.classList.add("current");
    const list = $("hit-list");
    const listBox = list.getBoundingClientRect(),
      rowBox = row.getBoundingClientRect();
    if (rowBox.top < listBox.top || rowBox.bottom > listBox.bottom)
      list.scrollTop += rowBox.top - listBox.top - 40;
  }
  const tick = document.querySelector(`#track .tick[data-id="${id}"]`);
  if (tick) tick.classList.add("current");
}

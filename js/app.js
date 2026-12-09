// UI: video player, hit list, stats, scanning
const BUNDLE = { moves: window.MOVES, matches: [] };
const MODELS_RAW = window.MODELS_RAW,
  FACE_SEEDS = window.FACE_SEEDS;
// ===================== app =====================
const $ = (id) => document.getElementById(id);
const v = $("v");
const MODELS = prepModels(MODELS_RAW);
let FPS = 60;
let MATCH = null,
  DATA = { events: [], moves: BUNDLE.moves };
let labels = {};
const CHARS = Object.keys(BUNDLE.moves);
// colors follow the side of the screen, so a hit keeps its color when names change
const CLS = (n) => (MATCH && MATCH.players[1] === n && MATCH.players[0] !== n ? "S" : "K");
const COLV = (c) => (c === "K" ? "var(--kaz)" : "var(--sora)");
const LEFT0 = "Left player",
  RIGHT0 = "Right player";
function knownFaces() {
  let l = [];
  try {
    l = JSON.parse(lsGet("vod-faces") || "[]");
  } catch (e) {}
  return FACE_SEEDS.concat(l);
}
function learnFace(name, f) {
  if (!f || !name || name === LEFT0 || name === RIGHT0) return;
  let l = [];
  try {
    l = JSON.parse(lsGet("vod-faces") || "[]");
  } catch (e) {}
  if (knownFaces().some((k) => k.name === name && faceDist(k.f, f) < 0.3)) return;
  l.push({ name, f: Array.from(f, (x) => +x.toFixed(3)) });
  if (l.length > 80) l = l.slice(-80);
  lsSet("vod-faces", JSON.stringify(l));
}
const fmt = (t) => {
  t = Math.max(0, t);
  const m = Math.floor(t / 60);
  return m + ":" + (t % 60).toFixed(1).padStart(4, "0");
};
const evT = (e) => (e.kind === "reset" ? e.n / FPS : hitT(e));
const hitT = (e) => Math.max(0, (e.n - (+$("off").value || 0)) / FPS);
const seekT = (e) => Math.max(0, evT(e) - (+$("lead").value || 0));
const lsGet = (k) => {
  try {
    return localStorage.getItem(k);
  } catch (e) {
    return null;
  }
};
const lsSet = (k, x) => {
  try {
    localStorage.setItem(k, x);
  } catch (e) {}
};

function applyNames(m) {
  for (const e of m.events) {
    e.vic = m.players[e.p];
    e.atk = e.kind === "hit" ? m.players[1 - e.p] : null;
  }
}
function lkey() {
  return "vod-labels-n-" + MATCH.key;
}
function snap(n) {
  let b = null;
  for (const e of DATA.events) {
    if (
      e.kind === "hit" &&
      Math.abs(e.n - n) <= 20 &&
      (!b || Math.abs(e.n - n) < Math.abs(b.n - n))
    )
      b = e;
  }
  return b ? b.n : n;
}
function loadLabels() {
  labels = {};
  try {
    labels = JSON.parse(lsGet(lkey()) || "{}");
  } catch (e) {}
}
function save() {
  lsSet(lkey(), JSON.stringify(labels));
}

// ---------- hit list ----------
const list = $("list");
function ensureDatalists() {
  for (const ch of CHARS) {
    if ($("dl-" + ch)) continue;
    const dl = document.createElement("datalist");
    dl.id = "dl-" + ch;
    dl.innerHTML = BUNDLE.moves[ch]
      .map((m) => `<option value="${m.replace(/"/g, "&quot;")}">`)
      .join("");
    document.body.appendChild(dl);
  }
}
function render() {
  list.innerHTML = "";
  if (!DATA.events.length) {
    list.innerHTML =
      MATCH && MATCH.pending
        ? '<div class="empty">Reading this video. Hits appear here as they are found.</div>'
        : '<div class="empty">No hits found yet. Choose a video and the scan starts on its own.</div>';
  }
  for (const e of DATA.events) {
    const r = document.createElement("div");
    r.className = "row" + (e.kind === "reset" ? " ko" : "");
    r.tabIndex = 0;
    r.dataset.id = e.id;
    const t = evT(e);
    if (e.kind === "hit") {
      const c = CLS(e.atk);
      r.innerHTML = `<div class="time">${fmt(t)}</div><div><div class="who"><span class="${c}"></span> hits </div><div class="dmg"></div></div>`;
      r.querySelector(".who").innerHTML =
        `<span class="${c}">${esc(e.atk)}</span> hits ${esc(e.vic)}`;
      r.querySelector(".dmg").textContent =
        `${e.a.toFixed(1)}% → ${e.b.toFixed(1)}% (+${(e.b - e.a).toFixed(1)})`;
      const i = document.createElement("input");
      i.setAttribute("list", "dl-" + e.atk);
      i.placeholder = "Which move was it?";
      i.id = "lab" + e.id;
      i.value = labels[e.n] || "";
      i.addEventListener("click", (ev) => ev.stopPropagation());
      i.addEventListener("keydown", (ev) => ev.stopPropagation());
      i.addEventListener("input", () => {
        if (i.value) labels[e.n] = i.value;
        else delete labels[e.n];
        save();
        upd();
      });
      r.appendChild(i);
    } else {
      r.innerHTML = `<div class="time">${fmt(t)}</div><div><div class="who"></div><div class="dmg"></div></div>`;
      r.querySelector(".who").textContent =
        `${e.vic} loses ${e.final ? "the last stock (game end)" : "a stock"}`;
      r.querySelector(".dmg").textContent = `${e.a.toFixed(1)}% → 0%`;
    }
    r.addEventListener("click", () => go(e));
    r.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") go(e);
    });
    list.appendChild(r);
  }
  drawTrack();
  upd();
}
function esc(s) {
  return String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
}
function drawTrack() {
  const tr = $("track");
  tr.querySelectorAll(".tk").forEach((x) => x.remove());
  const d = v.duration || (MATCH ? MATCH.frames / FPS : 60);
  for (const e of DATA.events) {
    const k = document.createElement("div");
    k.className = "tk " + (e.kind === "reset" ? "reset" : CLS(e.atk));
    k.style.left = (evT(e) / d) * 100 + "%";
    k.dataset.id = e.id;
    tr.appendChild(k);
  }
  const [a, b] = MATCH ? MATCH.players : ["Left", "Right"];
  $("legend").innerHTML =
    `<span><i class="dot" style="background:var(--kaz)"></i>Hit by <b>${esc(a)}</b> (left side)</span><span><i class="dot" style="background:var(--sora)"></i>Hit by <b>${esc(b)}</b> (right side)</span><span><i class="dot" style="background:var(--fg);opacity:.55"></i>Stock lost</span>`;
}
function upd() {
  const n = DATA.events.filter((e) => e.kind === "hit" && labels[e.n]).length;
  $("count").textContent =
    n + " of " + DATA.events.filter((e) => e.kind === "hit").length + " hits tagged";
}
function go(e) {
  if (!v.src) {
    $("drop").hidden = false;
    return;
  }
  v.currentTime = seekT(e);
  v.play().catch(() => {});
}
let activeId = null;
function tick() {
  const t = v.currentTime || 0,
    d = v.duration || 1;
  $("clock").textContent = fmt(t) + " · f" + Math.round(t * FPS);
  $("ph").style.left = (t / d) * 100 + "%";
  let a = null;
  for (const e of DATA.events) {
    if (evT(e) <= t + 0.05) a = e;
    else break;
  }
  const id = a ? a.id : null;
  if (id !== activeId) {
    activeId = id;
    document.querySelectorAll(".row.act").forEach((x) => x.classList.remove("act"));
    document.querySelectorAll(".tk.act").forEach((x) => x.classList.remove("act"));
    if (a) {
      const r = list.querySelector(`.row[data-id="${a.id}"]`);
      if (r) {
        r.classList.add("act");
        const lb = list.getBoundingClientRect(),
          rb = r.getBoundingClientRect();
        if (rb.top < lb.top || rb.bottom > lb.bottom) list.scrollTop += rb.top - lb.top - 40;
      }
      const k = $("track").querySelector(`.tk[data-id="${a.id}"]`);
      if (k) k.classList.add("act");
    }
  }
}
setInterval(tick, 100);
v.addEventListener("timeupdate", tick);
v.addEventListener("seeked", tick);

// ---------- stats ----------
function computeStats() {
  const ev = DATA.events,
    hits = ev.filter((e) => e.kind === "hit"),
    resets = ev.filter((e) => e.kind === "reset");
  const S = {},
    P = MATCH.players;
  for (const a of P) {
    const opp = P[0] === a ? P[1] : P[0];
    const mine = hits.filter((e) => e.atk === a),
      d = mine.map((e) => e.b - e.a);
    const sum = d.reduce((x, y) => x + y, 0);
    const stocks = [];
    let from = -1;
    for (const r of resets.filter((r) => r.vic === opp)) {
      const h = mine.filter((e) => e.n > from && e.n <= r.n);
      stocks.push({
        n: r.n,
        hits: h.length,
        dmg: h.reduce((x, e) => x + e.b - e.a, 0),
        done: true,
      });
      from = r.n;
    }
    const tail = mine.filter((e) => e.n > from);
    if (tail.length)
      stocks.push({
        n: tail[tail.length - 1].n,
        hits: tail.length,
        dmg: tail.reduce((x, e) => x + e.b - e.a, 0),
        done: false,
      });
    const taken = hits.filter((e) => e.vic === a).reduce((x, e) => x + e.b - e.a, 0);
    S[a] = {
      n: mine.length,
      sum,
      avg: mine.length ? sum / mine.length : 0,
      max: d.length ? Math.max(...d) : 0,
      taken,
      stocks,
      kos: stocks.filter((s) => s.done),
    };
  }
  const trades = [];
  const W = Math.round(FPS / 2);
  for (const x of hits.filter((e) => e.atk === P[0]))
    for (const y of hits.filter((e) => e.atk === P[1]))
      if (Math.abs(x.n - y.n) <= W) trades.push({ n: Math.min(x.n, y.n) });
  return { S, trades };
}
function renderStats() {
  const el = $("stats");
  if (!MATCH || !DATA.events.length) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const { S, trades } = computeStats(),
    [a, b] = MATCH.players,
    A = S[a],
    B = S[b];
  const f = (x) => x.toFixed(1);
  const hpk = (s) => (s.kos.length ? f(s.kos.reduce((x, y) => x + y.hits, 0) / s.kos.length) : "-");
  el.innerHTML = `<h2>Match stats</h2>
  <table><tr><th></th><th class="${CLS(a)}">${esc(a)}</th><th class="${CLS(b)}">${esc(b)}</th></tr>
  <tr><td>Hits landed</td><td>${A.n}</td><td>${B.n}</td></tr>
  <tr><td>Damage dealt</td><td>${f(A.sum)}%</td><td>${f(B.sum)}%</td></tr>
  <tr><td>Damage taken</td><td>${f(A.taken)}%</td><td>${f(B.taken)}%</td></tr>
  <tr><td>Percent per hit (avg)</td><td>${f(A.avg)}</td><td>${f(B.avg)}</td></tr>
  <tr><td>Percent per hit (max)</td><td>${f(A.max)}</td><td>${f(B.max)}</td></tr>
  <tr><td>KOs taken from the opponent</td><td>${A.kos.length}</td><td>${B.kos.length}</td></tr>
  <tr><td>Hits per KO (avg)</td><td>${hpk(A)}</td><td>${hpk(B)}</td></tr>
  <tr><td>Trades</td><td colspan="2" style="text-align:center">${trades.length}</td></tr></table>
  <h2>Hits it took to take each stock</h2><div id="stocklist" style="display:flex;flex-direction:column;gap:6px"></div>
  <p class="note">Hits are visible percent steps, so a flurry hidden by the damage flash counts as one. Damage totals are exact. A trade is both players' percents rising within half a second.</p>`;
  const L = el.querySelector("#stocklist");
  for (const p of [a, b]) {
    S[p].stocks.forEach((s, i) => {
      const btn = document.createElement("button");
      btn.className = "stock";
      btn.innerHTML = `<span><b style="color:${COLV(CLS(p))}">${esc(p)}</b> ${s.done ? "took stock " + (i + 1) : "in progress"}: ${s.hits} hit${s.hits === 1 ? "" : "s"}</span><span class="m">${f(s.dmg)}% · ${fmt(s.n / FPS)}</span>`;
      btn.onclick = () => {
        if (!v.src) {
          $("drop").hidden = false;
          return;
        }
        v.currentTime = Math.max(0, s.n / FPS - 3);
        v.play().catch(() => {});
      };
      L.appendChild(btn);
    });
  }
}

// ---------- matches ----------
function setMatchOptions() {
  $("match").innerHTML = BUNDLE.matches
    .map((m) => `<option value="${esc(m.key)}">${esc(m.label)}</option>`)
    .join("");
  if (MATCH && BUNDLE.matches.includes(MATCH)) $("match").value = MATCH.key;
}
function pick(key) {
  MATCH = BUNDLE.matches.find((m) => m.key === key);
  if (!MATCH) return;
  DATA.events = MATCH.events;
  FPS = MATCH.fps || 60;
  applyNames(MATCH);
  $("match").value = key;
  $("pl0").value = MATCH.players[0];
  $("pl1").value = MATCH.players[1];
  activeId = null;
  ensureDatalists();
  loadLabels();
  render();
  renderStats();
}
$("match").addEventListener("change", (e) => pick(e.target.value));
function renameFromInputs() {
  if (!MATCH) return;
  const nv = [$("pl0").value.trim() || LEFT0, $("pl1").value.trim() || RIGHT0];
  for (const i of [0, 1])
    if (nv[i] !== MATCH.players[i]) {
      if (MATCH.userSet) MATCH.userSet[i] = true;
      if (MATCH.faces) learnFace(nv[i], MATCH.faces[i]);
    }
  MATCH.players = nv;
  applyNames(MATCH);
  if (MATCH.cacheKey)
    lsSet(
      MATCH.cacheKey,
      JSON.stringify({
        players: MATCH.players,
        faces: MATCH.faces || null,
        fps: MATCH.fps,
        frames: MATCH.frames,
        events: MATCH.events.map(({ n, kind, p, a, b, final }) => ({ n, kind, p, a, b, final })),
      }),
    );
  render();
  renderStats();
}
function remember() {
  lsSet("vod-names", JSON.stringify([$("pl0").value.trim(), $("pl1").value.trim()]));
}
$("pl0").addEventListener("change", () => {
  remember();
  renameFromInputs();
});
$("pl1").addEventListener("change", () => {
  remember();
  renameFromInputs();
});
$("swap").addEventListener("click", () => {
  const a = $("pl0").value;
  $("pl0").value = $("pl1").value;
  $("pl1").value = a;
  remember();
  renameFromInputs();
});

// ---------- scanning ----------
let scanning = null; // {cancel:true}
const sig = (f, d) => "vod-scan-v1|" + f.name + "|" + f.size + "|" + d.toFixed(2);
function setStatus(html, cls) {
  const s = $("scan");
  s.hidden = !html;
  s.className = "scan " + (cls || "");
  s.innerHTML = html || "";
}
async function scanVideo(url, layout, onProgress, ctl, onPartial) {
  const sv = document.createElement("video");
  sv.muted = true;
  sv.playsInline = true;
  sv.preload = "auto";
  sv.src = url;
  await new Promise((res, rej) => {
    sv.onloadedmetadata = res;
    sv.onerror = () => rej(new Error("This browser could not decode the video."));
  });
  const dur = sv.duration;
  const reader = new FrameReader(layout, MODELS);
  let procMs = 0,
    lastPartial = performance.now();
  const samples = [],
    faces = [[], []];
  let rate = 2;
  sv.playbackRate = rate;
  let wallT = performance.now(),
    wallMedia = 0,
    wallN = 0,
    minDt = 1 / 30;
  try {
    await new Promise((res, rej) => {
      const step = (now, meta) => {
        if (ctl.cancel) {
          return rej(new Error("cancelled"));
        }
        const tp = performance.now();
        const [r1, r2] = reader.readPercents(sv);
        // fingerprint the portraits on a few frames where both counters are visible
        if (r1 != null && r2 != null && faces[0].length < 15 && samples.length % 9 === 0) {
          reader.readPortraits(sv).forEach((f, side) => faces[side].push(f));
        }
        samples.push([meta.mediaTime, r1, r2]);
        wallN++;
        procMs += performance.now() - tp;
        window.__scan = { samples: samples.length, rate, procMs, minDt, all: samples };
        onProgress(meta.mediaTime / dur);
        if (onPartial && performance.now() - lastPartial > 2000) {
          lastPartial = performance.now();
          onPartial(samples, minDt, dur, faces);
        }
        // keep up: if frames are being skipped, slow the playback down
        if (samples.length > 1) {
          const d = meta.mediaTime - samples[samples.length - 2][0];
          if (d > 0.004 && d < minDt) minDt = d;
        }
        if (performance.now() - wallT > 1500 && samples.length > 20) {
          const dm = meta.mediaTime - wallMedia,
            ratio = wallN / Math.max(1, dm / minDt);
          if (ratio < 0.9 && rate > 0.5) {
            rate = Math.max(0.5, rate * 0.75);
            sv.playbackRate = rate;
          } else if (ratio > 0.97 && rate < 3) {
            rate = Math.min(3, rate * 1.15);
            sv.playbackRate = rate;
          }
          wallT = performance.now();
          wallMedia = meta.mediaTime;
          wallN = 0;
        }
        sv.requestVideoFrameCallback(step);
      };
      sv.onended = () => res();
      sv.onerror = () => rej(new Error("Playback failed during the scan."));
      sv.requestVideoFrameCallback(step);
      sv.play().catch((e) => rej(e));
      const poll = setInterval(() => {
        if (ctl.cancel) {
          clearInterval(poll);
          rej(new Error("cancelled"));
        }
      }, 250);
      sv.addEventListener("ended", () => clearInterval(poll));
    });
  } finally {
    sv.pause();
  }
  // map media times to frame indices
  const dts = [];
  for (let i = 1; i < Math.min(samples.length, 200); i++) {
    const d = samples[i][0] - samples[i - 1][0];
    if (d > 0) dts.push(d);
  }
  dts.sort((x, y) => x - y);
  const base = dts.length ? dts[0] : 1 / 60;
  let fps = Math.round(1 / base);
  const snapf = [24, 25, 30, 48, 50, 60, 120];
  fps = snapf.reduce((p, c) => (Math.abs(c - fps) < Math.abs(p - fps) ? c : p), 60);
  const N = Math.round(dur * fps),
    s0 = new Array(N).fill(null),
    s1 = new Array(N).fill(null);
  for (const [t, a, b] of samples) {
    const i = Math.round(t * fps);
    if (i >= 0 && i < N) {
      s0[i] = a;
      s1[i] = b;
    }
  }
  sv.removeAttribute("src");
  sv.load();
  return {
    fps,
    frames: N,
    s0,
    s1,
    faces: faces[0].length >= 3 ? [faceMedian(faces[0]), faceMedian(faces[1])] : null,
  };
}
function toSeries(samples, minDt, dur) {
  const snapf = [24, 25, 30, 48, 50, 60, 120];
  let fps = Math.round(1 / (minDt || 1 / 60));
  fps = snapf.reduce((p, c) => (Math.abs(c - fps) < Math.abs(p - fps) ? c : p), 60);
  const N = Math.max(1, Math.round(dur * fps)),
    s0 = new Array(N).fill(null),
    s1 = new Array(N).fill(null);
  for (const [t, a, b] of samples) {
    const i = Math.round(t * fps);
    if (i >= 0 && i < N) {
      s0[i] = a;
      s1[i] = b;
    }
  }
  return { fps, N, s0, s1 };
}
function showPending(m, evs) {
  if (!BUNDLE.matches.includes(m)) return;
  m.events = evs.map((e, i) => ({
    id: i,
    n: e.n,
    kind: e.kind,
    p: e.p,
    a: e.a,
    b: e.b,
    final: !!e.final,
  }));
  if (MATCH !== m) return;
  DATA.events = m.events;
  applyNames(m);
  const typing = document.activeElement && list.contains(document.activeElement);
  if (!typing) render();
  renderStats();
}
function applyRecognition(m) {
  const K = knownFaces();
  for (const i of [0, 1]) {
    if (m.userSet && m.userSet[i]) continue;
    const r = recognize(m.faces[i], K);
    m.recog[i] = r;
    m.players[i] = r ? r.name : i ? RIGHT0 : LEFT0;
  }
  if (MATCH === m) {
    $("pl0").value = m.players[0];
    $("pl1").value = m.players[1];
    applyNames(m);
    render();
    renderStats();
  }
}
async function startScan(file, url, layout = curLayout) {
  curLayout = layout;
  if (scanning) scanning.cancel = true;
  const ctl = { cancel: false };
  scanning = ctl;
  const t0 = performance.now();
  setStatus(
    `<b>Reading the damage counters…</b> <span id="sp">0%</span> <button id="scancancel">Cancel</button><div class="pb"><i id="pbi"></i></div><span class="muted">The page is playing your video in the background and reading both percent counters to find every hit. Keep this tab open and visible until it finishes. The video stays on your device.</span>`,
  );
  $("scancancel").onclick = () => {
    ctl.cancel = true;
  };
  const pend = {
    key: "pending",
    label: "Reading: " + file.name,
    file: file.name,
    frames: Math.round((v.duration || 0) * 60),
    fps: 60,
    players: [LEFT0, RIGHT0],
    events: [],
    pending: true,
    userSet: [false, false],
    recog: [null, null],
  };
  BUNDLE.matches = BUNDLE.matches.filter((x) => x.key !== "pending");
  BUNDLE.matches.push(pend);
  setMatchOptions();
  pick("pending");
  try {
    const res = await scanVideo(
      url,
      layout,
      (p) => {
        $("pbi").style.width = (p * 100).toFixed(1) + "%";
        const el = (performance.now() - t0) / 1000,
          left = p > 0.02 ? (el * (1 - p)) / p : null;
        $("sp").textContent =
          (p * 100).toFixed(0) +
          "%" +
          (left != null ? " · about " + Math.ceil(left) + "s left" : "");
      },
      ctl,
      (smp, mdt, dur, fc) => {
        if (fc && fc[0].length >= 3 && !pend.faces) {
          pend.faces = [faceMedian(fc[0]), faceMedian(fc[1])];
          applyRecognition(pend);
        }
        const r = toSeries(smp, mdt, dur);
        pend.fps = r.fps;
        showPending(pend, buildEvents(r.s0, r.s1, false));
      },
    );
    const ev = buildEvents(res.s0, res.s1);
    BUNDLE.matches = BUNDLE.matches.filter((x) => x !== pend);
    const key =
      "s-" +
      Math.abs(
        [...sig(file, v.duration || 0)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7),
      ).toString(36);
    if (res.faces) {
      pend.faces = res.faces;
      applyRecognition(pend);
    }
    const players = pend.players.slice();
    const m = {
      key,
      label: "Scanned: " + file.name,
      file: file.name,
      frames: res.frames,
      fps: res.fps,
      players,
      faces: pend.faces || null,
      layout,
      cacheKey: sig(file, v.duration || 0),
      events: ev.map((e, i) => ({
        id: i,
        n: e.n,
        kind: e.kind,
        p: e.p,
        a: e.a,
        b: e.b,
        final: e.final || false,
      })),
    };
    lsSet(
      m.cacheKey,
      JSON.stringify({
        players,
        faces: m.faces,
        layout,
        fps: res.fps,
        frames: res.frames,
        events: m.events.map(({ n, kind, p, a, b, final }) => ({ n, kind, p, a, b, final })),
      }),
    );
    const ex = BUNDLE.matches.findIndex((x) => x.key === key);
    if (ex >= 0) BUNDLE.matches[ex] = m;
    else BUNDLE.matches.push(m);
    setMatchOptions();
    pick(key);
    const nh = m.events.filter((e) => e.kind === "hit").length;
    const who = [0, 1]
      .map((i) =>
        pend.recog[i]
          ? `recognized <b>${esc(players[i])}</b> on the ${i ? "right" : "left"}`
          : null,
      )
      .filter(Boolean);
    const unk = [0, 1]
      .filter((i) => !pend.recog[i] && !pend.userSet[i])
      .map((i) => (i ? "right" : "left"));
    setStatus(
      `<b>Done.</b> Found ${nh} hits and ${m.events.filter((e) => e.kind === "reset").length} stock losses in ${Math.round((performance.now() - t0) / 1000)}s. ` +
        (who.length ? `From the portraits I ${who.join(" and ")}. ` : "") +
        (unk.length
          ? `I don't know the character on the ${unk.join(" or ")} yet: type their name in the box above once and the page will recognize that portrait next time. `
          : "") +
        `<button id="rescan">Scan again</button> <button class="hudopen">Set HUD position</button>`,
      "ok",
    );
    for (const i of [0, 1]) {
      if (pend.recog[i]) continue;
      const el = $("pl" + i);
      el.classList.remove("flash");
      void el.offsetWidth;
      el.classList.add("flash");
    }
    $("rescan").onclick = () => startScan(file, url);
  } catch (err) {
    if (String(err.message) === "cancelled" && ctl.superseded) {
      BUNDLE.matches = BUNDLE.matches.filter((x) => x !== pend);
      setMatchOptions();
    } else if (String(err.message) === "cancelled") {
      pend.label = "Partial (cancelled): " + file.name;
      pend.key = "partial";
      BUNDLE.matches = BUNDLE.matches.filter((x) => x.key !== "partial" || x === pend);
      setMatchOptions();
      if (MATCH === pend) $("match").value = "partial";
      if (scanning === ctl)
        setStatus(
          `Scan cancelled. <button id="rescan">Scan this video again</button> or use <b>Open video</b> above to pick a different one.`,
        );
    } else
      setStatus(
        `The scan failed: ${esc(err.message || err)}. This browser may not be able to decode the file. <button id="rescan">Try again</button>`,
        "bad",
      );
    const b = $("rescan");
    if (b) b.onclick = () => startScan(file, url);
  } finally {
    if (scanning === ctl) scanning = null;
  }
}

// ---------- loading a video ----------
let curFile = null,
  curUrl = null,
  curLayout = null; // where the percent counters are in the current video (see hud.js)
function load(f) {
  if (!f) return;
  if (scanning) {
    scanning.cancel = true;
    scanning.superseded = true;
    scanning = null;
  }
  if (hud) closeHudSetup();
  curLayout = null;
  curFile = f;
  if (curUrl) URL.revokeObjectURL(curUrl);
  curUrl = URL.createObjectURL(f);
  v.src = curUrl;
  $("drop").hidden = true;
  v.load();
}
v.addEventListener("loadedmetadata", () => {
  if (!curFile) return;
  const d = v.duration;
  let m = null;
  if (m) {
    pick(m.key);
    setStatus(
      `This is one of the matches already analyzed (${esc(m.file)}), so no scan was needed. <button id="rescan">Scan it again anyway</button>`,
      "ok",
    );
    $("rescan").onclick = () => startScan(curFile, curUrl);
    return;
  }
  const ck = sig(curFile, d),
    cached = lsGet(ck);
  if (cached) {
    try {
      const c = JSON.parse(cached);
      const key =
        "s-" + Math.abs([...ck].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7)).toString(36);
      const mm = {
        key,
        label: "Scanned: " + curFile.name,
        file: curFile.name,
        frames: c.frames,
        fps: c.fps,
        players: c.players,
        faces: c.faces || null,
        layout: c.layout || null,
        cacheKey: ck,
        events: c.events.map((e, i) => ({ id: i, ...e })),
      };
      curLayout = c.layout || defaultLayout(v.videoWidth, v.videoHeight);
      const ex = BUNDLE.matches.findIndex((x) => x.key === key);
      if (ex >= 0) BUNDLE.matches[ex] = mm;
      else BUNDLE.matches.push(mm);
      setMatchOptions();
      pick(key);
      setStatus(
        `Loaded the saved scan of this video from this browser. <button id="rescan">Scan again</button> <button class="hudopen">Set HUD position</button>`,
        "ok",
      );
      $("rescan").onclick = () => startScan(curFile, curUrl);
      return;
    } catch (e) {}
  }
  drawTrack();
  findLayoutThenScan(curFile, curUrl);
});

// ---------- finding the HUD ----------
// Tries the last layout used on a video of this size, then the standard layout scaled to
// this video. If neither reads the counters, opens HUD setup so the user can point to them.
async function findLayoutThenScan(file, url) {
  const w = v.videoWidth,
    h = v.videoHeight;
  const candidates = [];
  try {
    const last = JSON.parse(lsGet("vod-hud-last") || "null");
    if (last && last.width === w && last.height === h) candidates.push(last.layout);
  } catch (e) {}
  candidates.push(defaultLayout(w, h));
  setStatus(`<b>Looking for the percent counters…</b>`);
  for (const layout of candidates) {
    let check;
    try {
      check = await checkLayout(url, layout, MODELS);
    } catch (e) {
      setStatus(`The video could not be read: ${esc(e.message)}`, "bad");
      return;
    }
    if (file !== curFile) return; // another video was opened meanwhile
    if (check.ok) return startScan(file, url, layout);
  }
  curLayout = defaultLayout(w, h);
  openHudSetup(
    "I couldn't find the percent counters in this video, so the HUD may be in a different spot or size.",
  );
}

// ---------- HUD setup: the user draws a box around each percent ----------
const hudCanvas = $("hudcanvas");
let hud = null; // { frame, anchors, values, notes, drag, fit }

function openHudSetup(reason = "") {
  if (!v.src || !v.videoWidth) {
    $("drop").hidden = false;
    return;
  }
  if (scanning) {
    scanning.cancel = true;
    scanning = null;
  }
  v.pause();
  const start = curLayout || defaultLayout(v.videoWidth, v.videoHeight);
  hud = { anchors: start.slice(), values: [null, null], notes: ["", ""], drag: null, reason };
  hudCanvas.hidden = false;
  grabHudFrame();
}

function closeHudSetup() {
  hud = null;
  hudCanvas.hidden = true;
}

function grabHudFrame() {
  hud.frame = grabFrame(v);
  const reader = new FrameReader(hud.anchors, MODELS);
  hud.values = reader.readPercents(hud.frame);
  drawHud();
  hudPanel();
}

function hudPanel() {
  const line = (side) => {
    const v = hud.values[side];
    if (hud.notes[side]) return `<span class="bad-t">${hud.notes[side]}</span>`;
    return v != null
      ? `reads <b>${v.toFixed(1)}%</b>`
      : `<span class="bad-t">can't read a number here</span>`;
  };
  const ready = hud.values[0] != null && hud.values[1] != null;
  setStatus(
    `<div class="hudhelp"><b>Set HUD position.</b> ${hud.reason ? esc(hud.reason) + " " : ""}` +
      `Pick a frame where both percents are visible and not flashing, then drag a box around each player's percent number, including the % sign. The box can be rough; it snaps to the digits.</div>` +
      `<div class="hudsides"><span>Left: ${line(0)}</span><span>Right: ${line(1)}</span></div>` +
      `<div class="hudbtns"><button id="hudback">&#8592; 1s</button><button id="hudfwd">1s &#8594;</button>` +
      `<button id="hudreset">Use standard position</button>` +
      `<button id="hudgo" class="primary" ${ready ? "" : "disabled"}>Scan with these positions</button>` +
      `<button id="hudcancel">Cancel</button></div>`,
  );
  $("hudback").onclick = () => seekHud(-1);
  $("hudfwd").onclick = () => seekHud(1);
  $("hudreset").onclick = () => {
    hud.anchors = defaultLayout(v.videoWidth, v.videoHeight);
    hud.notes = ["", ""];
    grabHudFrame();
  };
  $("hudcancel").onclick = () => {
    closeHudSetup();
    setStatus('HUD setup closed. <button class="hudopen">Set HUD position</button>');
  };
  $("hudgo").onclick = () => {
    const layout = hud.anchors.map((a) => ({ ...a }));
    lsSet("vod-hud-last", JSON.stringify({ width: v.videoWidth, height: v.videoHeight, layout }));
    closeHudSetup();
    startScan(curFile, curUrl, layout);
  };
}

function seekHud(seconds) {
  v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + seconds));
  v.addEventListener("seeked", () => hud && grabHudFrame(), { once: true });
}

// Fits the frame inside the canvas (like object-fit: contain) and draws the current boxes.
function drawHud() {
  const dpr = window.devicePixelRatio || 1;
  const cw = hudCanvas.clientWidth,
    ch = hudCanvas.clientHeight;
  hudCanvas.width = Math.round(cw * dpr);
  hudCanvas.height = Math.round(ch * dpr);
  const ctx = hudCanvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, cw, ch);
  const f = hud.frame,
    sc = Math.min(cw / f.width, ch / f.height);
  const fit = { sc, ox: (cw - f.width * sc) / 2, oy: (ch - f.height * sc) / 2 };
  hud.fit = fit;
  ctx.drawImage(f, fit.ox, fit.oy, f.width * sc, f.height * sc);
  const box = (r, color, dash) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash(dash ? [5, 4] : []);
    ctx.strokeRect(fit.ox + r.x * sc, fit.oy + r.y * sc, r.w * sc, r.h * sc);
    ctx.restore();
  };
  hud.anchors.forEach((a, side) => {
    if (!a) return;
    const good = hud.values[side] != null;
    box(readingRect(side, a), good ? "#3ddc84" : "#ff5c5c");
    box(portraitRect(a), good ? "#3ddc84" : "#ff5c5c", true);
    const r = readingRect(side, a);
    ctx.font = "600 13px system-ui, sans-serif";
    ctx.fillStyle = good ? "#3ddc84" : "#ff5c5c";
    ctx.fillText(
      (side ? "Right" : "Left") + (good ? ": " + hud.values[side].toFixed(1) + "%" : ": not read"),
      fit.ox + r.x * sc,
      fit.oy + r.y * sc - 6,
    );
  });
  if (hud.drag) box(hud.drag, "#ffd23f", false);
}

// pointer position -> video pixel coordinates
function hudPoint(e) {
  const b = hudCanvas.getBoundingClientRect(),
    fit = hud.fit;
  return {
    x: Math.max(0, Math.min(hud.frame.width, (e.clientX - b.left - fit.ox) / fit.sc)),
    y: Math.max(0, Math.min(hud.frame.height, (e.clientY - b.top - fit.oy) / fit.sc)),
  };
}
hudCanvas.addEventListener("pointerdown", (e) => {
  if (!hud) return;
  hudCanvas.setPointerCapture(e.pointerId);
  const p = hudPoint(e);
  hud.dragStart = p;
  hud.drag = { x: p.x, y: p.y, w: 0, h: 0 };
});
hudCanvas.addEventListener("pointermove", (e) => {
  if (!hud || !hud.dragStart) return;
  const p = hudPoint(e),
    s = hud.dragStart;
  hud.drag = {
    x: Math.min(s.x, p.x),
    y: Math.min(s.y, p.y),
    w: Math.abs(p.x - s.x),
    h: Math.abs(p.y - s.y),
  };
  drawHud();
});
hudCanvas.addEventListener("pointerup", (e) => {
  if (!hud || !hud.dragStart) return;
  const box = hud.drag;
  hud.dragStart = null;
  hud.drag = null;
  if (!box || box.w < 6 || box.h < 6) return drawHud();
  const side = box.x + box.w / 2 < hud.frame.width / 2 ? 0 : 1;
  const snap = snapToCounter(hud.frame, box, side, MODELS);
  if (snap && snap.value != null) {
    hud.anchors[side] = snap.anchor;
    hud.anchors = refineScale(hud.anchors);
    hud.values = new FrameReader(hud.anchors, MODELS).readPercents(hud.frame);
    hud.notes[side] = "";
  } else {
    hud.notes[side] = snap
      ? "found the counter but couldn't read it; try a frame where it isn't flashing"
      : "no percent found in that box; draw it around just the number and % sign";
  }
  drawHud();
  hudPanel();
});
window.addEventListener("resize", () => hud && drawHud());
document.addEventListener("click", (e) => {
  if (e.target.closest && e.target.closest(".hudopen")) openHudSetup();
});
$("file").addEventListener("change", (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  load(f);
});
$("file2").addEventListener("change", (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  load(f);
});
const st = $("stage");
["dragover", "dragenter"].forEach((n) =>
  st.addEventListener(n, (e) => {
    e.preventDefault();
  }),
);
st.addEventListener("drop", (e) => {
  e.preventDefault();
  load(e.dataTransfer.files[0]);
});
$("track").addEventListener("click", (e) => {
  const r = $("track").getBoundingClientRect();
  if (v.duration) v.currentTime = ((e.clientX - r.left) / r.width) * v.duration;
});
function step(n) {
  v.pause();
  v.currentTime = Math.max(0, (v.currentTime || 0) + n / FPS);
}
$("back1").onclick = () => step(-1);
$("fwd1").onclick = () => step(1);
document.querySelectorAll("[data-rate]").forEach(
  (b) =>
    (b.onclick = () => {
      v.playbackRate = +b.dataset.rate;
      document.querySelectorAll("[data-rate]").forEach((x) => x.classList.toggle("on", x === b));
    }),
);
function hop(dir) {
  const t = v.currentTime || 0;
  const evs = DATA.events;
  if (dir > 0) {
    const e = evs.find((e) => seekT(e) > t + 0.3);
    if (e) go(e);
  } else {
    const c = evs.filter((e) => seekT(e) < t - 1.2);
    if (c.length) go(c[c.length - 1]);
  }
}
$("next").onclick = () => hop(1);
$("prev").onclick = () => hop(-1);
["lead", "off"].forEach((i) =>
  $(i).addEventListener("change", () => {
    drawTrack();
    document.querySelectorAll(".row").forEach((r) => {
      const e = DATA.events[+r.dataset.id];
      if (e) r.querySelector(".time").textContent = fmt(evT(e));
    });
  }),
);
document.addEventListener("keydown", (e) => {
  if (
    e.target.tagName === "INPUT" ||
    e.target.tagName === "TEXTAREA" ||
    e.target.tagName === "SELECT"
  )
    return;
  if (e.key === " ") {
    e.preventDefault();
    v.paused ? v.play() : v.pause();
  } else if (e.key === ",") {
    step(-1);
  } else if (e.key === ".") {
    step(1);
  } else if (e.key === "[") {
    hop(-1);
  } else if (e.key === "]") {
    hop(1);
  }
});
$("copy").onclick = async () => {
  const out = DATA.events
    .filter((e) => e.kind === "hit" && labels[e.n])
    .map((e) => ({
      match: MATCH.file,
      time: +hitT(e).toFixed(2),
      attacker: e.atk,
      damage_step: +(e.b - e.a).toFixed(1),
      move: labels[e.n],
    }));
  const s = JSON.stringify(out, null, 1);
  const ta = $("out");
  ta.hidden = false;
  ta.value = s;
  ta.select();
  try {
    await navigator.clipboard.writeText(s);
    $("copy").textContent = "Copied";
  } catch (err) {
    $("copy").textContent = "Select and copy below";
  }
  setTimeout(() => ($("copy").textContent = "Copy my labels"), 2000);
};
// saved scans from earlier visits (in this browser)
try {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith("vod-scan-v1|")) continue;
    const c = JSON.parse(localStorage.getItem(k));
    const name = k.split("|")[1];
    const key =
      "s-" + Math.abs([...k].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7)).toString(36);
    BUNDLE.matches.push({
      key,
      label: "Saved: " + name,
      file: name,
      frames: c.frames,
      fps: c.fps,
      players: c.players,
      faces: c.faces || null,
      cacheKey: k,
      events: c.events.map((e, i) => ({ id: i, ...e })),
    });
  }
} catch (e) {}
setMatchOptions();
if (BUNDLE.matches.length) pick(BUNDLE.matches[0].key);
else {
  render();
  renderStats();
}

// Everything the app keeps in the browser's local storage. Nothing leaves the browser.
//
//   vod-scan-v1|<file name>|<file size>|<duration>   a finished scan of one video
//   vod-labels-n-<match id>                          move tags typed for that video's hits
//   vod-faces                                        portraits the user has named
//   vod-hud-last                                     the last HUD position the user set
//
// Local storage can be unavailable (private windows, blocked site data), so every access
// is wrapped: reads then return nothing and writes are skipped.

const storage = {
  get(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  },
  getJSON(key, fallback = null) {
    try {
      const text = localStorage.getItem(key);
      return text == null ? fallback : JSON.parse(text);
    } catch (e) {
      return fallback;
    }
  },
  setJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {}
  },
  keys() {
    try {
      return Object.keys(localStorage);
    } catch (e) {
      return [];
    }
  },
};

// ---------- scans ----------

const SCAN_PREFIX = "vod-scan-v1|";

// Identifies a video by name, size and length, so reopening the same file finds its scan.
function scanStorageKey(file, duration) {
  return SCAN_PREFIX + file.name + "|" + file.size + "|" + duration.toFixed(2);
}

// A short stable id for a match, derived from its storage key (used in tag keys and menus).
function matchIdFor(storageKey) {
  let hash = 7;
  for (const ch of storageKey) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return "s-" + Math.abs(hash).toString(36);
}

function saveScan(match) {
  storage.setJSON(match.storageKey, {
    players: match.players,
    faces: match.portraits || null,
    layout: match.layout || null,
    fps: match.fps,
    frames: match.frameCount,
    events: match.events.map(({ kind, frame, victim, from, to, final }) => ({
      kind,
      frame,
      victim,
      from,
      to,
      final: !!final,
    })),
  });
}

// Rebuilds a match from storage. Scans saved by older versions used short field names
// (n, p, a, b and kind "reset"); those are converted.
function loadScan(storageKey, label) {
  const saved = storage.getJSON(storageKey);
  if (!saved || !Array.isArray(saved.events)) return null;
  const events = saved.events.map((e, id) =>
    "n" in e
      ? {
          id,
          kind: e.kind === "reset" ? "stock" : "hit",
          frame: e.n,
          victim: e.p,
          from: e.a,
          to: e.b,
          final: !!e.final,
        }
      : { id, ...e },
  );
  return {
    id: matchIdFor(storageKey),
    label,
    fileName: storageKey.split("|")[1],
    storageKey,
    fps: saved.fps || 60,
    frameCount: saved.frames,
    players: saved.players,
    portraits: saved.faces || null,
    layout: saved.layout || null,
    events,
  };
}

function savedScanKeys() {
  return storage.keys().filter((k) => k.startsWith(SCAN_PREFIX));
}

// ---------- move tags ----------
// Stored per match as { <hit frame>: "move name" }.

function loadTags(match) {
  return storage.getJSON("vod-labels-n-" + match.id, {});
}

function saveTags(match, tags) {
  storage.setJSON("vod-labels-n-" + match.id, tags);
}

// ---------- known portraits ----------

// The built-in portraits plus the ones the user has named. Each is { name, f: fingerprint }.
function knownPortraits() {
  return window.FACE_SEEDS.concat(storage.getJSON("vod-faces", []));
}

// Remembers that this portrait belongs to `name`. The user's latest answer wins: any name
// saved earlier for the same portrait is replaced (for example after swapping sides back),
// and a saved copy sits closer to the portrait than the built-in one, so it takes priority.
const SAME_PORTRAIT = 0.3;
function rememberPortrait(name, fingerprint) {
  if (!fingerprint || !name || PLACEHOLDER_NAMES.includes(name)) return;
  const saved = storage
    .getJSON("vod-faces", [])
    .filter((k) => fingerprintDistance(k.f, fingerprint) >= SAME_PORTRAIT);
  const builtIn = window.FACE_SEEDS.some(
    (k) => k.name === name && fingerprintDistance(k.f, fingerprint) < SAME_PORTRAIT,
  );
  if (!builtIn) saved.push({ name, f: Array.from(fingerprint, (x) => +x.toFixed(3)) });
  storage.setJSON("vod-faces", saved.slice(-80));
}

// ---------- HUD position ----------

function lastHudLayout(videoWidth, videoHeight) {
  const last = storage.getJSON("vod-hud-last");
  return last && last.width === videoWidth && last.height === videoHeight ? last.layout : null;
}

function rememberHudLayout(videoWidth, videoHeight, layout) {
  storage.setJSON("vod-hud-last", { width: videoWidth, height: videoHeight, layout });
}

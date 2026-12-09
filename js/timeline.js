// Turns per-frame percent readings into a list of events (a port of tools/python/timeline3.py).
//
// Input: one array per side, with the percent read on each video frame, or null where the
// counter couldn't be read. Output: events, sorted by frame, each one of
//   { kind: "hit",   frame, victim, from, to }   the victim's percent rose from `from` to `to`
//   { kind: "stock", frame, victim, from, to: 0 } the victim lost a stock at `from` percent
// `victim` is the side whose counter changed (0 = left, 1 = right); the attacker is the other
// side. The last stock of the game also has `final: true`.

const MIN_RUN = 2; // a value must be read on at least this many frames in a row to count
const MAX_STEP = 60; // largest believable damage from one visible change
const MAX_REPAIRED_STEP = 45; // tighter limit when a misread digit had to be repaired
const GAME_END_GAP = 60; // frames one counter must stay unreadable while the other is still read

const round1 = (x) => Math.round(x * 10) / 10;

// Collapses the readings into runs of a single value and removes misreads.
// Returns [{ frame, value, length }]: the frame where each run starts, its value, and how many
// readings it covers.
function cleanReadings(readings) {
  // 1. runs of identical readings, ignoring unread frames
  const runs = [];
  readings.forEach((value, frame) => {
    if (value == null) return;
    const last = runs[runs.length - 1];
    if (last && last.value === value) last.length++;
    else runs.push({ frame, value, length: 1 });
  });

  // 2. keep runs long enough to trust, and check each against the value before it
  const clean = [];
  let previous = null;
  for (const run of runs.filter((r) => r.length >= MIN_RUN)) {
    const value = fixValue(run.value, previous);
    if (value == null) continue; // a misread that can't be explained: drop it
    const last = clean[clean.length - 1];
    if (last && last.value === value) last.length += run.length;
    else clean.push({ frame: run.frame, value, length: run.length });
    previous = value;
  }
  return clean;
}

// Decides what a reading really is, given the previous accepted value. Percent only goes up,
// except back to 0 when a stock is lost. A reading that breaks that rule is often a counter
// with a leading digit dropped (35.7 read for 135.7) or an extra one (169.6 for 69.6), so
// those repairs are tried. Returns the value to use, or null to drop the reading.
function fixValue(reading, previous) {
  if (previous === null) return reading;
  if (reading === 0 && previous > 0) return 0;
  if (reading >= previous - 0.05 && reading <= previous + MAX_STEP) return reading;

  const wholeDigits = String(Math.trunc(reading)).length;
  const candidates = [];
  for (let lead = 1; lead < 10; lead++)
    candidates.push(round1(lead * Math.pow(10, wholeDigits) + reading)); // dropped digit
  if (wholeDigits >= 2) candidates.push(round1(reading % Math.pow(10, wholeDigits - 1))); // extra digit
  const plausible = candidates.filter(
    (x) => x >= 0 && x >= previous - 0.05 && x <= previous + MAX_REPAIRED_STEP,
  );
  if (!plausible.length) return null;
  return plausible.reduce((best, x) => (x - previous < best - previous ? x : best)); // smallest rise
}

// Builds the event list for both sides. `detectGameEnd` adds the last stock, which never shows
// a reset to 0: the game ends first. It is off while a scan is still running, because a counter
// that simply hasn't been read yet would look like the game ended.
function buildEvents(leftReadings, rightReadings, detectGameEnd = true) {
  const readings = [leftReadings, rightReadings];
  const events = [];

  for (let side = 0; side < 2; side++) {
    const runs = cleanReadings(readings[side]);
    for (let i = 1; i < runs.length; i++) {
      const from = runs[i - 1].value,
        to = runs[i].value,
        frame = runs[i].frame;
      if (to > from) events.push({ kind: "hit", frame, victim: side, from, to });
      else if (to === 0 && from > 0)
        events.push({ kind: "stock", frame, victim: side, from, to: 0 });
    }
  }

  if (detectGameEnd) addGameEnd(readings, events);
  events.sort((x, y) => x.frame - y.frame || (x.kind === "stock") - (y.kind === "stock"));
  return events;
}

// The game is over when one counter stops being readable for good (the results screen
// replaces the HUD) while the other side was still being read for a while after.
// That side lost its last stock at its last readable frame.
function addGameEnd(readings, events) {
  const lastRead = readings.map((r) => {
    for (let i = r.length - 1; i >= 0; i--) if (r[i] != null) return i;
    return -1;
  });
  const totalFrames = readings[0].length;
  for (let side = 0; side < 2; side++) {
    const other = 1 - side;
    const end = lastRead[side];
    if (end < 0 || lastRead[other] < 0) continue;
    const lastValue = readings[side][end];
    const otherKeptGoing = lastRead[other] - end >= GAME_END_GAP;
    const videoKeptGoing = totalFrames - end >= GAME_END_GAP;
    if (!otherKeptGoing || !videoKeptGoing || !(lastValue > 0)) continue;

    // the percent this side had according to the events so far
    let known = null;
    for (const e of events) if (e.victim === side) known = e.kind === "hit" ? e.to : 0;

    // a final hit that was read too briefly to form a run
    if (known !== null && lastValue > known && lastValue - known <= MAX_REPAIRED_STEP)
      events.push({
        kind: "hit",
        frame: end,
        victim: side,
        from: known,
        to: lastValue,
        late: true,
      });
    events.push({
      kind: "stock",
      frame: end + 1,
      victim: side,
      from: Math.max(lastValue, known || 0),
      to: 0,
      final: true,
    });
  }
}

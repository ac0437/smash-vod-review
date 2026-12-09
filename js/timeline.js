// ---- timeline from per-frame percent readings (port of timeline3.py), plus end-of-game detection
const MINRUN = 2,
  MAXJ = 60;
function cleanSeries(series) {
  const raw = [];
  for (let n = 0; n < series.length; n++) {
    const r = series[n];
    if (r == null) continue;
    if (raw.length && raw[raw.length - 1][1] === r) raw[raw.length - 1][2]++;
    else raw.push([n, r, 1]);
  }
  const runs = raw.filter((x) => x[2] >= MINRUN),
    out = [];
  let last = null;
  const rnd = (x) => Math.round(x * 10) / 10;
  for (const [n, r, l] of runs) {
    let c;
    if (last === null) c = r;
    else if (r === 0 && last > 0) c = 0;
    else if (r >= last - 0.05 && r <= last + MAXJ) c = r;
    else {
      const L = String(Math.trunc(r)).length,
        cand = [];
      for (let d = 1; d < 10; d++) cand.push(rnd(d * Math.pow(10, L) + r));
      if (L >= 2) cand.push(rnd(r % Math.pow(10, L - 1)));
      const ok = cand.filter((x) => x >= 0 && x >= last - 0.05 && x <= last + 45);
      if (!ok.length) continue;
      c = ok.reduce((a, b) => (b - last < a - last ? b : a));
    }
    if (out.length && out[out.length - 1][1] === c) out[out.length - 1][2] += l;
    else out.push([n, c, l]);
    last = c;
  }
  return out;
}
function buildEvents(series0, series1, withEnd = true) {
  const ev = [],
    S = [series0, series1];
  for (let p = 0; p < 2; p++) {
    const runs = cleanSeries(S[p]);
    for (let i = 1; i < runs.length; i++) {
      const [n, v] = runs[i],
        pv = runs[i - 1][1];
      if (v > pv) ev.push({ n, p, kind: "hit", a: pv, b: v });
      else if (v === 0 && pv > 0) ev.push({ n, p, kind: "reset", a: pv, b: 0 });
    }
  }
  // end of game: one HUD stops showing a percent for good while the other keeps going
  const lastIdx = (s) => {
    for (let i = s.length - 1; i >= 0; i--) if (s[i] != null) return i;
    return -1;
  };
  const li = [lastIdx(series0), lastIdx(series1)];
  for (let p = 0; p < 2 && withEnd; p++) {
    const q = 1 - p;
    if (li[p] < 0 || li[q] < 0) continue;
    if (li[q] - li[p] >= 60 && series0.length - li[p] >= 60 && S[p][li[p]] > 0) {
      const v = S[p][li[p]];
      let acc = null;
      for (const e of ev)
        if (e.p === p && (e.kind === "hit" || e.kind === "reset")) acc = e.kind === "hit" ? e.b : 0;
      if (acc !== null && v > acc && v - acc <= 45)
        ev.push({ n: li[p], p, kind: "hit", a: acc, b: v, late: true });
      ev.push({ n: li[p] + 1, p, kind: "reset", a: Math.max(v, acc || 0), b: 0, final: true });
    }
  }
  ev.sort((x, y) => x.n - y.n || (x.kind === "reset") - (y.kind === "reset"));
  return ev;
}

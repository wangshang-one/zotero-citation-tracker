// ChromeWorker: synthetic citation rows, shaped like the user's real distribution.
/* global self */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Lognormal (mu, sigma measured by distribution.mjs), a fifth without any
// citation, scaled to the wanted total.
function paperCounts(papers, total, next) {
  const raw = Array.from({ length: papers }, () => {
    if (next() < 0.2) return 0;
    const normal =
      Math.sqrt(-2 * Math.log(next() || 1e-12)) *
      Math.cos(2 * Math.PI * next());
    return Math.exp(2.829 + 1.732 * normal);
  });
  const scale = total / raw.reduce((sum, value) => sum + value, 0);
  const counts = raw.map((value) => Math.round(value * scale));
  const largest = counts.indexOf(Math.max(...counts));
  counts[largest] += total - counts.reduce((sum, value) => sum + value, 0);
  return counts;
}

let rows;
self.onmessage = ({ data }) => {
  if (data.type === "generate") {
    const next = random(data.seed);
    const counts = paperCounts(data.papers, data.total, next);
    rows = [];
    for (let paper = 0; paper < counts.length; paper++) {
      const works = new Set();
      while (works.size < counts[paper])
        works.add(1_000_000_000 + Math.floor(next() * 6_000_000_000));
      for (const work of [...works].sort((a, b) => a - b))
        rows.push([
          paper + 1,
          work,
          1_790_000_000_000 + Math.floor(next() * 6_000_000_000),
          next() < 0.911 ? 1 : 0,
          1 + Math.floor(next() * 50_000),
          1 + Math.floor(next() * 3),
        ]);
    }
    self.postMessage({ type: "generated", counts });
  } else if (data.type === "shuffle") {
    const next = random(7);
    for (let i = rows.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [rows[i], rows[j]] = [rows[j], rows[i]];
    }
    self.postMessage({ type: "shuffled" });
  } else if (data.type === "batch") {
    const batch = rows.slice(data.offset, data.offset + data.size);
    self.postMessage({
      type: "batch",
      count: batch.length,
      payload: data.objects
        ? batch.map(([paper, work, seen, read, seq, dev]) => ({
            paper,
            work,
            seen,
            read,
            seq,
            dev,
          }))
        : JSON.stringify(batch),
    });
  }
};

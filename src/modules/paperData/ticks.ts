import {
  ALWAYS_FIELDS,
  readBy,
  type PaperPath,
  type PaperMember,
  type Asks,
  type Row,
} from "./contract";
import type { LibraryTree, ListedPaper, ShownPaper } from "./viewContract";

export type Tick = "true" | "false" | "mixed";
export interface PaperTicks {
  links: ReadonlySet<string>;
  own: ReadonlySet<PaperPath>;
  out: ReadonlySet<PaperPath>;
}
type Member = Pick<PaperMember, "paper" | "by" | "always">;
export function setTick(
  ticks: PaperTicks,
  target: { collection: string } | { papers: readonly PaperPath[] },
  on: boolean,
  index?: ReturnType<typeof directory>,
): PaperTicks {
  if ("collection" in target) {
    const links = new Set(ticks.links);
    if (on) links.add(target.collection);
    else links.delete(target.collection);
    return { ...ticks, links };
  }
  const own = new Set(ticks.own),
    out = new Set(ticks.out);
  // Clearing a paper only needs an exclusion if a current link would tick it.
  const linked = new Set<PaperPath>();
  if (!on && index)
    for (const id of ticks.links)
      for (const path of index.get(id)?.paths ?? []) linked.add(path);
  for (const path of target.papers) {
    if (on) {
      own.add(path);
      out.delete(path);
    } else {
      own.delete(path);
      if (!index || linked.has(path)) out.add(path);
    }
  }
  return { ...ticks, own, out };
}

/** Fold children into parents once. A path can occur on several branches. */
export function directory(tree: readonly LibraryTree[]) {
  const rows = new Map<
    string,
    {
      name: string;
      depth: number;
      parent: string;
      paths: Set<string>;
      library: LibraryTree;
      children: string[];
    }
  >();
  for (const library of tree) {
    const id = String(library.libraryID);
    const stack: string[] = [];
    function row(key: string, name: string, depth: number, paths: string[]) {
      const parent = stack[depth - 1] ?? "";
      rows.set(key, {
        name,
        depth,
        parent,
        paths: new Set(paths),
        library,
        children: [],
      });
      rows.get(parent)?.children.push(key);
      stack[depth] = key;
    }
    row(
      id,
      library.name,
      0,
      library.papers.map((p) => p.paper),
    );
    for (const c of library.collections)
      row(id + "/" + c.key, c.name, c.depth + 1, c.papers);
    row(id + "/unfiled", "", 1, library.unfiled);
  }
  for (const r of [...rows.values()].reverse())
    if (r.depth > 1) {
      const parent = rows.get(r.parent)!;
      for (const p of r.paths) parent.paths.add(p);
    }
  return rows;
}
export function ticksOf(
  tree: readonly LibraryTree[],
  ticks: PaperTicks,
  members: readonly Member[] = [],
  index = directory(tree),
  /** The papers that can have a tick; without it all can. */
  able?: ReadonlySet<PaperPath>,
) {
  const papers = new Set(ticks.own);
  const linked = new Set<string>();
  for (const [id, r] of index) {
    if (!ticks.links.has(id) && !linked.has(r.parent)) continue;
    linked.add(id);
    for (const p of r.paths) if (!ticks.out.has(p)) papers.add(p);
  }
  for (const m of members) if (m.by === "itself") papers.add(m.paper);
  if (able) for (const p of papers) if (!able.has(p)) papers.delete(p);
  const rows = new Map<string, { tick: Tick; ticked: number; all: number }>();
  for (const [id, r] of [...index].reverse()) {
    let all = 0,
      ticked = 0;
    for (const p of r.paths) {
      if (!able || able.has(p)) all++;
      if (papers.has(p)) ticked++;
    }
    const full = !r.depth
      ? !!(all || r.library.collections.length) &&
        r.children.every(
          (key) =>
            rows.get(key)!.tick === "true" ||
            (key.endsWith("/unfiled") && !rows.get(key)!.all),
        )
      : id.endsWith("/unfiled")
        ? all > 0 && all === ticked
        : linked.has(id);
    const partial =
      ticked || r.children.some((key) => rows.get(key)!.tick !== "false");
    rows.set(id, {
      tick: full ? "true" : partial ? "mixed" : "false",
      ticked,
      all,
    });
  }
  return { papers, rows };
}

export function groupTick(
  fields: readonly string[],
  extract: readonly string[],
): Tick {
  const n = fields.filter(
    (f) => ALWAYS_FIELDS.includes(f) || extract.includes(f),
  ).length;
  return !n ? "false" : n === fields.length ? "true" : "mixed";
}
type Coverage = {
  rows: readonly Pick<Row, "paper" | "known">[];
  papers: readonly Pick<ShownPaper, "paper" | "state">[];
};
export function moreData(
  before: readonly string[],
  extract: readonly string[],
  eligible: ReadonlySet<string>,
  coverage?: Coverage,
) {
  const fields = extract.filter(
    (f) => !before.includes(f) && !ALWAYS_FIELDS.includes(f),
  );
  const data = { more: fields.length, toRead: 0, covered: 0 };
  if (!fields.length || !coverage) return data;
  const missing = new Set<string>();
  for (const row of coverage.rows)
    if (fields.some((f) => !Object.hasOwn(row.known, f)))
      missing.add(row.paper);
  for (const { paper, state } of coverage.papers) {
    if (!eligible.has(paper)) continue;
    if (state === "nothing") data.covered++;
    if (state === "results") {
      if (missing.has(paper)) data.toRead++;
      else data.covered++;
    }
  }
  return data;
}
export function countTicks(
  papers: readonly ListedPaper[],
  ticked: ReadonlySet<string>,
  before: Required<Pick<Asks, "reads" | "extract">>,
  changes: Asks,
  members: readonly Member[],
  coverage?: Coverage,
  duplicates?: ReadonlySet<PaperPath>,
) {
  const known = new Map(members.map((m) => [m.paper, m]));
  const eligible = new Set<string>();
  const counts = {
    ticked: 0,
    known: 0,
    opened: 0,
  };
  for (const p of papers) {
    if (!ticked.has(p.paper)) continue;
    counts.ticked++;
    const member = known.get(p.paper);
    if (!member) continue;
    counts.known++;
    if (
      !duplicates?.has(p.paper) &&
      p.pdfs.length &&
      readBy(changes.reads ?? before.reads, p, member.always)
    ) {
      eligible.add(p.paper);
      if (!readBy(before.reads, p, member.always)) counts.opened++;
    }
  }
  return {
    ...counts,
    data: moreData(
      before.extract,
      changes.extract ?? before.extract,
      eligible,
      coverage,
    ),
  };
}

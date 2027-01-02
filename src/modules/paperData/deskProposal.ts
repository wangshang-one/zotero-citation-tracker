import { shownMember } from "./paperModel";
import { copy } from "./shapes";
import type {
  MemberBody,
  PaperMember,
  PaperLooks,
  PaperPath,
  PaperStore,
} from "./contract";
import type { ZoteroPaper } from "./serviceContract";
import type {
  AddSource,
  DeskParts,
  DatasetView,
  Proposal,
  ProposedPaper,
} from "./viewContract";

/** One question to Zotero or for a file; null: an error, or no answer within the limit. */
export type Ask = <T>(question: () => Promise<T>) => Promise<{
  answer: T;
} | null>;

export function askWithin(limit: number): Ask {
  return async (question) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), limit);
    });
    try {
      return await Promise.race([
        Promise.resolve()
          .then(question)
          .then((answer) => ({ answer })),
        over,
      ]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
}

/** The list that the user is shown before papers are added (decision 10). */
export async function proposalOf(
  { library, papersIn, fromInventory }: DeskParts,
  store: PaperStore,
  {
    object: dataset,
    membership: seen,
    collections: links,
    reads,
    extract,
  }: DatasetView,
  source: AddSource,
  ask: Ask,
  remembered: PaperLooks,
): Promise<Proposal | "changed" | null> {
  const raw = await store.membership(dataset);
  const paths =
    "papers" in source
      ? { answer: source.papers }
      : await ask(() => papersIn(source.collection));
  if (!paths) return null;

  const collections = source.collections ?? links?.slice() ?? [];
  const answer = remembered(
    [...paths.answer, ...raw.papers.map((one) => one.paper), ...raw.out.papers],
    collections,
  );
  const { places } = answer;
  const membership = await store.membership(dataset, answer, collections);
  if (membership.state !== seen) return "changed";
  const members = new Map(membership.papers.map((one) => [one.paper, one]));
  const out = new Set(membership.out.papers);
  const old = new Map<PaperPath, PaperPath[]>();
  for (const [path, place] of places) {
    if (place.kind !== "merged") continue;
    const group = old.get(place.into) ?? [];
    group.push(path);
    old.set(place.into, group);
  }
  const selectedPaths = paths.answer.flatMap((path) => {
    const place = places.get(path);
    return place?.kind === "gone"
      ? []
      : [place?.kind === "merged" ? place.into : path];
  });

  const selected = [...new Set(selectedPaths)];
  const inventory = fromInventory && source.inventory;
  const papers = inventory
    ? listedAnswers(inventory, selected)
    : await Promise.all(
        selected.map(async (paper) => {
          const known = (await ask(() => library.paper(paper)))?.answer ?? null;
          return { paper, known };
        }),
      );
  const all = [
    ...new Set(
      papers.flatMap(({ paper, known }) => [paper, ...(known?.sameDoi ?? [])]),
    ),
  ];
  const holdings = await store.holdings(all, remembered(all, []));
  return {
    dataset,
    membership: membership.state,
    collections,
    reads: copy(reads),
    extract: copy(extract),
    papers: papers.map(({ paper, known }) =>
      proposed(
        paper,
        known,
        members.get(paper),
        out.has(paper),
        old.get(paper) ?? [],
        holdings,
      ),
    ),
  };
}

type Metadata = Pick<ZoteroPaper, "snapshot" | "kind" | "sameDoi"> & {
  pdfs: readonly unknown[];
};
/** Same DOI is scoped to one library. Never issue a search per item. */
function listedAnswers(
  inventory: NonNullable<AddSource["inventory"]>,
  selected: string[],
) {
  const key = (p: (typeof inventory)[number]) =>
    p.paper.split("/items/")[0] + "/" + p.doi;
  const groups = Map.groupBy(
    inventory.filter((p) => p.doi),
    key,
  );
  const byPath = new Map(inventory.map((p) => [p.paper, p]));
  return selected.map((paper) => {
    const p = byPath.get(paper);
    if (!p) return { paper, known: null };
    const { title, year, doi, creator, kind, pdfs } = p;
    const known: Metadata = {
      snapshot: { title, year, doi, firstAuthor: creator || null },
      kind: kind || null,
      pdfs,
      sameDoi: (groups.get(key(p)) ?? [])
        .filter((other) => other !== p)
        .map((other) => other.paper),
    };
    return { paper, known };
  });
}
function proposed(
  paper: PaperPath,
  known: Metadata | null,
  entry: PaperMember | undefined,
  out: boolean,
  old: PaperPath[],
  holdings: Awaited<ReturnType<PaperStore["holdings"]>>,
): ProposedPaper {
  const now = entry ? "in" : out ? "out" : "new";
  const duplicateOf =
    known && twinsOf(known, holdings, holdings[paper] === "data").duplicateOf;
  return {
    paper,
    by: entry?.by ?? null,
    shown: entry?.shown ?? shownMember(paper, null, old),
    snapshot: known ? copy(known.snapshot) : null,
    kind: known?.kind ?? null,
    always: !!entry?.always,
    now,
    duplicateOf,
    ticked:
      entry?.by === "link" ||
      (!!known && (now === "in" || (now === "new" && !duplicateOf!.length))),
    pdfs: known?.pdfs.length ?? 0,
  };
}

/** Other items with the DOI that hold data (D16). */
export function twinsOf(
  { sameDoi }: Pick<ZoteroPaper, "sameDoi">,
  holdings: Awaited<ReturnType<PaperStore["holdings"]>>,
  hasData: boolean,
): { papers: PaperPath[]; duplicateOf: PaperPath[] } {
  const papers = sameDoi.filter((paper) => holdings[paper] === "data");
  return { papers, duplicateOf: hasData ? [] : papers };
}

/**
 * What the ticks of a proposal change in the memberships that it rests on; "refused": one is
 * ticked that cannot be.
 */
export function membersOf(
  { papers }: Proposal,
  current: PaperMember[],
): { of: PaperPath; body: MemberBody; shown: string }[] | "refused" {
  const members: { of: PaperPath; body: MemberBody; shown: string }[] = [];
  const previous = new Map(current.map((one) => [one.paper, one.always]));
  for (const { paper, snapshot, ticked, always, by, own, shown } of papers) {
    if (!ticked) {
      if (by === "link")
        members.push({ of: paper, shown, body: { state: "out" } });
      continue;
    }
    if (by === "link" && !own && !always) continue;
    if (!snapshot) return "refused";
    if (by === "itself" && !own && previous.get(paper) === always) continue;
    members.push({
      of: paper,
      shown,
      body: { state: "in", ...(always && { always: true }) },
    });
  }
  return members;
}

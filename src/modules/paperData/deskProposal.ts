import { DEFAULT_RULE, extractOf } from "./contract";
import { copy } from "./shapes";
import type {
  MemberBody,
  Membership,
  PaperPlaceLook,
  PaperPath,
  PaperStore,
} from "./contract";
import type { ZoteroPaper } from "./serviceContract";
import type {
  AddSource,
  DeskParts,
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
  { library, papersIn }: DeskParts,
  store: PaperStore,
  dataset: string,
  source: AddSource,
  ask: Ask,
  remembered: PaperPlaceLook,
): Promise<Proposal | null> {
  const [raw, datasets] = await Promise.all([
    store.membership(dataset),
    store.datasets(),
  ]);
  const selected = datasets.find((one) => one.object === dataset);
  if (!selected) return null;
  const paths =
    "papers" in source
      ? { answer: source.papers }
      : await ask(() => papersIn(source.collection));
  if (!paths) return null;

  const places = remembered([
    ...paths.answer,
    ...raw.papers.map((one) => one.paper),
    ...raw.out.papers,
  ]);
  const membership = await store.membership(dataset, places);
  const selectedPaths = paths.answer.flatMap((path) => {
    const place = places.get(path);
    return place?.kind === "gone"
      ? []
      : [place?.kind === "merged" ? place.into : path];
  });
  const papers = await Promise.all(
    [...new Set(selectedPaths)].map(async (paper) => {
      const known = (await ask(() => library.paper(paper)))?.answer ?? null;
      return { paper, known };
    }),
  );
  const all = [
    ...new Set(
      papers.flatMap(({ paper, known }) => [paper, ...(known?.sameDoi ?? [])]),
    ),
  ];
  const holdings = await store.holdings(all, remembered(all));
  return {
    dataset,
    membership: membership.state,
    reads: copy(selected.body.reads ?? DEFAULT_RULE),
    extract: extractOf(selected.body),
    papers: papers.map(({ paper, known }) =>
      proposed(paper, known, membership, holdings),
    ),
  };
}

function proposed(
  paper: PaperPath,
  known: ZoteroPaper | null,

  { papers, out }: Membership,
  holdings: Awaited<ReturnType<PaperStore["holdings"]>>,
): ProposedPaper {
  const entry = papers.find((one) => one.paper === paper);
  const now = entry ? "in" : out.papers.includes(paper) ? "out" : "new";
  const duplicateOf =
    known && twinsOf(known, holdings, holdings[paper] === "data").duplicateOf;
  return {
    paper,
    snapshot: known ? copy(known.snapshot) : null,
    kind: known?.kind ?? null,
    always: !!entry?.always,
    now,
    duplicateOf,
    ticked:
      !!known && (now === "in" || (now === "new" && !duplicateOf!.length)),
    pdfs: known?.pdfs.length ?? 0,
  };
}

/** Other items with the DOI that hold data (D16). */
export function twinsOf(
  { sameDoi }: ZoteroPaper,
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
  membership: Membership,
): { of: PaperPath; body: MemberBody }[] | "refused" {
  const members: { of: PaperPath; body: MemberBody }[] = [];
  for (const { paper, snapshot, ticked, always } of papers) {
    if (!ticked) continue;
    if (!snapshot) return "refused";
    const entry = membership.papers.find((one) => one.paper === paper);
    if (entry?.always === always) continue;
    members.push({
      of: paper,
      body: { state: "in", ...(always && { always: true }) },
    });
  }
  return members;
}

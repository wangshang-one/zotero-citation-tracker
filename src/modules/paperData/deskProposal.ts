import type {
  MemberBody,
  Membership,
  PaperPath,
  PaperStore,
  PdfFile,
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

/** Files are read from the disk whole, so not all of a collection at once. */
const FILES_AT_ONCE = 8;
function inPool(size: number): <T>(question: () => Promise<T>) => Promise<T> {
  const waiting: (() => void)[] = [];
  let free = size;
  return async (question) => {
    if (free) free--;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await question();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}

/** The list that the user is shown before papers are added (decision 10). */
export async function proposalOf(
  { library, text, papersIn }: DeskParts,
  store: PaperStore,
  dataset: string,
  source: AddSource,
  ask: Ask,
): Promise<Proposal | null> {
  const [membership, datasets] = await Promise.all([
    store.membership(dataset),
    store.datasets(),
  ]);
  if (!datasets.some(({ object }) => object === dataset)) return null;
  const paths =
    "papers" in source
      ? { answer: source.papers }
      : await ask(() => papersIn(source.collection));
  if (!paths) return null;
  const pool = inPool(FILES_AT_ONCE);
  const papers = await Promise.all(
    [...new Set(paths.answer)].map(async (paper) => {
      const known = (await ask(() => library.paper(paper)))?.answer ?? null;
      const md5s = await Promise.all(
        (known?.pdfs ?? []).map(({ key }) =>
          pool(() => ask(() => text.md5(paper, key))),
        ),
      );
      return { paper, known, md5s: md5s.map((one) => one?.answer ?? null) };
    }),
  );
  const holdings = await store.holdings([
    ...new Set(
      papers.flatMap(({ paper, known }) => [paper, ...(known?.sameDoi ?? [])]),
    ),
  ]);
  return {
    dataset,
    membership: membership.state,
    papers: papers.map(({ paper, known, md5s }) =>
      proposed(paper, known, md5s, membership, holdings),
    ),
  };
}

function proposed(
  paper: PaperPath,
  known: ZoteroPaper | null,
  md5s: (string | null)[],
  { papers, out }: Membership,
  holdings: Awaited<ReturnType<PaperStore["holdings"]>>,
): ProposedPaper {
  const entry = papers.find((one) => one.paper === paper);
  const now = entry ? "in" : out.papers.includes(paper) ? "out" : "new";
  const duplicateOf =
    known && twinsOf(known, holdings, holdings[paper] === "data").duplicateOf;
  return {
    paper,
    snapshot: known?.snapshot ?? null,
    now,
    duplicateOf,
    ticked:
      !!known && (now === "in" || (now === "new" && !duplicateOf!.length)),
    pdfs: (known?.pdfs ?? []).map(({ key, name }, index, all) => {
      const md5 = md5s[index];
      const named = entry?.pdfs.filter((pdf) => pdf.key === key) ?? [];
      const same = named.some((pdf) => pdf.md5 === md5);
      return {
        key,
        name,
        md5,
        otherFile: md5 !== null && named.length > 0 && !same,
        ticked:
          now === "in"
            ? same
            : now === "new" && all.length === 1 && md5 !== null,
      };
    }),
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
  for (const { paper, snapshot, ticked, pdfs } of papers) {
    if (!ticked) continue;
    const files: PdfFile[] = [];
    for (const { key, md5, ticked: granted } of pdfs) {
      if (!granted) continue;
      if (md5 === null) return "refused";
      files.push({ key, md5 });
    }
    if (!snapshot) return "refused";
    const entry = membership.papers.find((one) => one.paper === paper);
    // The ticks are the grant: what else the entry names goes, a file that was exchanged too.
    if (entry && isWithin(files, entry.pdfs) && isWithin(entry.pdfs, files))
      continue;
    members.push({ of: paper, body: { state: "in", pdfs: files } });
  }
  return members;
}

const isWithin = (some: PdfFile[], all: PdfFile[]) =>
  some.every(({ key, md5 }) =>
    all.some((other) => other.key === key && other.md5 === md5),
  );

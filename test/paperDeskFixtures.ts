import { assert } from "chai";
import { createDataDesk } from "../src/modules/paperData/dataDesk";
import { createPaperPart } from "../src/modules/paperData/paperPart";
import { createPaperKeys } from "../src/modules/paperData/paperKeys";
import type {
  PaperEnvironment,
  PaperPath,
  PaperStore,
} from "../src/modules/paperData/contract";
import type {
  CreateDataDesk,
  DeskParts,
} from "../src/modules/paperData/viewContract";
import type {
  PaperPart,
  ZoteroPaper,
} from "../src/modules/paperData/serviceContract";
import {
  A,
  B,
  PDF,
  SNAPSHOT,
  acts,
  cleanup,
  close,
  environment,
  prepared,
  handwrittenReading,
  readingPoint,
  resultEntry,
  append,
  point,
  now,
  savePoint,
  submission,
  submit,
  addressLook,
} from "./paperDataFixtures";
import {
  noPictures,
  fixturePlaces,
  keyStorage,
  within,
} from "./paperServiceFixtures";

export const C = "users/7/items/EEEE5555";
export const D = "users/7/items/FFFF6666";
export const power = "output-power";
export const hidden = "gain-medium";
export const sourcePlace = {
  pdf: PDF,
  page: 0,
  label: "1",
  source: "text",
} as const;

export function libraryPaper(title: string, keys = [PDF.key]): ZoteroPaper {
  return {
    kind: "journalArticle",
    snapshot: { ...SNAPSHOT, title },
    authors: ["Author of " + title],
    pdfs: keys.map((key) => ({
      key,
      name: title + " PDF " + key,
      added: "2027-01-01",
    })),
    sameDoi: [],
  };
}

export function runningStore(part: PaperPart): PaperStore {
  const state = part.state();
  if (state.state !== "running") throw new Error("Expected a running part");
  return state.store;
}

const parts = new Set<PaperPart>();

export async function cleanupDesk() {
  const errors: unknown[] = [];
  for (const part of parts) {
    try {
      assert.equal(await part.close(), "closed");
    } catch (error) {
      errors.push(error);
    }
  }
  parts.clear();
  try {
    await cleanup();
  } catch (error) {
    errors.push(error);
  }
  if (errors.length) throw new AggregateError(errors, "Desk fixture cleanup");
}

export async function deskFixture(
  options: {
    conflict?: boolean;
    equalConflict?: boolean;
    locked?: boolean;
    limit?: number;
  } = {},
) {
  const env = await environment();
  const { store: seed, dataset } = await prepared(env);
  let seededObject: string | undefined;
  if (options.equalConflict) {
    seededObject = await seedEqualConflict(env, seed);
  } else if (options.conflict || options.locked) {
    const [row] = (
      await savePoint(
        seed,
        options.conflict
          ? handwrittenReading(point("38", "By hand"))
          : undefined,
      )
    ).rows;
    seededObject = row.object;
    const base = { paper: A, snapshot: SNAPSHOT, readings: [] };
    const last = (await acts(env)).at(-1)!.number;
    await close(seed);
    const removed = resultEntry(
      { ...base, point: row.point, removed: true },
      row.object,
      [row.entry],
    );
    const corrected = resultEntry(
      {
        ...base,
        point: options.conflict
          ? handwrittenReading(point("53", "Other head"))
          : point("53", "Other head", power, null),
        checked: true,
        doubts: [],
      },
      row.object,
      [row.entry],
    );
    if (options.locked) {
      await append(env, {
        number: last + 1,
        entries: [{ ...corrected, format: corrected.format + 1 }],
      });
    } else {
      await append(env, { number: last + 1, entries: [removed] });
      await append(env, { number: last + 2, entries: [corrected] });
    }
  } else {
    await close(seed);
  }

  // Controlled dependency answers make interleavings and file replacement reproducible.
  const papers = new Map<PaperPath, ZoteroPaper>([
    [A, libraryPaper("Live title A")],
    [B, libraryPaper("Live title B")],
  ]);
  const hashes = new Map<string, string>([[PDF.key, PDF.md5]]);
  const opened: { paper: PaperPath; key: string; page: number | null }[] = [];
  const settings = { enabled: true };
  const library: DeskParts["library"] = {
    paper: async (paper) => structuredClone(papers.get(paper) ?? null),
    look: (paths) =>
      addressLook(fixturePlaces(paths, (path) => papers.has(path))),
    still: (paper, keys) =>
      keys.every((key) =>
        papers.get(paper)?.pdfs.some((pdf) => pdf.key === key),
      ) && papers.has(paper),
  };
  const text = {
    md5: async (paper: PaperPath, key: string) =>
      library.still(paper, [key]) ? (hashes.get(key) ?? null) : null,
    read: async () => null,
  };
  const part = createPaperPart({
    environment: env,
    settings: {
      enabled: () => settings.enabled,
      service: () => false,
      port: () => 0,
    },
    keys: createPaperKeys(keyStorage()),
    library,
    text,
    pictures: noPictures,
    startService: async () => {
      throw new Error("Desk fixture must not start a listener");
    },
  });
  parts.add(part);
  await part.apply();
  const partsForDesk: DeskParts = {
    part,
    library,
    text,
    papersIn: async () => [...papers.keys()],
    openPdf: async (paper, key, page) => {
      opened.push({ paper, key, page });
    },
    limit: options.limit ?? 1000,
  };
  const make: CreateDataDesk = createDataDesk;
  const newDesk = () =>
    make({
      part,
      library: {
        paper: (paper) => partsForDesk.library.paper(paper),
        look: (...args) => partsForDesk.library.look(...args),
        still: (paper, keys, rule) =>
          partsForDesk.library.still(paper, keys, rule),
      },
      text: { md5: (paper, key) => partsForDesk.text.md5(paper, key) },
      papersIn: (collection) => partsForDesk.papersIn(collection),
      openPdf: (paper, key, page) => partsForDesk.openPdf(paper, key, page),
      limit: partsForDesk.limit,
    });
  const desk = newDesk();
  const settled = () => within(desk.settled(), "Desk settled");
  desk.openDataset(dataset);
  await settled();

  function currentCard() {
    const card = desk.shown().card;
    if (!card) throw new Error("Expected an open card");
    return card;
  }
  function displayed() {
    const open = desk.shown().open;
    if (!open) throw new Error("Expected an open dataset");
    return open;
  }
  async function openCard(object: string | null, paper = A) {
    desk.openCard({ paper, object });
    await settled();
    return currentCard();
  }

  return {
    desk,
    env,
    dataset,
    part,
    settings,
    papers,
    hashes,
    opened,
    partsForDesk,
    newDesk,
    seededObject,
    store: runningStore(part),
    settled,
    currentCard,
    displayed,
    openCard,
  };
}

export async function seedEqualConflict(
  env: PaperEnvironment,
  store: PaperStore,
) {
  const [row] = (await savePoint(store)).rows;
  const first = await submit(store, submission([point()], "First source"));
  const missing = now();
  missing.pages[0].pages[0]!.blocks = [];
  const second = await submit(
    store,
    submission([point()], "Second source"),
    missing,
  );
  assert.isTrue(first.waits && second.waits);
  const [one] = first.readings;
  const [two] = second.readings;
  assert.notEqual(one.entry, two.entry);
  const last = (await acts(env)).at(-1)!.number;
  await close(store);
  const base = {
    paper: A,
    snapshot: row.snapshot,
    point: readingPoint(point()),
  };
  const checked = resultEntry(
    { ...base, checked: true, doubts: [], readings: [one.entry] },
    row.object,
    [row.entry],
  );
  const doubtful = resultEntry(
    {
      ...base,
      checked: false,
      doubts: two.doubts,
      readings: [two.entry],
    },
    row.object,
    [row.entry],
  );
  await append(env, { number: last + 1, entries: [checked] });
  await append(env, { number: last + 2, entries: [doubtful] });
  return row.object;
}

export async function resultHistory(store: PaperStore, object: string) {
  return (await store.history(object)).flatMap((entry) =>
    "kind" in entry && entry.kind === "result" ? [entry] : [],
  );
}

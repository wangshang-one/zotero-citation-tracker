/**
 * The files of one computer with the plugin, and what the start of the plugin needs of
 * them. A store is made as the product makes one: an empty one is opened, and rows get
 * into it through its own functions.
 */
import type { RecordBatch } from "../../src/modules/trackerStore/contract";
import type { RuntimeEnvironment } from "../../src/modules/trackerStore/runtimeContract";
import {
  assertSame,
  environment,
  filesOf,
  openStore,
  writeFiles,
  type TestEnvironment,
} from "../trackerStoreFixtures";

/** Of the old files; nothing reads them. */
export const OLD_GENERATION = "33333333-3333-4333-8333-333333333333";
const OLD_FILES = new Map(
  [
    "current.json",
    `generations/${OLD_GENERATION}/manifest.json`,
    `generations/${OLD_GENERATION}/citation-state.json`,
  ].map((name) => [name, new TextEncoder().encode(`the old ${name}`)]),
);

export interface Installation extends TestEnvironment {
  /** Holds everything the plugin may touch. */
  root: string;
  /** The folder of the versions before 0.22.0, whose files stay as they are. */
  old: string;
  /** Says that this computer has a store. It stands in `old`. */
  receipt: string;
  /** How often a start reached for the old state, also where it went on without it. */
  oldReads: number;
}

/** A computer without a store, on which the old files lie; with `files` in the root in
 * their place. */
export async function installation(
  files?: Map<string, Uint8Array>,
): Promise<Installation> {
  const base = await environment();
  const root = PathUtils.parent(base.directory)!;
  const old = PathUtils.join(root, "old-state");
  if (files) await writeFiles(root, files);
  else await writeFiles(old, OLD_FILES);
  // The same object: its clock and its steps read their fields from it.
  return Object.assign(base, {
    root,
    old,
    receipt: PathUtils.join(old, "imported.json"),
    oldReads: 0,
  });
}

/**
 * What a start of the runtime needs of these files: every test that is not about the
 * import itself starts through this. The receipt is there, so today's start takes nothing
 * over. Step 3 of doc/design/ONE_STATE_DESIGN.md changes it here, and nowhere else:
 * `importer` and `loadLegacyState` give way to `firstStart`.
 */
export const startOn = (
  files: Installation,
): Pick<RuntimeEnvironment, "store" | "importer" | "loadLegacyState"> => {
  const nothingOld = (): never => {
    files.oldReads++;
    throw new Error("This start has nothing to take over.");
  };
  return {
    store: files,
    importer: {
      ...files,
      worker: { convert: nothingOld, compare: nothingOld },
    },
    loadLegacyState: async () => nothingOld(),
  };
};

/** The receipt of a store that began empty, in the form that 0.25.0 reads too. */
const writeReceipt = ({ receipt, now }: Installation) =>
  IOUtils.writeUTF8(
    receipt,
    JSON.stringify({
      format: "citation-tracker-import",
      version: 2,
      generationId: null,
      revision: 0,
      importedAt: new Date(now()).toISOString(),
      leftOut: [],
    }) + "\n",
  );

const ROWS_AT_A_TIME = 1000;

/** Gives this computer a store with these rows, and closes it again. */
export async function makeStore(
  files: Installation,
  rows: RecordBatch = {},
): Promise<void> {
  const store = await openStore(files);
  for (const [kind, all = []] of Object.entries(rows))
    for (let from = 0; from < all.length; from += ROWS_AT_A_TIME)
      await store.apply({ [kind]: all.slice(from, from + ROWS_AT_A_TIME) });
  await store.renewCopy();
  await store.close();
  await writeReceipt(files);
}

/** A computer with a store that has these rows. */
export async function installed(rows?: RecordBatch): Promise<Installation> {
  const files = await installation();
  await makeStore(files, rows);
  return files;
}

/** Exactly what a process that is killed now leaves, in a root of its own. */
export async function killedNow(files: Installation): Promise<Installation> {
  const copy = await installation(await filesOf(files.root));
  copy.time = files.time;
  return copy;
}

/** The old files are only read. */
export async function assertOldFiles(
  files: Installation,
  what = "afterwards",
): Promise<void> {
  const now = await filesOf(files.old);
  now.delete(PathUtils.filename(files.receipt));
  assertSame(
    [...now].sort().map(([name, bytes]) => [name, [...bytes]]),
    [...OLD_FILES].sort().map(([name, bytes]) => [name, [...bytes]]),
    `the old files ${what}`,
  );
}

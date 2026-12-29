/** The store that the published 0.26.0 wrote (test/fixtures/store-0.26.0/README.md). */
import type { RecordBatch } from "../../src/modules/trackerStore/contract";
import { filesOf } from "../trackerStoreFixtures";

export interface Published {
  /** The files of the store's folder, by their names. */
  files: Map<string, Uint8Array>;
  expected: {
    account: { id: string; documentId: string };
    /** Of the account, when the store was closed. */
    revision: number;
    /** The clock of the computer then. */
    time: number;
    /** What the server had taken by then, in its order. */
    sent: { device: string; batch: RecordBatch }[];
    /** The changes that wait. */
    waiting: { operationId: string; batch: RecordBatch }[];
    /** All that the store holds. */
    records: RecordBatch;
  };
}

/** Zotero runs in a copy of the repository, with its profile in `.scaffold/test/`. */
export async function published(): Promise<Published> {
  const { parent } = Services.dirsvc.get("ProfD", Ci.nsIFile) as nsIFile;
  const folder = PathUtils.join(
    parent!.parent!.parent!.path,
    ...["test", "fixtures", "store-0.26.0"],
  );
  return {
    files: await filesOf(PathUtils.join(folder, "zotero-craft")),
    expected: (await IOUtils.readJSON(
      PathUtils.join(folder, "expected.json"),
    )) as Published["expected"],
  };
}

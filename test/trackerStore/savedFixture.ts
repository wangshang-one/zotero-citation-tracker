/** What the cases of the works in the library hold from outside, and what they read. */
import { assert } from "chai";
import type {
  TrackerStore,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import type { TrackerRuntime } from "../../src/modules/trackerStore/runtimeContract";
import { rebuildTrackerLibraryIndex } from "../../src/modules/trackerStoreAccess";
import { realDelay } from "../testClock";
import { SAVED, recordsOf } from "../trackerStoreFixtures";
import { deferred } from "./fixtures";

/**
 * What comes of the transaction in which the matching reads the DOIs of the user's own
 * library: `answer` gets what Zotero gave, after its end, so that whoever saves an item
 * meanwhile does not wait. Every other transaction is Zotero's alone.
 */
function answerReadings(answer: (native: Promise<any>) => Promise<any>) {
  const { DB } = Zotero;
  const before = DB.executeTransaction;
  DB.executeTransaction = (async (
    work: () => Promise<unknown>,
    ...options: unknown[]
  ) => {
    let read = false;
    const result: Promise<unknown> = (before as any).call(
      DB,
      async () => {
        const query = DB.columnQueryAsync;
        DB.columnQueryAsync = ((sql: string, ...rest: unknown[]) => {
          read ||= /\bitemDataValues\b/.test(sql);
          return (query as any).call(DB, sql, ...rest);
        }) as typeof query;
        try {
          return await work();
        } finally {
          DB.columnQueryAsync = query;
        }
      },
      ...options,
    );
    await result.catch(() => undefined);
    return read ? answer(result) : result;
  }) as typeof before;
  return () => {
    DB.executeTransaction = before;
  };
}

/** Zotero answers again by itself. */
export function endReadings(): void {
  // The method stands in the prototype.
  delete (Zotero.DB as Partial<typeof Zotero.DB>).executeTransaction;
}

/**
 * Holds the next reading of the user's own library after Zotero has answered it, or lets it
 * fail. A substitute, because a real one is neither slow nor failing when a case needs it.
 */
export function holdReading() {
  const entered = deferred();
  const release = deferred();
  const end = answerReadings(async (native) => {
    end();
    entered.resolve();
    await release.promise;
    return native;
  });
  return { entered: entered.promise, ...release };
}

/** Every reading fails, or gives the DOIs of a substitute of the library; tells how many
 * there were. */
export function readingsGive(answer: Error | (() => string[])) {
  const seen = { count: 0 };
  answerReadings(async () => {
    seen.count++;
    if (answer instanceof Error) throw answer;
    return answer();
  });
  return seen;
}

/** Counts the readings and lets Zotero answer them. */
export function countReadings() {
  const seen = { count: 0 };
  answerReadings((native) => {
    seen.count++;
    return native;
  });
  return seen;
}

/** A group that Zotero cannot load for the whole session: the index of all libraries, which
 * the views use, stays unknown. */
export async function brokenGroup(): Promise<Zotero.Group> {
  const group = await newGroup();
  group.getDataLoaded = () => false;
  group.waitForDataLoad = () =>
    Promise.reject(new Error("The group cannot be loaded (made up)"));
  void rebuildTrackerLibraryIndex().catch(() => undefined);
  return group;
}

/**
 * The writing of automatic marks as a whole, shut or open: every call waits while it is
 * shut, whatever it holds. What the user and the synchronization write goes on.
 */
export function markGate(runtime: TrackerRuntime) {
  const write = runtime.markSaved.bind(runtime);
  let shut: ReturnType<typeof deferred> | undefined;
  let waiting = 0;
  const open = () => {
    shut?.resolve();
    shut = undefined;
  };
  runtime.markSaved = async (works) => {
    if (shut) {
      waiting++;
      await shut.promise;
      waiting--;
    }
    return write(works);
  };
  return {
    shut: () => void (shut ??= deferred()),
    open,
    /** A saved work without a mark is there, so that somebody has to come to the gate. */
    async reached() {
      for (let tries = 0; !waiting; tries++) {
        if (tries > 500) assert.fail("Nobody writes the mark of a saved work");
        await realDelay(20);
      }
    },
    end() {
      runtime.markSaved = write;
      open();
    },
  };
}

/** The works with the automatic mark. No other mark is there. */
export async function savedMarks(store: TrackerStore): Promise<WorkId[]> {
  const { works = [] } = await recordsOf(store);
  const rows = works.filter(({ mark }) => mark);
  for (const { mark } of rows) assert.deepEqual(mark, SAVED);
  return rows.map(({ id }) => id);
}

export async function newGroup(): Promise<Zotero.Group> {
  let groupID = 2100000000;
  while (Zotero.Groups.exists(groupID)) groupID--;
  const group = new Zotero.Group({
    ...{ groupID, name: "Saved works fixture", description: "", version: 1 },
  });
  group.editable = true;
  group.filesEditable = true;
  await group.saveTx();
  return group;
}

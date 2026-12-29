import { normalizeCitationDoi } from "./citationIdentifiers";
import {
  activeTrackerRuntime,
  subscribeTrackerStore,
} from "./trackerStoreAccess";

let stop: (() => void) | undefined;
let running: Promise<number | false> | undefined;
let requested = false;
let lifetime = 0;
export let savedWorksRequests = 0;

async function match(life: number): Promise<boolean> {
  const runtime = activeTrackerRuntime();
  if (!runtime || runtime.stopped) return false;
  const works = await runtime.unmarkedWorks();
  if (life !== lifetime || runtime !== activeTrackerRuntime()) return false;
  if (!works.length) return true;

  // Wait for any import to commit or roll back before trusting its DOIs.
  const values = await Zotero.DB.executeTransaction(async () => {
    if (life !== lifetime || runtime !== activeTrackerRuntime()) return [];
    return Zotero.DB.columnQueryAsync<string>(
      `SELECT value FROM items
       JOIN itemData USING (itemID)
       JOIN itemDataValues USING (valueID)
       WHERE libraryID = ? AND fieldID = ?
         AND itemID NOT IN (SELECT itemID FROM deletedItems)`,
      [Zotero.Libraries.userLibraryID, Zotero.ItemFields.getID("DOI")],
    );
  });
  if (life !== lifetime || runtime !== activeTrackerRuntime()) return false;
  const dois = new Set(values.map(normalizeCitationDoi));
  dois.delete("");
  const matches = works.filter(({ doi }) =>
    dois.has(normalizeCitationDoi(doi)),
  );
  if (matches.length) await runtime.markSaved(matches);
  return life === lifetime && runtime === activeTrackerRuntime();
}

/** All callers share the wait, including changes requested during a write. */
async function drain(life: number): Promise<number | false> {
  let success = true;
  try {
    while (requested && life === lifetime) {
      requested = false;
      try {
        if (!(await match(life))) success = false;
      } catch (error) {
        Zotero.logError(error as Error);
        success = false;
      }
    }
    // Capture the count before another request can start a new run.
    return success && life === lifetime && savedWorksRequests;
  } finally {
    if (life === lifetime) running = undefined;
  }
}

export function matchSavedWorksForNotice(): Promise<number | false> {
  savedWorksRequests++;
  requested = true;
  return (running ??= drain(lifetime));
}

export async function matchSavedWorks(): Promise<boolean> {
  return (await matchSavedWorksForNotice()) !== false;
}

export function initializeSavedWorks(): void {
  if (stop) return;
  const store = subscribeTrackerStore((paths) => {
    if (paths === "all") void matchSavedWorks();
  });
  const observer = Zotero.Notifier.registerObserver(
    {
      notify(event, type, ids) {
        if (type !== "item" || (event !== "add" && event !== "modify")) return;
        const own = Zotero.Libraries.userLibraryID;
        const changed = ids.some((id) => {
          const item = Zotero.Items.getLibraryAndKeyFromID(Number(id));
          return !item || item.libraryID === own;
        });
        if (changed) void matchSavedWorks();
      },
    },
    ["item"],
    "zotero-craft-saved-works",
  );
  stop = () => {
    store();
    Zotero.Notifier.unregisterObserver(observer);
  };
  void matchSavedWorks();
}

export function disposeSavedWorks(): void {
  stop?.();
  stop = undefined;
  lifetime++;
  requested = false;
  running = undefined;
}

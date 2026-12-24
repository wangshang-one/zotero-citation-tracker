import { recordRecentPaper } from "./recentPapers";
import { openCitationCenterReferences } from "./resultsDialog";
import type { CenterViewChoice } from "./citationCenterView";

/** The item context menu's four Open in … entries (doc/archive/MAP_MERGE_PLAN.md):
 * every selected paper joins the Recent history and the first opens on the
 * named view of the one Citations & References Center. */
export function openCenterPapers(
  items: readonly Zotero.Item[],
  view: CenterViewChoice,
): void {
  const papers = items.filter((item) => !item.deleted && item.isRegularItem());
  if (!papers.length) return;
  // Every selected paper joins the Recent history so the list shows them
  // all; the first is opened. Recorded last to first so the first ends on
  // top once its own viewing is recorded.
  for (const item of [...papers.slice(1)].reverse()) {
    try {
      recordRecentPaper("centerRecentPapers", {
        key: `${item.libraryID}:${item.key}`,
        title: item.getDisplayTitle(),
        local: { libraryID: item.libraryID, itemKey: item.key },
      });
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
  void openCitationCenterReferences({
    item: papers[0],
    view,
  }).catch((error) => Zotero.logError(error as Error));
}

/** A card's More… entries: the work's own list or graph in the named Center
 * window (a citations list is read-only unless the work is a monitored
 * local paper). */
export function openWorkView(
  work: {
    id?: string;
    title?: string | null;
    doi?: string | null;
  },
  view: CenterViewChoice,
  windowKey?: string,
): void {
  void openCitationCenterReferences({
    remote: work,
    windowKey,
    view,
  }).catch((error) => Zotero.logError(error as Error));
}

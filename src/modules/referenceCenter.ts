import { openCitationCenterReferences } from "./resultsDialog";
import type { CenterViewChoice } from "./citationCenterView";

/** The item context menu's four Open in … entries: the paper opens on the named
 * view of the one Citations & References Center. */
export function openCenterPaper(
  item: Zotero.Item,
  view: CenterViewChoice,
  owner?: Window,
): void {
  void openCitationCenterReferences({ item, view, owner }).catch((error) =>
    Zotero.logError(error as Error),
  );
}

/** The entries of a row's menu Open: the work's own list or graph in the named Center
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

import {
  registerTrackingColumn,
  registerTrackingColumnStyles,
  unregisterTrackingColumnStyles,
} from "./trackingColumn";
import {
  initializeCollectionTreeCitationBadges,
  disposeCollectionTreeCitationBadges,
  registerViewBadges,
  unregisterViewBadges,
  removeWindowBadges,
} from "./collectionTreeCitationBadges";
import { libraryPane, loadedView, VIEW_UNLOAD } from "./libraryView";

const windows = new Set<Window>();
let active = false;

// Each installation and removal stands alone. A failed attachment can be
// retried, and a failed removal must not prevent cleanup in another window.
function attempt(action: () => void): void {
  try {
    action();
  } catch (error) {
    Zotero.logError(error as Error);
  }
}

export function startMainWindowUi(): void {
  if (active) return;
  active = true;
  attempt(initializeCollectionTreeCitationBadges);
  attempt(() => {
    if (!registerTrackingColumn())
      throw new Error("The Citation Status column could not be registered.");
  });
  for (const win of Zotero.getMainWindows()) {
    registerMainWindowUi(win);
    attempt(() => {
      for (const view of libraryPane(win)?.libraryViews ?? [])
        registerLibraryViewUi(view, win);
    });
  }
}

export function registerMainWindowUi(win: Window): void {
  if (!active || win.closed) return;
  windows.add(win);
  attempt(() => registerTrackingColumnStyles(win));
}

export function registerLibraryViewUi(view: Element, win: Window): void {
  attempt(() => {
    if (loadedView(view, win)) registerViewBadges(view, win);
  });
}

export function unregisterLibraryViewUi(view: Element, win: Window): void {
  attempt(() => view.dispatchEvent(new win.Event(VIEW_UNLOAD)));
  attempt(() => unregisterViewBadges(view, win));
}

export function unregisterMainWindowUi(win: Window): void {
  if (!windows.delete(win)) return;
  attempt(() => removeWindowBadges(win));
  attempt(() => unregisterTrackingColumnStyles(win));
}

export function stopMainWindowUi(): void {
  active = false;
  attempt(disposeCollectionTreeCitationBadges);
  for (const win of windows) unregisterMainWindowUi(win);
}

import { MainWindowUiLifecycle } from "./mainWindowUiLifecycle";
import {
  registerTrackingColumn,
  registerTrackingColumnStyles,
  unregisterTrackingColumnStyles,
} from "./trackingColumn";
import {
  registerCollectionTreeCitationBadgesForWindow,
  unregisterCollectionTreeCitationBadgesForWindow,
} from "./collectionTreeCitationBadges";
import { createZoteroAbortController } from "./zoteroRuntime";

export async function waitForMainWindowTrees(
  win: _ZoteroTypes.MainWindow,
  signal: AbortSignal,
): Promise<boolean> {
  // Zotero starts _loadPane without awaiting it. Window load can run
  // before either tree is assigned; waitForLoad exists only on the views.
  while (!signal.aborted && !win.closed) {
    const pane = win.ZoteroPane;
    const collections = pane?.collectionsView;
    const items = pane?.itemsView;
    if (!collections || !items) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      continue;
    }
    const current = () =>
      !signal.aborted &&
      !win.closed &&
      win.ZoteroPane === pane &&
      pane.collectionsView === collections &&
      pane.itemsView === items;
    // A discarded tree need never finish loading. Watch its identity only
    // until the native load settles or the window ceases to own these views.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const replaced = new Promise<boolean>((resolve) => {
      const check = () => {
        if (!current()) resolve(false);
        else timer = setTimeout(check, 50);
      };
      check();
    });
    const loaded = async () => {
      // Collection selection replaces the item tree's placeholder load.
      await collections.waitForLoad();
      if (!current()) return false;
      await items.waitForLoad();
      return current();
    };
    try {
      if (await Promise.race([loaded(), replaced])) return true;
    } catch (error) {
      if (current()) throw error;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  return false;
}

const lifecycle = new MainWindowUiLifecycle<_ZoteroTypes.MainWindow>(
  {
    async attach(win, signal) {
      if (!(await waitForMainWindowTrees(win, signal))) return;
      if (signal.aborted || win.closed) return;
      // The column and the icons of the collections do not depend on each other:
      // one that fails is named in the log, the other is there.
      for (const install of [
        () => {
          registerTrackingColumnStyles(win);
          if (!registerTrackingColumn())
            throw new Error(
              "The Citation Status column could not be registered.",
            );
        },
        () => registerCollectionTreeCitationBadgesForWindow(win),
      ])
        try {
          install();
        } catch (error) {
          Zotero.logError(error as Error);
        }
    },
    detach(win) {
      try {
        unregisterCollectionTreeCitationBadgesForWindow(win);
      } finally {
        unregisterTrackingColumnStyles(win);
      }
    },
    reportError(error) {
      Zotero.logError(error as Error);
    },
  },
  createZoteroAbortController,
);

export function startMainWindowUi(): void {
  lifecycle.start(Zotero.getMainWindows());
}

export function registerMainWindowUi(win: _ZoteroTypes.MainWindow): void {
  lifecycle.register(win);
}

export function unregisterMainWindowUi(win: Window): Promise<void> {
  return lifecycle.unregister(win as _ZoteroTypes.MainWindow);
}

export function stopMainWindowUi(): Promise<void> {
  return lifecycle.stop();
}

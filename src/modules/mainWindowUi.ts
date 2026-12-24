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
  if (signal.aborted || win.closed) return false;
  const pane = win.ZoteroPane;
  const collectionTree = pane?.collectionsView;
  const itemTree = pane?.itemsView;
  if (!collectionTree || !itemTree) {
    throw new Error("The Zotero main-window trees are unavailable.");
  }
  const isCurrent = () => {
    if (signal.aborted || win.closed) return false;
    if (
      win.ZoteroPane !== pane ||
      pane.collectionsView !== collectionTree ||
      pane.itemsView !== itemTree
    ) {
      throw new Error("The Zotero main-window trees changed while loading.");
    }
    return true;
  };
  // Zotero 10 resolves the item view's first load while it still renders a
  // placeholder. Collection-tree load completes initial selection; only then
  // does waiting for the current item load establish column readiness.
  await collectionTree.waitForLoad();
  if (!isCurrent()) return false;
  await itemTree.waitForLoad();
  return isCurrent();
}

async function waitForNativeItemTree(
  win: _ZoteroTypes.MainWindow,
  signal: AbortSignal,
): Promise<void> {
  if (!(await waitForMainWindowTrees(win, signal))) return;
  if (signal.aborted || win.closed) return;
  if (!registerTrackingColumn()) {
    throw new Error("The Citation Status column could not be registered.");
  }
}

const lifecycle = new MainWindowUiLifecycle<_ZoteroTypes.MainWindow>(
  {
    async attach(win, signal) {
      registerTrackingColumnStyles(win);
      const results = await Promise.allSettled([
        waitForNativeItemTree(win, signal),
        registerCollectionTreeCitationBadgesForWindow(win, signal),
      ]);
      const failures = results.filter(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      );
      if (failures.length) {
        for (const failure of failures) {
          Zotero.logError(failure.reason as Error);
        }
        throw new Error(
          "Citation Tracker could not attach the main-window UI.",
        );
      }
    },
    detach(win) {
      unregisterCollectionTreeCitationBadgesForWindow(win);
      unregisterTrackingColumnStyles(win);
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

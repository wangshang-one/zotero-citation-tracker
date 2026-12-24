import type { TagElementProps } from "zotero-plugin-toolkit";

import { sharedWindowFeatures } from "./featureWindowGeometry";
import { registerNativeTypography } from "./nativeTypography";

export interface CitationCenterHostCallbacks {
  loadCallback?: () => void;
  unloadCallback?: () => void;
}

/**
 * The owned chrome window that hosts Citation Center, replacing the plugin
 * template's HTML DialogHelper so all three feature windows share one
 * architecture (see doc/archive/CITATION_CENTER_MIGRATION_PLAN.md). It provides the
 * exact DialogHelper surface resultsDialog.ts consumed: a synchronous
 * `window` handle, `setDialogData` callbacks and `open`, with the interface
 * still built from the existing element props.
 */
export class CitationCenterHost {
  window?: Window;
  private callbacks: CitationCenterHostCallbacks = {};
  private shell?: TagElementProps;

  constructor(shell: TagElementProps) {
    this.shell = shell;
  }

  setDialogData(callbacks: CitationCenterHostCallbacks): void {
    this.callbacks = callbacks;
  }

  open(title: string): void {
    const url = `chrome://${addon.data.config.addonRef}/content/citationCenter.xhtml`;
    const window = Zotero.getMainWindow().openDialog(
      url,
      "",
      sharedWindowFeatures(),
    ) as Window;
    this.window = window;
    const onLoad = () => {
      if (window.document.documentURI !== url) return;
      window.removeEventListener("load", onLoad);
      try {
        window.document.title = title;
        const host = window.document.getElementById("citation-center-host")!;
        registerNativeTypography(host);
        // Consume and release the props tree: it closes over the opener's
        // scope and must not stay pinned for the window's lifetime.
        ztoolkit.UI.appendElement(this.shell!, host);
        this.shell = undefined;
        this.callbacks.loadCallback?.();
        window.focus();
      } catch (error) {
        Zotero.logError(error as Error);
        window.close();
      }
    };
    window.addEventListener("load", onLoad);
    // The chrome document replaces an initial about:blank; only the owned
    // document's unload means the window is really going away. A close that
    // arrives before `load` still carries the owned documentURI, so teardown
    // runs and the registry entry is released.
    window.addEventListener("unload", () => {
      if (window.document.documentURI !== url) return;
      this.callbacks.unloadCallback?.();
    });
  }
}

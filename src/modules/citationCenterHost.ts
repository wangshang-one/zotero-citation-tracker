import { windowAddress } from "./windowAddress";
import type { TagElementProps } from "zotero-plugin-toolkit";

import { getPref, setPref } from "../utils/prefs";
import { closingSize, centerWindowGeometry } from "./featureWindowGeometry";
import { registerNativeTypography } from "./nativeTypography";
import { buildWindowTitleBar } from "./windowTitleBar";
import { setWindowIdentity } from "./windowIdentity";
import { followChosenTheme } from "./windowTheme";
import { holdWindowMaterial, releaseWindowMaterial } from "./windowMaterial";
import { centerRailIn } from "./centerRail";
import { createDataView, type DataView } from "./paperData/dataView";
import { paperDesk, watchPaperDesk } from "./paperData/paperPlugin";
import { words } from "./paperData/dataViewDom";
import { htmlElement } from "./windowDom";

export interface CitationCenterHostCallbacks {
  loadCallback?: () => void;
  unloadCallback?: () => void;
}

/**
 * The owned chrome window that hosts Citation Center, replacing the plugin
 * template's HTML DialogHelper so feature windows share one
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

  open(
    title: string,
    size = centerWindowGeometry(),
    owner: Window = Zotero.getMainWindow(),
  ): void {
    const url = windowAddress("citationCenter");
    const window = owner.openDialog(
      url,
      "",
      // Gecko nsWindowWatcher accepts outer dimensions for a chrome parent.
      // Give it the frame size before centering and before the first paint.
      `chrome,dialog=no,resizable,centerscreen,outerWidth=${size.width},outerHeight=${size.height}`,
    ) as Window;
    this.window = window;
    followChosenTheme(window, url);
    const material = holdWindowMaterial(window);
    let built = false;
    let closeParts: (() => void) | undefined;
    const onLoad = () => {
      if (window.document.documentURI !== url) return;
      window.removeEventListener("load", onLoad);
      try {
        window.document.title = title;
        if (material)
          window.document.documentElement!.setAttribute("windowsmica", "true");
        void setWindowIdentity(window).catch((error) =>
          Zotero.logError(error as Error),
        );
        buildWindowTitleBar(window, title);
        const host = window.document.getElementById("citation-center-host")!;
        registerNativeTypography(host);
        // The menus stand outside the host and follow the same size.
        registerNativeTypography(
          window.document.getElementById("citation-center-popupset")!,
        );
        // Consume and release the props tree: it closes over the opener's
        // scope and must not stay pinned for the window's lifetime.
        ztoolkit.UI.appendElement(this.shell!, host);
        this.shell = undefined;
        this.callbacks.loadCallback?.();
        if (window.closed) return;
        try {
          closeParts = connectParts(window.document, host);
        } catch {
          Zotero.logError(new Error("The Data view could not connect"));
        }
        built = true;
        // Gecko shows the window right after `load`, in the ordinary size that it was
        // opened with, and undoes a maximize() from here.
        if (size.maximized) window.setTimeout(() => window.maximize(), 0);
        try {
          window.focus();
        } catch (error) {
          Zotero.logError(error as Error);
        }
      } catch (error) {
        Zotero.logError(error as Error);
        this.callbacks.unloadCallback?.();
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
      try {
        closeParts?.();
      } catch {
        Zotero.logError(new Error("The Data view could not close"));
      }
      try {
        if (built) {
          const last = getPref("centerWindowLast");
          const next = closingSize(last, window);
          if (next !== last) setPref("centerWindowLast", next);
        }
      } catch (error) {
        Zotero.logError(error as Error);
      }
      releaseWindowMaterial(window);
      this.callbacks.unloadCallback?.();
    });
  }
}

function connectParts(
  document: Document,
  host: Element,
): (() => void) | undefined {
  const rail = centerRailIn(document);
  const citations = document.querySelector<HTMLElement>(
    "#citation-center-layout",
  );
  if (!rail || !citations) return;
  let view: DataView | undefined;
  let fallback: HTMLElement | undefined;

  function showData() {
    const desk = paperDesk();
    if (!desk) {
      rail!.select("citations");
      return;
    }
    try {
      if (!view) {
        view = createDataView(document, desk);
        host.append(view.element);
      }
      fallback?.remove();
      fallback = undefined;
      view.show();
    } catch {
      view?.close();
      view = undefined;
      fallback?.remove();
      fallback = htmlElement(document, "div");
      fallback.className = "data-unavailable";
      const status = htmlElement(document, "p", words("drawing-failed"));
      status.setAttribute("role", "status");
      const again = htmlElement(document, "button", words("open-again"));
      again.type = "button";
      again.dataset.act = "open-again";
      again.addEventListener("click", showData);
      fallback.append(status, again);
      host.append(fallback);
    }
    citations!.hidden = true;
  }

  const unchoose = rail.choose((part) => {
    if (part === "data") showData();
    else {
      view?.hide();
      if (fallback) fallback.hidden = true;
      citations.hidden = false;
    }
  });
  rail.allowData(!!paperDesk());
  const stop = watchPaperDesk(() => {
    rail.allowData(!!paperDesk());
    view?.close();
    view = undefined;
    fallback?.remove();
    fallback = undefined;
  });
  return () => {
    stop();
    unchoose();
    view?.close();
  };
}

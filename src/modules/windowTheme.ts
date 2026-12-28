import { config } from "../../package.json";
import { getPref } from "../utils/prefs";

/**
 * The theme of the plugin's own windows: Auto, Light or Dark. The choice is laid over
 * one window at a time, so no other window of Zotero changes. Auto lays nothing over it:
 * the window then has the theme of Zotero, which follows the system unless the user
 * chose otherwise there.
 */
function chosenTheme(): "light" | "dark" | "none" {
  const choice = getPref("centerTheme");
  return choice === "light" || choice === "dark" ? choice : "none";
}

/**
 * From now until it closes, the window at this address follows the choice in the
 * settings. A new window first holds an empty document, whose end is not its own.
 */
export function followChosenTheme(window: Window, url: string): void {
  const { browsingContext } = window as unknown as {
    browsingContext: BrowsingContext;
  };
  const apply = () => {
    browsingContext.prefersColorSchemeOverride = chosenTheme();
  };
  apply();
  let observer: symbol;
  try {
    observer = Zotero.Prefs.registerObserver(
      `${config.prefsPrefix}.centerTheme`,
      apply,
      true,
    );
  } catch (error) {
    // The window keeps the theme that it has now.
    Zotero.logError(error as Error);
    return;
  }
  window.addEventListener("unload", () => {
    if (window.document.documentURI === url)
      Zotero.Prefs.unregisterObserver(observer);
  });
}

import { config } from "../../package.json";

const open = new Map<() => void, Window>();
let stops = 0;

/** Tells whether the plugin has stopped since this call, also when the settings were
 * closed before: what they began, such as saving a key, may still be going on. */
export function watchPluginStop(): () => boolean {
  const before = stops;
  return () => stops !== before;
}

/** Calls `end` once: when the settings window closes, or when the plugin stops while
 * it is open. */
export function untilSettingsClose(window: Window, end: () => void): void {
  const once = () => {
    if (!open.delete(once)) return;
    window.removeEventListener("unload", once);
    end();
  };
  open.set(once, window);
  window.addEventListener("unload", once);
}

/** Zotero leaves the pane of a stopped plugin in the open window. It is emptied, so
 * that nothing on it can be pressed any more. */
export function endOpenSettings(): void {
  stops += 1;
  for (const [end, window] of [...open]) {
    try {
      end();
      window.document
        .querySelector(`.${config.addonRef}-preferences`)
        ?.replaceChildren();
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
}

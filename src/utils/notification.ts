import type { ProgressWindowHelper } from "zotero-plugin-toolkit";
import { config } from "../../package.json";

/** Zotero's own stylesheet of the window defines these variables, light and dark.
 * The lines begin where the title does, and their icons name files that Zotero
 * no longer has. */
const NOTIFICATION_STYLE = `
:root {
  background: var(--material-background);
  color: var(--fill-primary);
}
#zotero-progress-text-headline::before {
  content: "";
  width: 16px;
  height: 16px;
  background: url("chrome://${config.addonRef}/content/icons/favicon.png") center / contain no-repeat;
}
.zotero-progress-item-hbox {
  padding-inline-start: 17px;
  opacity: 1 !important;
}
.zotero-progress-item-hbox > .icon {
  display: none;
}
`;

/**
 * Makes one surface of the window that Zotero opens. Zotero lets it draw its own
 * title bar, and on Windows a window without one then keeps the frame outside of
 * what it draws, as white strips.
 */
function dressNotification(window: Window): void {
  const { document } = window;
  const root = document.documentElement!;
  root.removeAttribute("customtitlebar");
  const style = document.createElement("style");
  style.textContent = NOTIFICATION_STYLE;
  root.append(style);
}

/**
 * A notification of the plugin. It takes no focus, whoever asked for it.
 *
 * Zotero opens its progress window as an ordinary window. On Windows that takes
 * the focus from the window in which the user is working whenever Zotero is in
 * front. `alert` is the kind of window that the platform uses for its own
 * notifications: it shows without being activated.
 */
export function createNotification(
  title: string,
  closeTime: number,
): ProgressWindowHelper {
  const main = Zotero.getMainWindow();
  // What Zotero's progress window asks of the window that hosts it.
  const host = main && {
    openDialog: (url: string, name: string) => {
      const window = main.openDialog(
        url,
        name,
        "chrome,dialog=yes,titlebar=no,alert=yes",
      ) as Window;
      // Before Zotero's own listener, which fills the window and sizes it.
      window.addEventListener("load", () => dressNotification(window), {
        once: true,
      });
      return window;
    },
    addEventListener: main.addEventListener.bind(main),
    get closed() {
      return main.closed;
    },
  };
  return new ztoolkit.ProgressWindow(title, {
    window: host as unknown as Window,
    closeOnClick: true,
    closeTime,
  });
}

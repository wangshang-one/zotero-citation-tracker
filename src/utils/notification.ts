import type { ProgressWindowHelper } from "zotero-plugin-toolkit";
import { config } from "../../package.json";

/** Zotero's own stylesheet of the window defines these variables, light and dark.
 * The surface has the corners and the edge of the Map's card. Outside of the corners
 * the desktop shows through a transparent root, on the platforms on which Firefox does
 * the same for its alerts (alert.css); on Linux that needs a compositor, so there the
 * window fills the corners outside of the round edge. The lines begin where the title
 * does, and their icons name files that Zotero no longer has. */
const NOTIFICATION_STYLE = `
:root {
  background: var(--material-background);
  color: var(--fill-primary);
}
#zotero-progress-text-box {
  background: var(--material-background);
  border: 1px solid rgba(127, 127, 127, 0.38);
  border-radius: 10px;
}
@media (-moz-platform: windows) or (-moz-platform: macos) {
  :root {
    appearance: none;
    background: transparent;
  }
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

/** The labels have a pointer of their own, and Zotero breaks a line at 250 px. */
const CLICKABLE_STYLE = `
.zotero-progress-item-label {
  width: max-content;
  min-width: 250px;
}
:root, :root * {
  cursor: pointer !important;
}
`;

/**
 * Makes one surface of the window that Zotero opens. Zotero lets it draw its own
 * title bar, and on Windows a window without one then keeps the frame outside of
 * what it draws, as white strips. Windows also draws a square line around the window,
 * which `hidechrome` takes away.
 */
function dressNotification(window: Window, clickable: boolean): void {
  const { document } = window;
  const root = document.documentElement!;
  root.removeAttribute("customtitlebar");
  if (Zotero.isWin) root.setAttribute("hidechrome", "true");
  const style = document.createElement("style");
  style.textContent = NOTIFICATION_STYLE + (clickable ? CLICKABLE_STYLE : "");
  root.append(style);
}

/**
 * A notification of the plugin. It takes no focus, whoever asked for it.
 *
 * Zotero opens its progress window as an ordinary window. On Windows that takes
 * the focus from the window in which the user is working whenever Zotero is in
 * front. `alert` is the kind of window that the platform uses for its own
 * notifications: it shows without being activated.
 *
 * Zotero closes it on a click. With `onClick` a click of the primary button also
 * acts, once, and the pointer over it is a hand.
 */
export function createNotification(
  title: string,
  closeTime: number,
  onClick?: () => void,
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
      window.addEventListener(
        "load",
        () => dressNotification(window, Boolean(onClick)),
        { once: true },
      );
      // Zotero closes the window at the release of any button, before a click.
      if (onClick)
        window.addEventListener(
          "mouseup",
          (event) => {
            if ((event as MouseEvent).button === 0) onClick();
          },
          { once: true },
        );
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

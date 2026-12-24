import type { ProgressWindowHelper } from "zotero-plugin-toolkit";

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
    openDialog: (url: string, name: string) =>
      main.openDialog(url, name, "chrome,dialog=yes,titlebar=no,alert=yes"),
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

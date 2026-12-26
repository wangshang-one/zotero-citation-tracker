import { config } from "../../package.json";

/** The plugin's own images, by the size they are drawn for. */
export const WINDOW_ICONS: readonly (readonly [number, string])[] = [
  [16, "favicon@0.5x.png"],
  [32, "favicon.png"],
  [48, "citation-tracker@0.5x.png"],
  [96, "citation-tracker.png"],
];

/** The image of the size that Windows asks for, else the next larger one. */
export function windowIconFile(size: number): string {
  return (WINDOW_ICONS.find(([own]) => own >= size) ?? WINDOW_ICONS.at(-1)!)[1];
}

/** The parts of Windows that give a window its icon and its taskbar button. */
export interface WindowIdentityServices {
  readonly smallIconSize: number;
  readonly largeIconSize: number;
  setIcon(window: Window, small: unknown, large: unknown): void;
  setTaskbarGroup(window: Window, group: string): void;
}

function windowsServices(): WindowIdentityServices | undefined {
  if (!Zotero.isWin) return undefined;
  const classes = Components.classes as unknown as Record<
    string,
    { getService(type: unknown): any }
  >;
  const types = Components.interfaces as unknown as Record<string, unknown>;
  // Both services take the window's native handle, which it lacks here.
  if (
    classes["@mozilla.org/gfx/info;1"].getService(types.nsIGfxInfo).isHeadless
  )
    return undefined;
  const ui = classes["@mozilla.org/windows-ui-utils;1"].getService(
    types.nsIWindowsUIUtils,
  );
  const taskbar = classes["@mozilla.org/windows-taskbar;1"].getService(
    types.nsIWinTaskbar,
  );
  return {
    smallIconSize: ui.systemSmallIconSize,
    largeIconSize: ui.systemLargeIconSize,
    setIcon: (window, small, large) => ui.setWindowIcon(window, small, large),
    setTaskbarGroup: (window, group) =>
      taskbar.setGroupIdForWindow(window, group),
  };
}

/** Where a window's identity goes; a test without a screen puts its own here. */
export const identityPlatform = { services: windowsServices };

async function icon(window: Window, size: number): Promise<unknown> {
  const url = `chrome://${config.addonRef}/content/icons/${windowIconFile(size)}`;
  const bytes = await (await window.fetch(url)).arrayBuffer();
  const tools = (
    Components.classes as unknown as Record<
      string,
      { getService(type: unknown): any }
    >
  )["@mozilla.org/image/tools;1"].getService(
    (Components.interfaces as unknown as Record<string, unknown>).imgITools,
  );
  return tools.decodeImageFromArrayBuffer(bytes, "image/png");
}

/**
 * Gives one window of the plugin the plugin's icon and a button of its own in
 * the taskbar. Without the group the button would be Zotero's, with Zotero's
 * icon. Other systems have no icon for a single window.
 */
export async function setWindowIdentity(
  window: Window,
  services = identityPlatform.services(),
): Promise<void> {
  if (!services) return;
  const [small, large] = await Promise.all([
    icon(window, services.smallIconSize),
    icon(window, services.largeIconSize),
  ]);
  if (window.closed) return;
  services.setTaskbarGroup(window, `${config.addonRef}.window`);
  services.setIcon(window, small, large);
}

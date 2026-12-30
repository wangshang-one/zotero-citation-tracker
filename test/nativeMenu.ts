import { assert } from "chai";
import { paneOf, type LibraryPane } from "./libraryTabs";

// Zotero's own context menus, opened and used as a user does. Nothing here stands in for a
// part of Zotero: its pane builds the popup, its menu manager fills the submenu when that
// opens, and its popup sends the command.

interface Popup extends HTMLElement {
  state: string;
  activateItem(item: Element): void;
  hidePopup(): void;
}
interface Opener extends HTMLElement {
  openMenu(open: boolean): void;
}
type PaneMenus = LibraryPane & {
  onItemsContextMenuOpen(event: object, x: number, y: number): Promise<void>;
  onCollectionsContextMenuOpen(
    event: object,
    x: number,
    y: number,
    row?: number,
  ): Promise<void>;
};

function next(target: Element, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const end = setTimeout(() => {
      target.removeEventListener(name, heard);
      reject(new Error(`no ${name} from Zotero's menu`));
    }, 5000);
    function heard(event: Event) {
      if (event.target !== target) return;
      clearTimeout(end);
      target.removeEventListener(name, heard);
      resolve();
    }
    target.addEventListener(name, heard);
  });
}

const usable = (popup: Element) =>
  [...popup.children].filter(
    (entry) =>
      !(entry as HTMLElement).hidden && !entry.hasAttribute("disabled"),
  );
const labelled = (popup: Element, label: string) =>
  usable(popup).filter((entry) => entry.getAttribute("label") === label);

export interface NativeMenu {
  /** The labels a user can choose in the open part of the menu. */
  labels(): string[];
  /**
   * Opens the one submenu with this label; what follows is about that submenu. Where Zotero
   * has put it into the group for entries that find no room, the group is opened first.
   */
  expand(label: string): Promise<void>;
  /** Chooses the one entry with this label; Zotero has sent the command afterwards. */
  choose(label: string): Promise<void>;
  /** Closes the menu without a choice. */
  close(): Promise<void>;
}

/**
 * Opens the menu for the selection of the window's library, or for one collection row,
 * which Zotero does not select for it.
 */
export async function openNativeMenu(
  win: Window,
  kind: "item" | "collection",
  row?: number,
): Promise<NativeMenu> {
  const pane = paneOf(win) as PaneMenus;
  const top = win.document.getElementById(
    kind === "item" ? "zotero-itemmenu" : "zotero-collectionmenu",
  ) as unknown as Popup;
  assert.equal(top.state, "closed", "no menu is open yet");
  const shown = next(top, "popupshown");
  if (kind === "item") await pane.onItemsContextMenuOpen({}, 50, 50);
  else await pane.onCollectionsContextMenuOpen({}, 50, 50, row);
  await shown;
  let popup = top;
  const one = (label: string) => {
    const found = labelled(popup, label);
    assert.lengthOf(found, 1, `one usable entry "${label}" in the menu`);
    return found[0];
  };
  const close = async () => {
    if (top.state === "closed") return;
    const hidden = next(top, "popuphidden");
    top.hidePopup();
    await hidden;
  };
  // A failed step leaves no open menu behind for the next test.
  const step = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (error) {
      await close();
      throw error;
    }
  };
  const open = async (menu: Element) => {
    const inner = menu.querySelector("menupopup") as unknown as Popup;
    const opened = next(inner, "popupshown");
    (menu as unknown as Opener).openMenu(true);
    await opened;
    popup = inner;
  };
  return {
    labels: () =>
      usable(popup)
        .map((entry) => entry.getAttribute("label") ?? "")
        .filter(Boolean),
    expand: (label) =>
      step(async () => {
        const group = popup.querySelector(
          ':scope > menu[data-l10n-id="menu-custom-group-submenu"]',
        );
        if (group && !labelled(popup, label).length) await open(group);
        await open(one(label));
      }),
    choose: (label) =>
      step(async () => {
        const entry = one(label);
        // The command comes after the menu has closed.
        const sent = next(entry, "command");
        popup.activateItem(entry);
        await sent;
      }),
    close,
  };
}

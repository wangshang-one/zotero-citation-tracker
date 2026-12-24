import { assert } from "chai";
import { config } from "../../package.json";
// Enter the Center/Map module cycle through the application entry.
import "../../src/modules/resultsDialog";
import { clearUnreadCitationActionIndex } from "../../src/modules/citationUnreadActions";
import { getString } from "../../src/utils/locale";
import { day, supported } from "../legacyImportFixtures";
import { pluginInstance } from "../pluginInstance";
import { JOURNAL } from "../trackerStoreFixtures";
import { cleanupRuntime, deferred, emptyFixture, running } from "./fixtures";
import { whenLatestMenuSettled } from "./menuFixture";

interface NativePopup extends HTMLElement {
  hidePopup(): void;
  activateItem(element: Element): void;
}

interface NativeSubmenu extends HTMLElement {
  menupopup: NativePopup;
  openMenu(open: boolean): void;
}

const popupEvent = (element: Element, type: "popupshown" | "popuphidden") =>
  new Promise<void>((resolve) => {
    function listener(event: Event) {
      if (event.target !== element) return;
      element.removeEventListener(type, listener);
      resolve();
    }
    element.addEventListener(type, listener);
  });

describe("F2 native item menu opening lifetime", function () {
  this.timeout(30000);

  for (const early of [true, false]) {
    it(
      "activates one command on reuse " +
        (early ? "before idle cleanup" : "after idle cleanup"),
      async function () {
        const hooks = await import("../../src/hooks");
        const win = Zotero.getMainWindow();
        const pane = win.ZoteroPane;
        const tree = pane.collectionsView;
        const selected = pane.getSelectedItems().map(({ id }) => id);
        const collection = pane.getSelectedCollection(true);
        const libraryID = pane.getSelectedLibraryID();
        const popup = win.document.getElementById(
          "zotero-itemmenu",
        ) as unknown as NativePopup;
        const globals = globalThis as unknown as Record<string, unknown>;
        const previous = [globals.addon, globals.ztoolkit];
        const instance = pluginInstance()!;
        globals.addon = instance;
        globals.ztoolkit = instance.data.ztoolkit;
        const manager = Zotero.MenuManager;
        const register = manager.registerMenu;
        const launch = Zotero.launchURL;
        const launched: string[] = [];
        Zotero.launchURL = (url) => {
          launched.push(url);
        };
        const items: Zotero.Item[] = [];
        let outer: NativeSubmenu | undefined;
        let latest: NativeSubmenu | undefined;
        let command: Element | undefined;
        manager.registerMenu = function (definition) {
          if (
            definition.pluginID === config.addonID &&
            definition.target === "main/library/item"
          ) {
            const root = definition.menus![0];
            const citation = root.menus!.find(
              (entry) => entry.menuType === "submenu",
            )!;
            const action = citation.menus![1];
            const showingRoot = root.onShowing;
            const showingLatest = citation.onShowing;
            const showingAction = action.onShowing;
            root.onShowing = (event, context) => {
              outer = context.menuElem as unknown as NativeSubmenu;
              showingRoot?.(event, context);
            };
            citation.onShowing = (event, context) => {
              latest = context.menuElem as unknown as NativeSubmenu;
              showingLatest?.(event, context);
            };
            action.onShowing = (event, context) => {
              command = context.menuElem;
              showingAction?.(event, context);
            };
          }
          return Reflect.apply(register, this, [
            { ...definition, menuID: definition.menuID + "-native" },
          ]);
        };

        // Zotero's private idle callback removes the old command listener
        // after hiding. Hold that removal at the native element boundary.
        const queued: (() => void)[] = [];
        const removalRequested = deferred();
        let holding = true;
        let restoreRemoval: (() => void) | undefined;
        const releaseRemovals = () => {
          holding = false;
          for (const removal of queued.splice(0)) removal();
        };
        const holdRemoval = (element: Element) => {
          const remove = element.removeEventListener;
          const descriptor = Object.getOwnPropertyDescriptor(
            element,
            "removeEventListener",
          );
          restoreRemoval = () => {
            if (descriptor)
              Object.defineProperty(element, "removeEventListener", descriptor);
            else Reflect.deleteProperty(element, "removeEventListener");
          };
          element.removeEventListener = function (
            ...args: Parameters<Element["removeEventListener"]>
          ) {
            const removal = () => Reflect.apply(remove, element, args);
            if (args[0] !== "command" || !holding) return removal();
            queued.push(removal);
            removalRequested.resolve();
          } as Element["removeEventListener"];
        };

        async function open(item: Zotero.Item) {
          await pane.selectItem(item.id);
          const shown = popupEvent(popup, "popupshown");
          const openItemsMenu = pane as unknown as {
            onItemsContextMenuOpen(
              event: MouseEvent,
              x: number,
              y: number,
            ): Promise<void>;
          };
          await openItemsMenu.onItemsContextMenuOpen(
            new win.MouseEvent("contextmenu"),
            win.screenX + 200,
            win.screenY + 200,
          );
          await shown;
          const outerShown = popupEvent(outer!.menupopup, "popupshown");
          outer!.openMenu(true);
          await outerShown;
          await whenLatestMenuSettled();
          const latestShown = popupEvent(latest!.menupopup, "popupshown");
          latest!.openMenu(true);
          await latestShown;
          assert.equal(
            command?.getAttribute("label"),
            getString("menu-open-in-openalex"),
          );
          assert.isFalse(command!.hasAttribute("disabled"));
          return command!;
        }

        try {
          const fixture = await emptyFixture();
          const runtime = await running(fixture);
          for (const [n, work] of [
            [1, "W441"],
            [2, "W442"],
          ] as const) {
            const item = new Zotero.Item("journalArticle");
            items.push(item);
            item.setField("title", "Native menu fixture " + n);
            const doi = "10.1000/native-menu-" + n;
            item.setField("DOI", doi);
            await item.saveTx();
            const path =
              Zotero.URI.getLibraryPath(item.libraryID) + "/items/" + item.key;
            const seed = "W940" + n;
            await runtime.write({
              papers: [
                {
                  path,
                  monitored: true,
                  coverage: supported(doi, seed, day(2)),
                },
              ],
            });
            await runtime.recordCheck({
              paper: path,
              seed,
              at: day(1),
              complete: true,
              totalCount: 1,
              works: [{ id: "W1" }],
            });
            await runtime.recordCheck({
              paper: path,
              seed,
              at: day(2),
              complete: true,
              totalCount: 2,
              works: [{ id: "W1" }, { id: work, facts: { ...JOURNAL, doi } }],
            });
          }
          hooks.registerMenus();
          const first = await open(items[0]);
          holdRemoval(first);
          const hidden = popupEvent(popup, "popuphidden");
          const submenuHidden = popupEvent(latest!.menupopup, "popuphidden");
          popup.hidePopup();
          await Promise.all([hidden, submenuHidden]);
          assert.isEmpty(
            queued,
            "Zotero defers the hidden opening's listener cleanup",
          );
          if (!early) {
            await removalRequested.promise;
            releaseRemovals();
          }

          const second = await open(items[1]);
          assert.strictEqual(
            second,
            first,
            "Zotero reused the command element",
          );
          const closed = popupEvent(popup, "popuphidden");
          // Zotero dispatches the command after the popup hides.
          const commanded = new Promise<void>((resolve) =>
            second.addEventListener("command", () => resolve(), { once: true }),
          );
          latest!.menupopup.activateItem(second);
          await Promise.all([closed, commanded]);
          await new Promise((resolve) => win.setTimeout(resolve, 0));
          assert.deepEqual(
            launched,
            ["https://openalex.org/W442"],
            "one action for the displayed paper",
          );
        } finally {
          popup.hidePopup();
          releaseRemovals();
          restoreRemoval?.();
          clearUnreadCitationActionIndex();
          hooks.unregisterMenus();
          manager.registerMenu = register;
          Zotero.launchURL = launch;
          try {
            await cleanupRuntime();
            for (const item of items) if (item.id) await item.eraseTx();
            if (tree) {
              if (collection) await tree.selectByID("C" + collection);
              else await tree.selectLibrary(libraryID);
              if (selected.length) await pane.selectItems(selected);
            }
          } finally {
            [globals.addon, globals.ztoolkit] = previous;
          }
        }
      },
    );
  }
});

import { assert } from "chai";
import { clearUnreadCitationActionIndex } from "../../src/modules/citationUnreadActions";
import {
  centerViewMenuLabel,
  type CenterViewChoice,
} from "../../src/modules/citationCenterView";
import { whenUnreadViewSettled } from "../../src/modules/trackerStoreAccess";

export const whenLatestMenuSettled = () =>
  whenUnreadViewSettled(undefined, "latest-unread-menu");

/** Collect and dismiss the actual native alerts opened by a command. */
export function observeCommandAlerts() {
  const messages: string[] = [];
  let opening = 0;
  const observer = {
    observe(subject: unknown, topic: string) {
      if (topic !== "domwindowopened") return;
      const prompt = subject as Window;
      opening++;
      prompt.addEventListener(
        "load",
        () => {
          opening--;
          if (
            prompt.document.documentURI !==
            "chrome://global/content/commonDialog.xhtml"
          )
            return;
          const dialog = prompt.document.getElementById("commonDialog");
          if (dialog?.getAttribute("windowtype") !== "prompt:alert") return;
          messages.push(
            prompt.document.getElementById("infoBody")?.textContent ?? "",
          );
          (dialog as Element & { acceptDialog(): void }).acceptDialog();
        },
        { once: true },
      );
    },
  };
  Services.ww.registerNotification(observer);
  return {
    messages,
    get opening() {
      return opening > 0;
    },
    dispose: () => Services.ww.unregisterNotification(observer),
  };
}

type MenuDefinition = {
  target?: string;
  menuType?: string;
  menus?: MenuDefinition[];
  onShowing?(event: Event, context: MenuContext): void;
  onCommand?(event: Event, context: MenuContext): void;
};

type MenuContext = {
  items?: Zotero.Item[];
  collectionTreeRows?: { ref?: Zotero.Collection; isCollection(): boolean }[];
  menuElem: HTMLElement;
  setVisible(value: boolean): void;
  setEnabled(value: boolean): void;
};

type Registration = { definitions: MenuDefinition[]; launched: string[] };
export async function registerFixtureItemMenu(
  window = Zotero.getMainWindow(),
  shared?: Registration,
) {
  const hooks = await import("../../src/hooks");
  const definitions: MenuDefinition[] = shared?.definitions ?? [];
  const manager = Zotero.MenuManager;
  const register = manager.registerMenu;
  const unregister = manager.unregisterMenu;
  const launch = Zotero.launchURL;

  const host = window.document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "div",
  ) as HTMLElement;
  host.style.cssText = "position:fixed;left:-1000px;width:300px";
  const launched: string[] = shared?.launched ?? [];
  let selected: Zotero.Item[] = [];
  let absent = false;
  let mixed = false;
  if (!shared) {
    manager.registerMenu = ((definition: MenuDefinition) => {
      definitions.push(definition);
      return "fixture-menu-" + definitions.length;
    }) as typeof register;
    manager.unregisterMenu = (() => true) as typeof unregister;
    Zotero.launchURL = (url: string) => {
      launched.push(url);
    };
  }
  const dispose = () => {
    host.remove();
    if (shared) return;
    clearUnreadCitationActionIndex();
    hooks.unregisterMenus();
    manager.registerMenu = register;
    manager.unregisterMenu = unregister;
    Zotero.launchURL = launch;
  };
  try {
    if (!shared) hooks.registerMenus();
    window.document.documentElement!.append(host);
    const entries = definitions.find(
      (menu) => menu.target === "main/library/item",
    )?.menus?.[0].menus;
    assert.exists(entries, "the real item menu was registered");
    const latest = entries!.find((entry) => entry.menuType === "submenu");
    assert.exists(latest?.menus, "the latest-unread submenu was registered");
    const count = entries![entries!.indexOf(latest!) - 1];
    assert.isFunction(
      count?.onShowing,
      "the unread count precedes latest unread",
    );

    function entry(
      definition: MenuDefinition,
      parent: Element = host,
      collectionTreeRows?: {
        ref: Zotero.Collection;
        isCollection(): boolean;
      }[],
    ) {
      const element = window.document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "span",
      ) as HTMLElement;
      parent.append(element);
      // The callback is retained with one popup. A later call to select()
      // changes the next showing, never this popup's command selection.
      let items = selected;
      const context = () => {
        return {
          items: absent ? undefined : items,
          collectionTreeRows: absent
            ? undefined
            : mixed
              ? [...(collectionTreeRows ?? []), { isCollection: () => false }]
              : collectionTreeRows,
          menuElem: element,
          setVisible: (value: boolean) => {
            element.hidden = !value;
          },
          setEnabled: (value: boolean) => {
            element.toggleAttribute("disabled", !value);
          },
        };
      };
      return {
        element,
        get label() {
          return element.getAttribute("label");
        },
        get visible() {
          return !element.hidden;
        },
        get enabled() {
          return !element.hasAttribute("disabled");
        },
        shows: Boolean(definition.onShowing),
        show(
          event = new window.Event("popupshowing"),
          selection = selected,
          rows = collectionTreeRows,
        ) {
          items = selection;
          collectionTreeRows = rows;
          definition.onShowing!(event, context());
        },
        withoutContext() {
          const event = new window.Event("command");
          definition.onCommand!(event, {
            ...context(),
            items: undefined,
            collectionTreeRows: undefined,
          });
          Reflect.apply(definition.onCommand!, definition, [
            new window.Event("command"),
            undefined,
          ]);
        },
        command(
          event = new window.Event("command"),
          selection = items,
          rows = collectionTreeRows,
        ) {
          const supplied = context();
          if (!absent) {
            supplied.items = selection;
            if (rows && !mixed) supplied.collectionTreeRows = rows;
          }
          definition.onCommand!(event, supplied);
        },
        deliverBoth(stale: Zotero.Item, staleFirst: boolean) {
          const event = new window.Event("command");
          const old = [stale];
          this.command(event, staleFirst ? old : items);
          this.command(event, staleFirst ? items : old);
        },
      };
    }

    // Supply the two successive showing contexts to the registered callbacks.
    // Both openings use the same submenu and the same command element.
    function commandEntry(
      kind: "item" | "collection",
      action: "monitor" | "check" | "stop" = "monitor",
    ) {
      const root = definitions.find((d) => d.target === "main/library/" + kind)!
        .menus![0];
      const child = entry(
        kind === "item"
          ? entries![
              entries!.indexOf(latest!) +
                2 +
                ["check", "monitor", "stop"].indexOf(action)
            ]
          : root.menus![action === "stop" ? 3 : 2],
      );
      const context = (
        papers: Zotero.Item[],
        collections: Zotero.Collection[],
      ) => ({
        papers,
        rows: collections.map((ref) => ({ ref, isCollection: () => true })),
      });
      return {
        show({ papers, rows }: ReturnType<typeof context>) {
          child.show(undefined, papers, rows);
          assert.isTrue(child.visible && child.enabled);
        },
        tell(event: Event, { papers, rows }: ReturnType<typeof context>) {
          child.command(event, papers, rows);
        },
        context,
      };
    }

    const makeOpening = (parent: Element) => ({
      count: entry(count, parent),
      latest: entry(latest!, parent),
      children: latest!.menus!.map((child) => entry(child, parent)),
    });
    return {
      window,
      launched,
      registration: { definitions, launched },
      commandEntry,
      omitSelection() {
        absent = true;
      },
      mixRows() {
        mixed = true;
      },
      select(...items: Zotero.Item[]) {
        absent = false;
        mixed = false;
        selected = items;
      },
      /** The entries that open the chosen paper on a view, each as shown. */
      openActions(views: readonly CenterViewChoice[]) {
        const all = entries!.map((definition) => entry(definition));
        for (const one of all) if (one.shows) one.show();
        return views.map((view) => {
          const found = all.filter(
            ({ label }) => label === centerViewMenuLabel(view),
          );
          assert.lengthOf(found, 1, view);
          return found[0]!;
        });
      },
      paperAction(action: "check" | "monitor" | "stop") {
        const afterLatest = entries!.indexOf(latest!) + 2;
        const result = entry(
          entries![afterLatest + ["check", "monitor", "stop"].indexOf(action)],
        );
        result.show();
        return result;
      },
      collectionAction(
        action: "monitor" | "stop",
        collections: Zotero.Collection[],
      ) {
        const menu = definitions.find(
          ({ target }) => target === "main/library/collection",
        )?.menus?.[0].menus;
        const result = entry(
          menu![action === "monitor" ? 2 : 3],
          host,
          collections.map((ref) => ({ ref, isCollection: () => true })),
        );
        result.show();
        return result;
      },
      open() {
        const opening = makeOpening(host);
        opening.count.show();
        opening.latest.show();
        return opening;
      },
      livePopup(complete = false) {
        // The full-opening property needs layout for the marker and its
        // ancestors. Dispatch the same menu events in a layout-visible host.
        const popup = complete
          ? window.document.createElementNS(
              "http://www.w3.org/1999/xhtml",
              "menupopup",
            )
          : window.document.createXULElement("menupopup");
        if (complete) {
          const style = window.document.createElementNS(
            "http://www.w3.org/1999/xhtml",
            "style",
          );
          popup.setAttribute("data-fixture-item-menu", "");
          style.textContent =
            "[data-fixture-item-menu] span[label]::before { content: attr(label); }";
          popup.append(style);
        }
        host.append(popup);
        let opened = false;
        let submenuOpened = false;
        Object.defineProperty(popup, "state", {
          get: () => (opened ? "open" : "closed"),
        });
        const opening = makeOpening(popup);
        const submenu = window.document.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "menupopup",
        );
        if (complete) {
          opening.latest.element.append(submenu);
          for (const { element } of opening.children) submenu.append(element);
          Object.defineProperty(submenu, "state", {
            get: () => (opened ? "open" : "closed"),
          });
        }
        const close = () => {
          if (!opened) return;
          opened = false;
          submenuOpened = false;
          if (complete)
            submenu.dispatchEvent(
              new window.Event("popuphidden", { bubbles: true }),
            );
          popup.dispatchEvent(
            new window.Event("popuphidden", { bubbles: true }),
          );
        };
        return {
          open(showLatest = true) {
            close();
            opened = true;
            for (const { element } of complete
              ? []
              : [opening.latest, ...opening.children]) {
              if (showLatest) popup.append(element);
              else element.remove();
            }
            // Zotero keeps the elements and invokes its registered callbacks
            // for each opening of the same popup.
            popup.addEventListener(
              "popupshowing",
              (event: Event) => {
                opening.count.show(event);
                if (showLatest) opening.latest.show(event);
              },
              { once: true },
            );
            popup.dispatchEvent(
              new window.Event("popupshowing", { bubbles: true }),
            );
            return opening;
          },
          get submenuOpened() {
            return submenuOpened;
          },
          openSubmenu() {
            submenuOpened = true;
            submenu.addEventListener(
              "popupshowing",
              (event: Event) => {
                for (const child of opening.children) child.show(event);
              },
              { once: true },
            );
            submenu.dispatchEvent(
              new window.Event("popupshowing", { bubbles: true }),
            );
          },
          close,
        };
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

import { windowAddress } from "./windowAddress";
import { registerNativeTypography } from "./nativeTypography";
import { getString } from "../utils/locale";
import { uiActionErrorMessage } from "./asyncUiAction";
import { followChosenTheme } from "./windowTheme";

export interface CitationDestination {
  libraryID: number;
  collectionID?: number;
}

interface DestinationDialog extends Element {
  getButton(name: "accept" | "cancel" | "extra2"): XULButtonElement;
}

interface DestinationLibrary {
  libraryID: number;
  name: string;
}

interface DestinationCollection {
  collectionID: number;
  path: string;
}

interface CollectionInput {
  name: string;
  libraryID: number;
  parentCollectionID: number | null;
}

// Zotero's implementation uses tree-view tokens here, unlike the object type
// in zotero-types. Keep this adaptation local to the native menu boundary.
type CreateTargetMenu = (
  target: _ZoteroTypes.Library.LibraryLike,
  popup: Element,
  selected: string,
  command: (
    event: Event,
    target: _ZoteroTypes.Library.LibraryLike | Zotero.Collection,
  ) => void,
) => Element;

function destinationToken(destination: CitationDestination): string {
  return destination.collectionID === undefined
    ? `L${destination.libraryID}`
    : `C${destination.collectionID}`;
}

function editableLibraries(): DestinationLibrary[] {
  return Zotero.Libraries.getAll()
    .filter((library) => library.libraryType !== "feed" && library.editable)
    .map((library) => ({
      libraryID: library.libraryID,
      name: library.name,
    }));
}

function collectionPath(collection: Zotero.Collection): string {
  const names = [collection.name];
  let parentID = collection.parentID;
  while (parentID) {
    const parent = Zotero.Collections.get(parentID);
    if (!parent) break;
    names.unshift(parent.name);
    parentID = parent.parentID;
  }
  return names.join(" / ");
}

function libraryCollections(libraryID: number): DestinationCollection[] {
  return Zotero.Collections.getByLibrary(libraryID, true)
    .map((collection) => ({
      collectionID: collection.id,
      path: collectionPath(collection),
    }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

// Keep the native chooser owned by the plugin, including cancellation on shutdown.
const destinationWindows = new Map<Window, { owner: Window; cancel(): void }>();

export function waitingForDestination(owner: Window): boolean {
  return [...destinationWindows.values()].some(
    (question) => question.owner === owner,
  );
}

function requestNewCollection(
  owner: Window,
  input: CollectionInput,
): Promise<CollectionInput | undefined> {
  return new Promise((resolve, reject) => {
    // The official child also depends on this helper; an older host can still
    // import using our flat fallback without opening a broken creation dialog.
    if (typeof Zotero.Utilities.Internal.createMenuForTarget !== "function") {
      reject(new Error(getString("citation-destination-create-unavailable")));
      return;
    }
    const url = "chrome://zotero/content/newCollectionDialog.xhtml";
    const io: CollectionInput & { dataOut?: CollectionInput } = { ...input };
    let selectedToken = destinationToken({
      libraryID: input.libraryID,
      collectionID: input.parentCollectionID ?? undefined,
    });
    let settled = false;
    let loaded = false;
    let selectionObserver: MutationObserver | undefined;
    let child: Window;
    try {
      child = owner.openDialog(
        url,
        "",
        "chrome,dialog,centerscreen,resizable=no,dependent=yes",
        io,
      ) as Window;
    } catch (cause) {
      Zotero.logError(cause as Error);
      reject(new Error(getString("citation-destination-create-unavailable")));
      return;
    }
    const finish = (result?: CollectionInput) => {
      if (settled) return;
      settled = true;
      selectionObserver?.disconnect();
      destinationWindows.delete(child);
      owner.removeEventListener("unload", cancel);
      // A valid but stale native parent is still the wrong creation destination.
      if (
        result &&
        (result.libraryID !== input.libraryID ||
          destinationToken({
            libraryID: result.libraryID,
            collectionID: result.parentCollectionID ?? undefined,
          }) !== selectedToken)
      ) {
        reject(new Error(getString("citation-destination-invalid")));
        return;
      }
      resolve(result);
    };
    const cancel = () => {
      finish();
      if (!child.closed) child.close();
    };
    destinationWindows.set(child, { owner, cancel });
    owner.addEventListener("unload", cancel, { once: true });
    child.addEventListener("load", () => {
      loaded = true;
      if (
        child.document.documentURI !== url ||
        !child.document.getElementById("name") ||
        !child.document.getElementById("create-in")
      ) {
        if (!settled) {
          reject(
            new Error(getString("citation-destination-create-unavailable")),
          );
          cancel();
        }
        return;
      }
      const field = child.document.getElementById("create-in")!;
      const select = (event: Event) => {
        if (settled) return;
        const item = event.target as Element;
        // Connected native nested menus can be found by the selector while
        // contains() reports false. Check membership using that same native tree.
        if (
          item !== event.currentTarget ||
          !Array.from(
            field.querySelectorAll("menu[value], menuitem[value]"),
          ).includes(item) ||
          (item.localName !== "menu" && item.localName !== "menuitem") ||
          (event.type === "click" && item.localName !== "menu")
        )
          return;
        const token = item.getAttribute("value");
        if (!token || !/^[LC][1-9]\d*$/.test(token)) return;
        if (event.type === "command" && item.localName === "menu") {
          // Native parent menus handle clicks only. Their own submenu entry
          // already has the official command callback: use it without touching
          // Zotero's private controller or forwarding a descendant as its parent.
          // Connected native menus insert presentation nodes before menupopup.
          const ownEntry = Array.from(
            item.querySelector(":scope > menupopup")?.children ?? [],
          ).find(
            (entry) =>
              entry.localName === "menuitem" &&
              entry.getAttribute("value") === token,
          ) as XULMenuItemElement | undefined;
          if (!ownEntry) {
            reject(
              new Error(getString("citation-destination-create-unavailable")),
            );
            cancel();
            return;
          }
          ownEntry.doCommand();
        }
        selectedToken = token;
        // Keep flat keyboard navigation in sync after a pointer/nested choice.
        // Native callbacks above own the displayed label and returned parent.
        const label = field.getAttribute("label") || "";
        const image = field.getAttribute("image") || "";
        (field as unknown as { selectedItem: Element | null }).selectedItem =
          Array.from(field.firstElementChild?.children ?? []).find(
            (entry) => entry.getAttribute("value") === token,
          ) ?? null;
        field.setAttribute("label", label);
        field.setAttribute("image", image);
        field.setAttribute("value", token);
      };
      // Native submenu commands do not reliably reach the containing menulist.
      // Bind at each target, after its official callback, including menus built
      // by the native onload handler after this window listener has run.
      const bound = new WeakSet<Element>();
      const bind = () => {
        for (const item of field.querySelectorAll(
          "menu[value], menuitem[value]",
        )) {
          if (bound.has(item)) continue;
          bound.add(item);
          item.addEventListener("command", select);
          if (item.localName === "menu") item.addEventListener("click", select);
        }
      };
      selectionObserver = new (
        child as Window & typeof globalThis
      ).MutationObserver(bind);
      selectionObserver.observe(field, { childList: true, subtree: true });
      bind();
    });
    child.addEventListener("unload", () => {
      if (loaded || child.document.documentURI === url) finish(io.dataOut);
    });
  });
}

export function disposeCitationDestinations(): void {
  for (const [window, { cancel }] of destinationWindows) {
    cancel();
    if (!window.closed) window.close();
  }
  destinationWindows.clear();
}

export function parseCitationDestination(
  libraryValue: string,
  collectionValue: string,
  lockedLibraryID?: number,
): CitationDestination {
  const libraryID = Number(libraryValue);
  const collectionID =
    collectionValue === "" ? undefined : Number(collectionValue);
  if (
    !libraryValue.trim() ||
    !Number.isSafeInteger(libraryID) ||
    libraryID <= 0 ||
    (lockedLibraryID !== undefined && libraryID !== lockedLibraryID) ||
    (collectionID !== undefined &&
      (!collectionValue.trim() ||
        !Number.isSafeInteger(collectionID) ||
        collectionID <= 0))
  ) {
    throw new Error(getString("citation-destination-invalid"));
  }
  return { libraryID, collectionID };
}

function validateDestination(destination: CitationDestination): void {
  if (
    !editableLibraries().some(
      (library) => library.libraryID === destination.libraryID,
    )
  ) {
    throw new Error(getString("add-to-zotero-library-unavailable"));
  }
  if (destination.collectionID !== undefined) {
    const collection = Zotero.Collections.get(destination.collectionID);
    if (
      !collection ||
      collection.deleted ||
      collection.libraryID !== destination.libraryID
    ) {
      throw new Error(getString("citation-destination-invalid"));
    }
  }
}

export async function chooseCitationDestination(
  preferredLibraryID?: number,
  lockedLibraryID?: number,
  context?: { window: Window; collectionID?: number },
): Promise<CitationDestination | undefined> {
  const owner = context?.window || Zotero.getMainWindow();
  if (owner.closed) return undefined;
  const libraries = editableLibraries();
  if (!libraries.length) {
    throw new Error(getString("citation-destination-no-editable-library"));
  }
  const initialLibraryID =
    lockedLibraryID ??
    (libraries.some((library) => library.libraryID === preferredLibraryID)
      ? preferredLibraryID!
      : libraries[0].libraryID);
  validateDestination({ libraryID: initialLibraryID });
  const selectedCollection = context?.collectionID
    ? Zotero.Collections.get(context.collectionID) || undefined
    : undefined;
  const initialCollectionID =
    selectedCollection?.libraryID === initialLibraryID &&
    !selectedCollection.deleted
      ? selectedCollection.id
      : undefined;

  return new Promise((resolve, reject) => {
    let settled = false;
    let accepted: CitationDestination | undefined;
    const finish = (destination?: CitationDestination) => {
      if (settled) return;
      settled = true;
      resolve(destination);
    };
    const url = windowAddress("citationDestination");
    // `dependent` declares that this window belongs to the window the user
    // clicked in. Without it the opener is only a JavaScript reference, and
    // closing the chooser can activate the Zotero main window instead of
    // returning to the Citation Center.
    const window = owner.openDialog(
      url,
      "",
      "chrome,dialog,centerscreen,resizable,dependent=yes",
    ) as Window;
    followChosenTheme(window, url);
    const ownerClosed = () => {
      if (!accepted) finish();
      if (!window.closed) window.close();
    };
    owner.addEventListener("unload", ownerClosed, { once: true });
    destinationWindows.set(window, { owner, cancel: () => finish() });
    window.addEventListener("unload", () => {
      if (window.document.documentURI !== url) return;
      destinationWindows.delete(window);
      owner.removeEventListener("unload", ownerClosed);
      finish(accepted);
      if (!owner.closed) {
        const event = owner.document.createEvent("Event");
        event.initEvent("citation-destination-closed", false, false);
        owner.dispatchEvent(event);
      }
    });
    window.addEventListener("load", () => {
      if (window.document.documentURI !== url) return;
      try {
        const document = window.document;
        const dialog = document.getElementById(
          "citationDestinationDialog",
        ) as DestinationDialog;
        registerNativeTypography(dialog);
        const library = document.getElementById(
          "citationDestinationLibrary",
        ) as XULMenuListElement;
        const collection = document.getElementById(
          "citationDestinationCollection",
        ) as XULMenuListElement;
        const error = document.getElementById("citationDestinationError")!;
        const path = document.getElementById("citationDestinationPath")!;
        const create = dialog.getButton("extra2");
        const popup = collection.querySelector(
          "menupopup",
        ) as XULMenuPopupElement;
        let selected: CitationDestination = {
          libraryID: initialLibraryID,
          collectionID: initialCollectionID,
        };
        let busy = false;
        let viewReady = false;
        let draft: CollectionInput | undefined;
        const alive = () => !settled && !window.closed && !owner.closed;
        const controls = () => {
          library.disabled = busy || lockedLibraryID !== undefined;
          collection.disabled = busy;
          create.disabled = busy || !viewReady;
          dialog.getButton("accept").disabled = busy || !viewReady;
        };
        const showError = (cause: unknown, created = false) => {
          if (!alive()) return;
          Zotero.logError(cause as Error);
          const detail = uiActionErrorMessage(cause);
          error.textContent = created
            ? `${getString("citation-destination-created-refresh-failed")} ${detail}`
            : detail;
          error.removeAttribute("hidden");
          window.sizeToContent();
        };
        window.document.title = getString("citation-destination-title");
        document
          .getElementById("citationDestinationLibraryLabel")!
          .setAttribute("value", getString("citation-destination-library"));
        document
          .getElementById("citationDestinationCollectionLabel")!
          .setAttribute("value", getString("citation-destination-collection"));
        dialog.getButton("accept").label = getString(
          "citation-destination-confirm",
        );
        dialog.getButton("cancel").label = getString("action-cancel");
        // Keep native button roles/default acceptance, with Add to Cancel's right.
        dialog.getButton("cancel").after(dialog.getButton("accept"));
        create.label = getString("citation-destination-new");
        for (const entry of libraries)
          library.appendItem(entry.name, String(entry.libraryID));
        library.value = String(initialLibraryID);
        const paintSelection = () => {
          viewReady = false;
          controls();
          validateDestination(selected);
          const currentLibrary = Zotero.Libraries.get(selected.libraryID);
          const target =
            selected.collectionID === undefined
              ? Zotero.Libraries.get(selected.libraryID)
              : Zotero.Collections.get(selected.collectionID);
          if (!currentLibrary || !target)
            throw new Error(getString("citation-destination-invalid"));
          const label =
            selected.collectionID === undefined
              ? getString("citation-destination-library-root")
              : target.name;
          // Rebind native flat-list keyboard state after menu replacement. A
          // nested destination still belongs to our explicit selection state.
          (
            collection as unknown as { selectedItem: Element | null }
          ).selectedItem =
            Array.from(popup.children).find(
              (item) =>
                item.getAttribute("value") === destinationToken(selected),
            ) ?? null;
          collection.setAttribute("label", label);
          collection.setAttribute("value", destinationToken(selected));
          collection.setAttribute("image", target.treeViewImage);
          const fullPath =
            selected.collectionID === undefined
              ? currentLibrary.name
              : `${currentLibrary.name} / ${collectionPath(target as Zotero.Collection)}`;
          path.textContent = fullPath;
          path.setAttribute("title", fullPath);
          collection.setAttribute("aria-label", fullPath);
          for (const item of popup.querySelectorAll("menuitem")) {
            if (item.getAttribute("value") === destinationToken(selected)) {
              item.setAttribute("type", "checkbox");
              item.setAttribute("checked", "true");
            } else {
              item.removeAttribute("type");
              item.removeAttribute("checked");
            }
          }
          viewReady = true;
          controls();
        };
        const updateCollections = () => {
          viewReady = false;
          controls();
          const libraryID = selected.libraryID;
          validateDestination({ libraryID });
          const currentLibrary = Zotero.Libraries.get(libraryID);
          if (!currentLibrary)
            throw new Error(getString("citation-destination-invalid"));
          const staged = document.createXULElement("menupopup");
          const select = (
            event: Event,
            target: _ZoteroTypes.Library.LibraryLike | Zotero.Collection,
          ) => {
            if (!alive() || busy || selected.libraryID !== libraryID) return;
            // Ignore commands from replaced menu contents.
            if (!popup.contains(event.currentTarget as Node)) return;
            try {
              const next: CitationDestination = {
                libraryID: target.libraryID,
                collectionID: target.treeViewID.startsWith("C")
                  ? target.id
                  : undefined,
              };
              validateDestination(next);
              if (next.libraryID !== libraryID)
                throw new Error(getString("citation-destination-invalid"));
              if (destinationToken(next) !== destinationToken(selected))
                draft = undefined;
              selected = next;
              paintSelection();
              error.setAttribute("hidden", "true");
              popup.hidePopup();
            } catch (cause) {
              viewReady = false;
              controls();
              showError(cause);
            }
          };
          const internal = Zotero.Utilities.Internal;
          const builder = (
            internal as unknown as { createMenuForTarget?: CreateTargetMenu }
          ).createMenuForTarget;
          if (typeof builder === "function") {
            const root = builder.call(
              internal,
              currentLibrary,
              staged,
              destinationToken(selected),
              select,
            );
            // Show this library's root and immediate children, just as Zotero's
            // new-collection dialog does; preserve every deeper submenu.
            if (
              root.localName === "menu" &&
              root.firstElementChild?.localName === "menupopup"
            ) {
              root.replaceWith(...Array.from(root.firstElementChild.children));
            }
            // Zotero's helper handles pointer clicks on parent menus, but
            // closed-list keyboard navigation dispatches command via doCommand().
            // Route only the menu's own command, never a bubbling child's command.
            for (const menu of staged.querySelectorAll("menu[value]")) {
              const token = menu.getAttribute("value")!;
              if (!token.startsWith("C")) continue;
              const target = Zotero.Collections.get(Number(token.slice(1)));
              if (!target) continue;
              menu.addEventListener("command", (event: Event) => {
                if (event.target === menu) select(event, target);
              });
            }
          } else {
            // Older hosts without Zotero's helper retain the original flat chooser.
            const append = (
              label: string,
              target: _ZoteroTypes.Library.LibraryLike | Zotero.Collection,
            ) => {
              const item = document.createXULElement("menuitem");
              item.setAttribute("label", label);
              item.setAttribute("value", target.treeViewID);
              item.addEventListener("command", (event: Event) =>
                select(event, target),
              );
              staged.append(item);
            };
            append(
              getString("citation-destination-library-root"),
              currentLibrary,
            );
            for (const entry of libraryCollections(libraryID)) {
              const entryCollection = Zotero.Collections.get(
                entry.collectionID,
              );
              if (entryCollection && !entryCollection.deleted)
                append(entry.path, entryCollection);
            }
          }
          popup.replaceChildren(...Array.from(staged.children));
          paintSelection();
          error.setAttribute("hidden", "true");
        };
        popup.addEventListener("popupshowing", (event: Event) => {
          if (event.target !== popup || busy || !alive()) return;
          try {
            updateCollections();
          } catch (cause) {
            showError(cause);
          }
        });
        // Gecko may allow menus to overlap OS bars. Constrain every popup,
        // including submenus, to this window's current screen work area. Keep
        // native flipping/scrolling; do not cap only the root list's height.
        // https://searchfox.org/mozilla-central/source/layout/xul/nsMenuPopupFrame.cpp
        document.addEventListener("popupshowing", (event: Event) => {
          const target = event.target as XULMenuPopupElement;
          if (target.localName !== "menupopup" || !alive()) return;
          const screen = window.screen;
          const inset = 8;
          target.setConstraintRect(
            new (window as Window & typeof globalThis).DOMRect(
              screen.availLeft + inset,
              screen.availTop + inset,
              Math.max(1, screen.availWidth - inset * 2),
              Math.max(1, screen.availHeight - inset * 2),
            ),
          );
        });
        library.addEventListener("command", () => {
          if (busy || !alive()) return;
          viewReady = false;
          controls();
          try {
            selected = parseCitationDestination(
              library.value,
              "",
              lockedLibraryID,
            );
            draft = undefined;
            updateCollections();
          } catch (cause) {
            showError(cause);
          }
        });
        create.addEventListener("command", () => {
          if (busy || !viewReady || !alive()) return;
          busy = true;
          controls();
          void (async () => {
            let created = false;
            try {
              validateDestination(selected);
              const siblings =
                selected.collectionID === undefined
                  ? Zotero.Collections.getByLibrary(selected.libraryID)
                  : Zotero.Collections.getByParent(selected.collectionID);
              const prefix = Zotero.getString("pane.collections.untitled");
              const input = draft || {
                name: Zotero.Utilities.Internal.getNextName(
                  prefix,
                  siblings
                    .map((entry) => entry.name)
                    .filter((name) => name.startsWith(prefix)),
                ),
                libraryID: selected.libraryID,
                parentCollectionID: selected.collectionID ?? null,
              };
              const result = await requestNewCollection(window, input);
              if (!result || !alive()) return;
              draft = result;
              const parent = parseCitationDestination(
                String(result.libraryID),
                result.parentCollectionID === null
                  ? ""
                  : String(result.parentCollectionID),
                selected.libraryID,
              );
              validateDestination(parent);
              const next = new Zotero.Collection({
                libraryID: parent.libraryID,
                ...(parent.collectionID === undefined
                  ? {}
                  : { parentID: parent.collectionID }),
                name: result.name || input.name,
              });
              // Once saveTx starts, let its transaction settle. Cancellation can
              // stop follow-up UI/import, never undo a successfully created collection.
              await next.saveTx();
              created = true;
              draft = undefined;
              selected = { libraryID: next.libraryID, collectionID: next.id };
              if (!alive()) return;
              updateCollections();
            } catch (cause) {
              if (created) viewReady = false;
              showError(cause, created);
            } finally {
              busy = false;
              if (alive()) controls();
            }
          })();
        });
        document.addEventListener("dialogaccept", (event: Event) => {
          try {
            if (!alive() || busy || !viewReady || !library.selectedItem) {
              throw new Error(getString("citation-destination-invalid"));
            }
            if (
              Number(library.value) !== selected.libraryID ||
              collection.value !== destinationToken(selected) ||
              (lockedLibraryID !== undefined &&
                selected.libraryID !== lockedLibraryID)
            ) {
              throw new Error(getString("citation-destination-invalid"));
            }
            paintSelection();
            accepted = { ...selected };
          } catch (cause) {
            event.preventDefault();
            showError(cause);
          }
        });
        document.addEventListener("dialogcancel", () => finish());
        updateCollections();
        window.sizeToContent();
        (library.disabled ? collection : library).focus();
        document.documentElement!.setAttribute(
          "data-destination-ready",
          "true",
        );
        const ready = document.createEvent("Event");
        ready.initEvent("citation-destination-ready", false, false);
        document.dispatchEvent(ready);
      } catch (cause) {
        settled = true;
        reject(cause);
        window.close();
      }
    });
  });
}

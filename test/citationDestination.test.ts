import { assert } from "chai";
import {
  chooseCitationDestination,
  disposeCitationDestinations,
  parseCitationDestination,
} from "../src/modules/citationDestination";

async function openChooser(owner?: Window, locked = false) {
  const loaded = new Promise<Window>((resolve) => {
    const observer = {
      observe(subject: unknown, topic: string) {
        if (topic !== "domwindowopened") return;
        const window = subject as Window;
        window.addEventListener(
          "load",
          () => {
            if (
              window.document.documentElement?.getAttribute("windowtype") !==
              "citationtracker:destination"
            )
              return;
            Services.ww.unregisterNotification(observer);
            if (
              window.document.documentElement.hasAttribute(
                "data-destination-ready",
              )
            )
              resolve(window);
            else
              window.document.addEventListener(
                "citation-destination-ready",
                () => resolve(window),
                { once: true },
              );
          },
          { once: true },
        );
      },
    };
    Services.ww.registerNotification(observer);
  });
  const result = chooseCitationDestination(
    Zotero.Libraries.userLibraryID,
    locked ? Zotero.Libraries.userLibraryID : undefined,
    owner ? { window: owner } : undefined,
  ).catch((cause) => {
    assert.equal(String(cause), "chooser initialization succeeds");
    throw cause;
  });
  const window = await Promise.race([
    loaded,
    result.then(() => {
      throw new Error("Chooser closed before its window loaded");
    }),
  ]).catch((cause) => {
    assert.equal(String(cause), "native chooser window loads");
    throw cause;
  });
  return { window, result };
}

function newButton(window: Window): XULButtonElement {
  return (
    window.document.getElementById("citationDestinationDialog") as Element & {
      getButton(name: string): XULButtonElement;
    }
  ).getButton("extra2");
}

function command(window: Window, element: Element): void {
  const event = window.document.createEvent("Event");
  event.initEvent("command", true, true);
  element.dispatchEvent(event);
}

function choose(window: Window, token: string): void {
  const item = window.document.querySelector(
    `#citationDestinationCollection menuitem[value="${token}"]`,
  );
  assert.exists(item);
  command(window, item!);
}

function accept(window: Window): void {
  (
    window.document.getElementById("citationDestinationDialog") as Element & {
      acceptDialog(): void;
    }
  ).acceptDialog();
}

async function until(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.isTrue(predicate(), "chooser operation settled");
}

async function newCollectionDialog(owner: Window): Promise<Window> {
  const opened = new Promise<Window>((resolve) => {
    const observer = {
      observe(subject: unknown, topic: string) {
        if (topic !== "domwindowopened") return;
        const child = subject as Window;
        child.addEventListener(
          "load",
          () => {
            if (
              !child.document.documentURI.endsWith("/newCollectionDialog.xhtml")
            )
              return;
            Services.ww.unregisterNotification(observer);
            // The window watcher installs this listener before Zotero's inline
            // onload handler. Let native initialization finish before accepting.
            child.setTimeout(() => resolve(child), 0);
          },
          { once: true },
        );
      },
    };
    Services.ww.registerNotification(observer);
  });
  command(owner, newButton(owner)!);
  return opened;
}

function confirmCollection(child: Window, name: string): void {
  (child.document.getElementById("name") as HTMLInputElement).value = name;
  (
    child.document.querySelector("dialog") as unknown as Element & {
      acceptDialog(): void;
    }
  ).acceptDialog();
}

describe("Citation destination native dialog", function () {
  this.timeout(10000);

  const globals = globalThis as typeof globalThis & { addon?: unknown };
  let previousAddon: unknown;

  before(function () {
    previousAddon = globals.addon;
    globals.addon = (
      Zotero as unknown as { CitationTracker: unknown }
    ).CitationTracker;
  });

  after(function () {
    if (previousAddon === undefined) delete globals.addon;
    else globals.addon = previousAddon;
  });

  afterEach(function () {
    disposeCitationDestinations();
  });

  it("owns the chooser from its source window and cancels when that source closes", async function () {
    const parent = await openChooser();
    const child = await openChooser(parent.window);
    assert.strictEqual(child.window.opener, parent.window);
    parent.window.close();
    assert.isUndefined(await child.result);
    assert.isUndefined(await parent.result);
  });

  it("rejects empty, malformed and unlocked library identities", function () {
    for (const value of ["", " ", "0", "NaN", "1.5", "-1"]) {
      assert.throws(() => parseCitationDestination(value, ""));
    }
    assert.throws(() => parseCitationDestination("1", "0"));
    assert.throws(() => parseCitationDestination("1", " "));
    assert.throws(() => parseCitationDestination("1", "", 2));
    assert.deepEqual(parseCitationDestination("1", ""), {
      libraryID: 1,
      collectionID: undefined,
    });
  });

  it("opens a real native popup populated with the library root", async function () {
    const { window, result } = await openChooser();
    const collection = window.document.getElementById(
      "citationDestinationCollection",
    ) as XULMenuListElement;
    assert.equal(collection.localName, "menulist");
    assert.isFunction(collection.appendItem);
    assert.isAtLeast(collection.itemCount, 1);
    const popup = collection.querySelector("menupopup") as XULMenuPopupElement;
    // popupshown is the native opening contract. XUL's state getter differs
    // across platforms and can still say closed inside this event on Linux.
    const shown = new Promise<Event>((resolve) =>
      popup.addEventListener("popupshown", resolve, { once: true }),
    );
    popup.openPopup(collection, "after_start", 0, 0, false, false);
    const event = await shown;
    assert.strictEqual(event.target, popup);
    assert.isTrue(event.isTrusted);
    popup.hidePopup();
    window.close();
    assert.isUndefined(await result);
  });

  it("keeps invalid submissions open and cancels on disposal", async function () {
    const { window, result } = await openChooser();
    const library = window.document.getElementById(
      "citationDestinationLibrary",
    ) as XULMenuListElement;
    library.selectedIndex = -1;
    const event = window.document.createEvent("Event");
    event.initEvent("dialogaccept", true, true);
    window.document.dispatchEvent(event);
    assert.isTrue(event.defaultPrevented);
    assert.isFalse(window.closed);
    assert.isFalse(
      window.document
        .getElementById("citationDestinationError")!
        .hasAttribute("hidden"),
    );
    disposeCitationDestinations();
    assert.isUndefined(await result);
  });

  it("aligns the destination fields and places New Collection in the native bottom button row", async function () {
    const { window } = await openChooser();
    const document = window.document;
    const dialog = document.getElementById(
      "citationDestinationDialog",
    ) as Element & {
      getButton(name: string): XULButtonElement;
    };
    const library = document
      .getElementById("citationDestinationLibrary")!
      .getBoundingClientRect();
    for (const id of [
      "citationDestinationLibraryLabel",
      "citationDestinationCollectionLabel",
      "citationDestinationCollection",
      "citationDestinationPath",
    ]) {
      assert.closeTo(
        document.getElementById(id)!.getBoundingClientRect().left,
        library.left,
        1,
        id,
      );
    }
    assert.closeTo(
      document
        .getElementById("citationDestinationCollection")!
        .getBoundingClientRect().width,
      library.width,
      1,
    );
    const create = newButton(window).getBoundingClientRect();
    const add = dialog.getButton("accept").getBoundingClientRect();
    const cancel = dialog.getButton("cancel").getBoundingClientRect();
    assert.closeTo(create.y, add.y, 1);
    assert.closeTo(create.y, cancel.y, 1);
    assert.isBelow(cancel.right, add.left);
    assert.isBelow(create.right, Math.min(add.left, cancel.left));
    assert.isAbove(
      create.top,
      document
        .getElementById("citationDestinationPath")!
        .getBoundingClientRect().bottom,
    );
  });

  it("applies screen work-area constraints to library, root and nested popups", async function () {
    const { window } = await openChooser();
    const document = window.document;
    const root = document.querySelector(
      "#citationDestinationCollection > menupopup",
    ) as XULMenuPopupElement;
    const library = document.querySelector(
      "#citationDestinationLibrary > menupopup",
    ) as XULMenuPopupElement;
    const expected = window.screen;
    const check = (popup: XULMenuPopupElement) => {
      const original = popup.setConstraintRect;
      const received: DOMRectReadOnly[] = [];
      popup.setConstraintRect = (rect) => {
        received.push(rect);
        original.call(popup, rect);
      };
      try {
        const event = document.createEvent("Event");
        event.initEvent("popupshowing", true, true);
        popup.dispatchEvent(event);
        assert.lengthOf(
          received,
          1,
          "one constraint for the actual popup target",
        );
        const rect = received[0];
        assert.isAbove(rect.width, 0);
        assert.isAbove(rect.height, 0);
        assert.isAbove(rect.left, expected.availLeft);
        assert.isAbove(rect.top, expected.availTop);
        assert.isBelow(rect.right, expected.availLeft + expected.availWidth);
        assert.isBelow(rect.bottom, expected.availTop + expected.availHeight);
        return [rect.x, rect.y, rect.width, rect.height];
      } finally {
        popup.setConstraintRect = original;
      }
    };
    const rootRect = check(root);
    assert.deepEqual(check(library), rootRect);
    let ancestor: Element = root;
    for (let depth = 0; depth < 2; depth++) {
      const menu = document.createXULElement("menu");
      const popup = document.createXULElement(
        "menupopup",
      ) as XULMenuPopupElement;
      menu.append(popup);
      ancestor.append(menu);
      assert.deepEqual(check(popup), rootRect, `nested level ${depth + 1}`);
      ancestor = popup;
    }
  });

  it("keeps long root and nested menus inside the Windows screen work area and scrolls to their last entries", async function () {
    // Linux CI emits popupshown with no open native widget, then cannot open
    // the submenu. DOM layout alone cannot establish real screen placement.
    // Retain cross-platform constraint/selection tests above; actual geometry
    // on other desktops remains explicit manual acceptance, never a silent pass.
    if (!Zotero.isWin) this.skip();
    const internal = Zotero.Utilities.Internal;
    const builder = internal.createMenuForTarget;
    try {
      // Synthetic menu contents exercise real native geometry without creating
      // hundreds of collections or touching the user's library.
      internal.createMenuForTarget = (_target, staged) => {
        const document = staged.ownerDocument!;
        const root = document.createXULElement("menu");
        const rootPopup = document.createXULElement("menupopup");
        root.append(rootPopup);
        const branch = document.createXULElement("menu");
        branch.setAttribute("label", "Nested geometry fixture");
        branch.id = "geometry-branch";
        const nested = document.createXULElement("menupopup");
        branch.append(nested);
        rootPopup.append(branch);
        for (let index = 0; index < 120; index++) {
          for (const popup of [rootPopup, nested]) {
            const item = document.createXULElement("menuitem");
            item.setAttribute("label", `Geometry entry ${index}`);
            popup.append(item);
          }
        }
        staged.append(root);
        return root as ReturnType<typeof builder>;
      };
      const { window } = await openChooser();
      const screen = window.screen;
      window.moveTo(
        screen.availLeft + 20,
        screen.availTop + screen.availHeight - window.outerHeight - 20,
      );
      const collection = window.document.getElementById(
        "citationDestinationCollection",
      )!;
      const root = collection.querySelector("menupopup") as XULMenuPopupElement;
      const show = (
        popup: XULMenuPopupElement,
        anchor: Element,
        position: string,
      ) =>
        new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(() => {
            popup.removeEventListener("popupshown", shown);
            reject(new Error(`Popup did not open: ${position}`));
          }, 2000);
          const shown = (event: Event) => {
            if (event.target !== popup) return;
            window.clearTimeout(timer);
            popup.removeEventListener("popupshown", shown);
            resolve();
          };
          popup.addEventListener("popupshown", shown);
          popup.openPopup(anchor, position, 0, 0, false, false);
        });
      const checkBounds = (popup: XULMenuPopupElement) => {
        const outer = popup.getOuterScreenRect();
        // The shadow lies within the popup's window, around the menu.
        const shadow = parseFloat(
          window
            .getComputedStyle(popup)!
            .getPropertyValue("--panel-shadow-margin"),
        );
        const rect = new window.DOMRect(
          outer.x + shadow,
          outer.y + shadow,
          outer.width - 2 * shadow,
          outer.height - 2 * shadow,
        );
        assert.isAbove(rect.height, 0);
        const context = `${popup === root ? "root" : "nested"} screen=${screen.availLeft},${screen.availTop},${screen.availWidth},${screen.availHeight} popup=${rect.x},${rect.y},${rect.width},${rect.height}`;
        assert.isAtLeast(rect.top, screen.availTop + 7, context);
        assert.isAtMost(
          rect.bottom,
          screen.availTop + screen.availHeight - 7,
          context,
        );
        assert.isAtLeast(rect.left, screen.availLeft + 7, context);
        assert.isAtMost(
          rect.right,
          screen.availLeft + screen.availWidth - 7,
          context,
        );
      };
      const checkLastEntry = async (popup: XULMenuPopupElement) => {
        const last = popup.lastElementChild!;
        // Exercise the native arrow/wheel scroll container. DOM scrollIntoView
        // also scrolls outer ancestors and is not how these menus are browsed.
        const scroll = popup.shadowRoot!.querySelector(
          "arrowscrollbox",
        ) as Element & {
          scrollByPixels(pixels: number, instant: boolean): void;
        };
        scroll.scrollByPixels(100000, true);
        await until(
          () =>
            last.getBoundingClientRect().bottom <=
            popup.getBoundingClientRect().bottom,
        );
        const bounds = popup.getBoundingClientRect();
        const entry = last.getBoundingClientRect();
        assert.isAtLeast(entry.top, bounds.top, "last entry top");
        assert.isAtMost(entry.bottom, bounds.bottom, "last entry bottom");
      };
      await show(root, collection, "after_start");
      checkBounds(root);
      const branch = window.document.getElementById("geometry-branch")!;
      const nested = branch.querySelector("menupopup") as XULMenuPopupElement;
      await show(nested, branch, "end_before");
      checkBounds(nested);
      await checkLastEntry(nested);
      nested.hidePopup();
      await checkLastEntry(root);
      root.hidePopup();
    } finally {
      internal.createMenuForTarget = builder;
      disposeCitationDestinations();
    }
  });

  it("returns the selected library root through native acceptance", async function () {
    const { window, result } = await openChooser();
    choose(window, `L${Zotero.Libraries.userLibraryID}`);
    const dialog = window.document.getElementById(
      "citationDestinationDialog",
    ) as Element & { acceptDialog(): void };
    dialog.acceptDialog();
    assert.deepEqual(await result, {
      libraryID: Zotero.Libraries.userLibraryID,
      collectionID: undefined,
    });
  });

  it("rebuilds collection choices and accepts a native menu selection", async function () {
    const fixture = new Zotero.Collection();
    (fixture as { libraryID: number }).libraryID =
      Zotero.Libraries.userLibraryID;
    fixture.name = "Citation destination test";
    await fixture.saveTx();
    try {
      const { window, result } = await openChooser();
      const document = window.document;
      const collection = document.getElementById(
        "citationDestinationCollection",
      ) as XULMenuListElement;
      const library = document.getElementById(
        "citationDestinationLibrary",
      ) as XULMenuListElement;
      const chooseCollection = () => {
        const item = collection.querySelector(
          `menuitem[value="C${fixture.id}"]`,
        )!;
        assert.exists(item);
        const command = document.createEvent("Event");
        command.initEvent("command", true, true);
        item.dispatchEvent(command);
        assert.equal(collection.getAttribute("value"), `C${fixture.id}`);
      };
      chooseCollection();
      const command = document.createEvent("Event");
      command.initEvent("command", true, true);
      library.dispatchEvent(command);
      assert.equal(collection.getAttribute("value"), `L${fixture.libraryID}`);
      chooseCollection();
      const dialog = document.getElementById(
        "citationDestinationDialog",
      ) as Element & { acceptDialog(): void };
      dialog.acceptDialog();
      assert.deepEqual(await result, {
        libraryID: fixture.libraryID,
        collectionID: fixture.id,
      });
    } finally {
      disposeCitationDestinations();
      await fixture.eraseTx();
    }
  });

  it("keeps nested collections hierarchical and accepts a parent with children", async function () {
    const parent = new Zotero.Collection({
      name: "Destination parent",
      libraryID: Zotero.Libraries.userLibraryID,
    });
    await parent.saveTx();
    const child = new Zotero.Collection({
      name: "Destination child",
      parentID: parent.id,
      libraryID: parent.libraryID,
    });
    await child.saveTx();
    try {
      const { window, result } = await openChooser(undefined, true);
      const parentMenu = window.document.querySelector(
        `menu[value="C${parent.id}"]`,
      )!;
      assert.exists(parentMenu);
      assert.exists(parentMenu.querySelector(`menuitem[value="C${child.id}"]`));
      choose(window, `C${child.id}`);
      assert.include(
        window.document.getElementById("citationDestinationPath")!.textContent!,
        "Destination parent / Destination child",
      );
      // Clicking the parent menu itself selects the parent, not its first child.
      const click = window.document.createEvent("MouseEvent");
      click.initEvent("click", true, true);
      parentMenu.dispatchEvent(click);
      accept(window);
      assert.deepEqual(await result, {
        libraryID: parent.libraryID,
        collectionID: parent.id,
      });
    } finally {
      disposeCitationDestinations();
      await parent.eraseTx();
    }
  });

  it("falls back to the flat native chooser when the hierarchical helper is absent", async function () {
    const internal = Zotero.Utilities.Internal;
    const previous = internal.createMenuForTarget;
    try {
      (
        internal as unknown as { createMenuForTarget?: unknown }
      ).createMenuForTarget = undefined;
      const { window, result } = await openChooser();
      command(window, newButton(window)!);
      await until(
        () =>
          !window.document
            .getElementById("citationDestinationError")!
            .hasAttribute("hidden"),
      );
      assert.isFalse((newButton(window) as XULButtonElement).disabled);
      choose(window, `L${Zotero.Libraries.userLibraryID}`);
      accept(window);
      assert.deepEqual(await result, {
        libraryID: Zotero.Libraries.userLibraryID,
        collectionID: undefined,
      });
    } finally {
      internal.createMenuForTarget = previous;
    }
  });

  it("refreshes renamed paths and rejects a deleted selected collection", async function () {
    const fixture = new Zotero.Collection({
      name: "Before rename",
      libraryID: Zotero.Libraries.userLibraryID,
    });
    await fixture.saveTx();
    try {
      const { window, result } = await openChooser();
      choose(window, `C${fixture.id}`);
      fixture.name = "After rename";
      await fixture.saveTx();
      const popup = window.document.querySelector(
        "#citationDestinationCollection > menupopup",
      )!;
      const showing = window.document.createEvent("Event");
      showing.initEvent("popupshowing", true, true);
      popup.dispatchEvent(showing);
      assert.include(
        window.document.getElementById("citationDestinationPath")!.textContent!,
        "After rename",
      );
      await fixture.eraseTx();
      accept(window);
      assert.isFalse(window.closed);
      assert.isFalse(
        window.document
          .getElementById("citationDestinationError")!
          .hasAttribute("hidden"),
      );
      // Reopening builds a valid menu even when the previous selection disappeared.
      popup.dispatchEvent(showing);
      choose(window, `L${Zotero.Libraries.userLibraryID}`);
      accept(window);
      assert.deepEqual(await result, {
        libraryID: Zotero.Libraries.userLibraryID,
        collectionID: undefined,
      });
    } finally {
      disposeCitationDestinations();
      if (Zotero.Collections.get(fixture.id)) await fixture.eraseTx();
    }
  });

  it("distinguishes duplicate names, ignores replaced callbacks and follows a moved target", async function () {
    const libraryID = Zotero.Libraries.userLibraryID;
    const left = new Zotero.Collection({ libraryID, name: "Left parent" });
    const right = new Zotero.Collection({ libraryID, name: "Right parent" });
    await left.saveTx();
    await right.saveTx();
    const first = new Zotero.Collection({
      libraryID,
      parentID: left.id,
      name: "Same name",
    });
    const second = new Zotero.Collection({
      libraryID,
      parentID: right.id,
      name: "Same name",
    });
    await first.saveTx();
    await second.saveTx();
    try {
      const { window, result } = await openChooser();
      const stale = window.document.querySelector(
        `menuitem[value="C${first.id}"]`,
      )!;
      choose(window, `C${second.id}`);
      const path = window.document.getElementById("citationDestinationPath")!;
      assert.include(path.textContent!, "Right parent / Same name");
      second.parentID = left.id;
      await second.saveTx();
      const popup = window.document.querySelector(
        "#citationDestinationCollection > menupopup",
      )!;
      const event = window.document.createEvent("Event");
      event.initEvent("popupshowing", true, true);
      popup.dispatchEvent(event);
      assert.include(path.textContent!, "Left parent / Same name");
      command(window, stale);
      accept(window);
      assert.equal((await result)?.collectionID, second.id);
    } finally {
      disposeCitationDestinations();
      await left.eraseTx();
      await right.eraseTx();
    }
  });

  it("creates through the official dialog, selects the new collection and permits a child creation", async function () {
    const { window, result } = await openChooser(undefined, true);
    let parentID: number | undefined;
    try {
      const child = await newCollectionDialog(window);
      assert.strictEqual(child.opener, window);
      assert.isTrue((newButton(window) as XULButtonElement).disabled);
      confirmCollection(child, "Native created parent");
      await until(() => !(newButton(window) as XULButtonElement).disabled);
      const selector = window.document.getElementById(
        "citationDestinationCollection",
      )!;
      parentID = Number(selector.getAttribute("value")!.slice(1));
      assert.isAbove(parentID, 0);
      const parent = Zotero.Collections.get(parentID);
      if (!parent) throw new Error("Created parent missing");
      assert.equal(parent.name, "Native created parent");
      assert.isFalse(
        window.closed,
        "creating does not import/accept the outer dialog",
      );
      const nextChild = await newCollectionDialog(window);
      confirmCollection(nextChild, "Native created child");
      await until(() => !(newButton(window) as XULButtonElement).disabled);
      const childID = Number(selector.getAttribute("value")!.slice(1));
      const createdChild = Zotero.Collections.get(childID);
      if (!createdChild) throw new Error("Created child missing");
      assert.equal(createdChild.parentID, parentID);
      accept(window);
      assert.deepEqual(await result, {
        libraryID: Zotero.Libraries.userLibraryID,
        collectionID: childID,
      });
    } finally {
      disposeCitationDestinations();
      const parent = parentID && Zotero.Collections.get(parentID);
      if (parent) await parent.eraseTx();
    }
  });

  it("cancels a child with its owner without creating or accepting", async function () {
    const { window, result } = await openChooser();
    const child = await newCollectionDialog(window);
    window.close();
    assert.isUndefined(await result);
    await until(() => child.closed);
  });

  it("preserves selection on child cancellation and rejects duplicate actions while busy", async function () {
    const { window, result } = await openChooser();
    const child = await newCollectionDialog(window);
    command(window, newButton(window)!);
    accept(window);
    assert.isFalse(window.closed);
    child.close();
    await until(() => !(newButton(window) as XULButtonElement).disabled);
    choose(window, `L${Zotero.Libraries.userLibraryID}`);
    accept(window);
    assert.deepEqual(await result, {
      libraryID: Zotero.Libraries.userLibraryID,
      collectionID: undefined,
    });
  });

  it("retains a failed creation draft for deliberate retry without changing destination", async function () {
    const { window, result } = await openChooser();
    const save = Zotero.Collection.prototype.saveTx;
    let createdID: number | undefined;
    try {
      const child = await newCollectionDialog(window);
      Zotero.Collection.prototype.saveTx = async () => {
        throw new Error("fixture save failure");
      };
      confirmCollection(child, "Retry this name");
      const error = window.document.getElementById("citationDestinationError")!;
      await until(() => !error.hasAttribute("hidden"));
      assert.equal(
        window.document
          .getElementById("citationDestinationCollection")!
          .getAttribute("value"),
        `L${Zotero.Libraries.userLibraryID}`,
      );
      Zotero.Collection.prototype.saveTx = save;
      const retry = await newCollectionDialog(window);
      assert.equal(
        (retry.document.getElementById("name") as HTMLInputElement).value,
        "Retry this name",
      );
      confirmCollection(retry, "Retry this name");
      await until(() => !(newButton(window) as XULButtonElement).disabled);
      createdID = Number(
        window.document
          .getElementById("citationDestinationCollection")!
          .getAttribute("value")!
          .slice(1),
      );
      assert.isOk(Zotero.Collections.get(createdID));
      accept(window);
      assert.equal((await result)?.collectionID, createdID);
    } finally {
      Zotero.Collection.prototype.saveTx = save;
      disposeCitationDestinations();
      const created = createdID && Zotero.Collections.get(createdID);
      if (created) await created.eraseTx();
    }
  });

  it("lets an admitted save finish after owner closure without accepting import", async function () {
    const { window, result } = await openChooser();
    const save = Zotero.Collection.prototype.saveTx;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let created: Zotero.Collection | undefined;
    let started = false;
    let completed = false;
    try {
      const child = await newCollectionDialog(window);
      Zotero.Collection.prototype.saveTx = async function (
        this: Zotero.Collection,
      ) {
        started = true;
        await gate;
        const id = await save.call(this);
        created = Zotero.Collections.get(this.id) || undefined;
        completed = true;
        return id;
      };
      confirmCollection(child, "Created while closing");
      await until(() => started);
      window.close();
      assert.isUndefined(await result);
      release();
      await until(() => completed);
      assert.isOk(Zotero.Collections.get(created!.id));
    } finally {
      release();
      Zotero.Collection.prototype.saveTx = save;
      disposeCitationDestinations();
      if (started) await until(() => completed);
      if (created) await created.eraseTx();
    }
  });

  it("does not repeat a committed creation after menu-refresh failure", async function () {
    const { window, result } = await openChooser();
    const internal = Zotero.Utilities.Internal;
    const builder = internal.createMenuForTarget;
    const before = new Set(
      Zotero.Collections.getByLibrary(Zotero.Libraries.userLibraryID, true).map(
        (entry) => entry.id,
      ),
    );
    let created: Zotero.Collection[] = [];
    try {
      const child = await newCollectionDialog(window);
      internal.createMenuForTarget = () => {
        throw new Error("fixture refresh failure");
      };
      confirmCollection(child, "Created before refresh failure");
      const error = window.document.getElementById("citationDestinationError")!;
      await until(() => !error.hasAttribute("hidden"));
      created = Zotero.Collections.getByLibrary(
        Zotero.Libraries.userLibraryID,
        true,
      ).filter((entry) => !before.has(entry.id));
      assert.lengthOf(created, 1);
      assert.isTrue((newButton(window) as XULButtonElement).disabled);
      internal.createMenuForTarget = builder;
      const popup = window.document.querySelector(
        "#citationDestinationCollection > menupopup",
      )!;
      const showing = window.document.createEvent("Event");
      showing.initEvent("popupshowing", true, true);
      popup.dispatchEvent(showing);
      accept(window);
      assert.equal((await result)?.collectionID, created[0].id);
      assert.lengthOf(
        Zotero.Collections.getByLibrary(
          Zotero.Libraries.userLibraryID,
          true,
        ).filter((entry) => !before.has(entry.id)),
        1,
      );
    } finally {
      internal.createMenuForTarget = builder;
      disposeCitationDestinations();
      for (const entry of created) await entry.eraseTx();
    }
  });

  it("preserves a native-realm save error message", async function () {
    const { window } = await openChooser();
    const save = Zotero.Collection.prototype.saveTx;
    try {
      const child = await newCollectionDialog(window);
      const nativeError = new (window as Window & typeof globalThis).Error(
        "review-native-save-failure",
      );
      Zotero.Collection.prototype.saveTx = async () => {
        throw nativeError;
      };
      confirmCollection(child, "No collection should be saved");
      const error = window.document.getElementById("citationDestinationError")!;
      await until(() => !error.hasAttribute("hidden"));
      assert.include(error.textContent!, "review-native-save-failure");
    } finally {
      Zotero.Collection.prototype.saveTx = save;
    }
  });

  it("accepts the parent selected by a native keyboard command", async function () {
    const parent = new Zotero.Collection({
      libraryID: Zotero.Libraries.userLibraryID,
      name: "Keyboard review parent",
    });
    await parent.saveTx();
    const child = new Zotero.Collection({
      libraryID: parent.libraryID,
      parentID: parent.id,
      name: "Keyboard review child",
    });
    await child.saveTx();
    try {
      const { window, result } = await openChooser();
      choose(window, `L${parent.libraryID}`);
      const menu = window.document.querySelector(
        `menu[value="C${parent.id}"]`,
      ) as XULElement;
      // menulist.js invokes activeChild.doCommand() for closed-list arrow/type
      // navigation; unlike a pointer click this dispatches a command event.
      menu.doCommand();
      assert.equal(
        window.document
          .getElementById("citationDestinationCollection")!
          .getAttribute("value"),
        `C${parent.id}`,
        "native selector visibly changes",
      );
      accept(window);
      const destination = await result;
      assert.isOk(destination, "acceptance returns a destination");
      assert.equal(destination!.libraryID, parent.libraryID);
      assert.equal(
        destination!.collectionID,
        parent.id,
        `accepted identity follows displayed parent: ${JSON.stringify(destination)}`,
      );
    } finally {
      disposeCitationDestinations();
      await parent.eraseTx();
    }
  });

  it("rejects a displayed destination that bypassed selection and recovers on a valid command", async function () {
    const { window, result } = await openChooser();
    const field = window.document.getElementById(
      "citationDestinationCollection",
    )!;
    field.setAttribute("value", "C999999999");
    accept(window);
    assert.isFalse(window.closed);
    assert.isFalse(
      window.document
        .getElementById("citationDestinationError")!
        .hasAttribute("hidden"),
    );
    choose(window, `L${Zotero.Libraries.userLibraryID}`);
    accept(window);
    assert.deepEqual(await result, {
      libraryID: Zotero.Libraries.userLibraryID,
      collectionID: undefined,
    });
  });

  it("keeps nested keyboard and leaf commands from selecting their ancestor and rebinds rebuilt native selection", async function () {
    const parent = new Zotero.Collection({
      libraryID: Zotero.Libraries.userLibraryID,
      name: "Command ancestor",
    });
    await parent.saveTx();
    const nested = new Zotero.Collection({
      libraryID: parent.libraryID,
      parentID: parent.id,
      name: "Command nested",
    });
    await nested.saveTx();
    const leaf = new Zotero.Collection({
      libraryID: parent.libraryID,
      parentID: nested.id,
      name: "Command leaf",
    });
    await leaf.saveTx();
    try {
      const { window, result } = await openChooser();
      const field = window.document.getElementById(
        "citationDestinationCollection",
      ) as XULMenuListElement;
      (
        field.querySelector(`menu[value="C${parent.id}"]`) as XULElement
      ).doCommand();
      const previous = field.selectedItem;
      const event = window.document.createEvent("Event");
      event.initEvent("popupshowing", true, true);
      field.querySelector("menupopup")!.dispatchEvent(event);
      assert.notStrictEqual(field.selectedItem, previous);
      assert.isTrue(field.selectedItem.isConnected);
      assert.equal(field.selectedItem.getAttribute("value"), `C${parent.id}`);
      (
        field.querySelector(`menu[value="C${nested.id}"]`) as XULElement
      ).doCommand();
      assert.equal(field.value, `C${nested.id}`);
      choose(window, `C${leaf.id}`);
      assert.equal(field.value, `C${leaf.id}`);
      assert.include(
        window.document.getElementById("citationDestinationPath")!.textContent!,
        "Command ancestor / Command nested / Command leaf",
      );
      accept(window);
      assert.equal((await result)?.collectionID, leaf.id);
    } finally {
      disposeCitationDestinations();
      await parent.eraseTx();
    }
  });

  it("creates under the parent selected by the native child keyboard command", async function () {
    const parent = new Zotero.Collection({
      name: "Review keyboard parent",
      libraryID: Zotero.Libraries.userLibraryID,
    });
    await parent.saveTx();
    const leaf = new Zotero.Collection({
      name: "Review keyboard leaf",
      libraryID: Zotero.Libraries.userLibraryID,
      parentID: parent.id,
    });
    await leaf.saveTx();
    let created: Zotero.Collection | undefined;
    try {
      const { window } = await openChooser();
      const child = await newCollectionDialog(window);
      const field = child.document.getElementById("create-in")!;
      const menu = field.querySelector(
        `menu[value="C${parent.id}"]`,
      ) as Element & { doCommand(): void };
      assert.exists(menu);
      menu.doCommand();
      assert.equal(
        field.getAttribute("value"),
        `C${parent.id}`,
        "native display selected the parent",
      );
      confirmCollection(child, "Review created destination");
      await until(() => !newButton(window).disabled);
      const token = window.document
        .getElementById("citationDestinationCollection")!
        .getAttribute("value")!;
      assert.match(token, /^C\d+$/);
      created = Zotero.Collections.get(Number(token.slice(1))) || undefined;
      if (!created) throw new Error("Created collection missing");
      assert.equal(
        created.parentID,
        parent.id,
        "saved parent must match displayed parent",
      );
    } finally {
      disposeCitationDestinations();
      if (created) await created.eraseTx();
      await parent.eraseTx();
    }
  });
  for (const mode of [
    "nested",
    "leaf",
    "pointer",
    "root",
    "cancel",
    "mismatch",
  ]) {
    it(`preserves native child destination semantics for ${mode}`, async function () {
      const fixtures: Zotero.Collection[] = [];
      let created: Zotero.Collection | undefined;
      try {
        for (const name of [
          "Child command parent",
          "Child command nested",
          "Child command leaf",
        ]) {
          const fixture = new Zotero.Collection({
            libraryID: Zotero.Libraries.userLibraryID,
            name,
            ...(fixtures.length
              ? { parentID: fixtures[fixtures.length - 1].id }
              : {}),
          });
          await fixture.saveTx();
          fixtures.push(fixture);
        }
        const [parent, nested, leaf] = fixtures;
        const { window } = await openChooser();
        if (mode !== "pointer") choose(window, `C${parent.id}`);
        const child = await newCollectionDialog(window);
        const field = child.document.getElementById("create-in")!;
        const invoke = (token: string, kind = "menu") => {
          const item = field.querySelector(
            `${kind}[value="${token}"]`,
          ) as XULElement;
          assert.exists(item);
          item.doCommand();
          assert.equal(field.getAttribute("value"), token);
          assert.equal(field.getAttribute("label"), item.getAttribute("label"));
        };
        invoke(`C${nested.id}`);
        let expectedID: number | undefined = nested.id;
        if (mode === "leaf") {
          invoke(`C${leaf.id}`, "menuitem");
          expectedID = leaf.id;
        } else if (mode === "pointer") {
          const menu = field.querySelector(`menu[value="C${parent.id}"]`)!;
          menu.dispatchEvent(
            new (child as Window & typeof globalThis).MouseEvent("click", {
              bubbles: true,
            }),
          );
          expectedID = parent.id;
          assert.strictEqual(
            (field as unknown as { selectedItem: Element }).selectedItem,
            menu,
          );
        } else if (mode === "root") {
          invoke(`L${Zotero.Libraries.userLibraryID}`, "menuitem");
          expectedID = undefined;
        }
        const count = Zotero.Collections.getByLibrary(
          Zotero.Libraries.userLibraryID,
          true,
        ).length;
        if (mode === "cancel") child.close();
        else {
          if (mode === "mismatch") {
            child.document.addEventListener("dialogaccept", () => {
              const io = (
                child as unknown as {
                  arguments: [
                    { dataOut: { parentCollectionID: number | null } },
                  ];
                }
              ).arguments[0];
              io.dataOut.parentCollectionID = null;
            });
          }
          confirmCollection(child, "Native child selected destination");
        }
        await until(() => !newButton(window).disabled);
        const token = window.document
          .getElementById("citationDestinationCollection")!
          .getAttribute("value")!;
        if (mode === "cancel" || mode === "mismatch") {
          assert.equal(token, `C${parent.id}`);
          assert.equal(
            Zotero.Collections.getByLibrary(
              Zotero.Libraries.userLibraryID,
              true,
            ).length,
            count,
          );
          if (mode === "mismatch")
            assert.isFalse(
              window.document
                .getElementById("citationDestinationError")!
                .hasAttribute("hidden"),
            );
        } else {
          assert.isFalse(
            fixtures.some((fixture) => token === `C${fixture.id}`),
            "creation must select a new collection, not a fixture",
          );
          created = Zotero.Collections.get(Number(token.slice(1))) || undefined;
          if (!created) throw new Error("Created collection missing");
          assert.equal(created.parentID || undefined, expectedID);
          assert.isFalse(
            window.closed,
            "creation still requires separate Add confirmation",
          );
        }
      } finally {
        disposeCitationDestinations();
        if (created) await created.eraseTx();
        if (fixtures[0]) await fixtures[0].eraseTx();
      }
    });
  }
});

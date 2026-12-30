import { assert } from "chai";
import { config } from "../package.json";
import { anotherWindow, paneOf, tabsOf } from "./libraryTabs";
import { openNativeMenu } from "./nativeMenu";

// What Zotero gives to a plugin's entries, without any entry of ours: the tests of our
// commands build on it.
type Given = {
  items?: Zotero.Item[];
  collectionTreeRows?: { ref: Zotero.Collection }[];
  tabID?: string;
  menuElem: Element;
};

describe("Zotero's own menus", function () {
  this.timeout(60000);
  const papers: Zotero.Item[] = [];
  const collections: Zotero.Collection[] = [];
  const registered = new Set<string>();
  let seen: string[] = [];

  before(async function () {
    for (const name of ["A", "B", "C"]) {
      const paper = new Zotero.Item("journalArticle");
      paper.setField("title", name);
      await paper.saveTx();
      papers.push(paper);
      const collection = new Zotero.Collection({
        name,
        libraryID: Zotero.Libraries.userLibraryID,
      });
      await collection.saveTx();
      collections.push(collection);
    }
    for (const kind of ["item", "collection"]) register(kind);
  });

  function register(kind: string, fill = 0) {
    const told = (given: Given) =>
      [
        given.items?.map((item) => item.getField("title")).join("+") ??
          given.collectionTreeRows!.map(({ ref }) => ref.name).join("+"),
        given.tabID,
      ].join(" ");
    const id = Zotero.MenuManager.registerMenu({
      pluginID: config.addonID,
      menuID: `test-host-${kind}`,
      target: `main/library/${kind}`,
      menus: [
        ...Array.from({ length: fill }, (_, index) => ({
          menuType: "menuitem",
          onShowing: (_event: Event, given: Given) =>
            given.menuElem.setAttribute("label", `Room ${index}`),
        })),
        {
          menuType: "submenu",
          onShowing: (_event: Event, given: Given) =>
            given.menuElem.setAttribute("label", "Host"),
          menus: [
            {
              menuType: "menuitem",
              onShowing: (_event: Event, given: Given) => {
                given.menuElem.setAttribute("label", "Tell");
                seen.push(`showing ${told(given)}`);
              },
              onCommand: (_event: Event, given: Given) =>
                seen.push(`command ${told(given)}`),
            },
          ],
        },
      ],
    } as unknown as Parameters<typeof Zotero.MenuManager.registerMenu>[0]);
    assert.isString(id);
    registered.add(id as string);
    return id as string;
  }

  beforeEach(function () {
    seen = [];
  });

  after(async function () {
    for (const id of registered) Zotero.MenuManager.unregisterMenu(id);
    for (const made of [...papers, ...collections]) await made.eraseTx();
  });

  it("keep the papers of the opening, tell the present tab and send one command", async function () {
    const win = Zotero.getMainWindow();
    const tabs = tabsOf(win);
    const first = tabs.selectedID;
    const { libraryView } = paneOf(win);
    await libraryView.selectItems([papers[0].id, papers[1].id]);
    const menu = await openNativeMenu(win, "item");
    await libraryView.selectItems([papers[2].id]);
    await menu.expand("Host");
    paneOf(win).newLibraryTab();
    const second = tabs.selectedID;
    assert.notEqual(second, first);
    try {
      await paneOf(win).waitForLibraryView(second);
      await menu.choose("Tell");
      assert.deepEqual(seen, [`showing A+B ${first}`, `command A+B ${second}`]);
    } finally {
      await menu.close();
      tabs.close(second);
    }
  });

  it("keep the papers of the opening in the group for entries without room", async function () {
    const win = Zotero.getMainWindow();
    const { libraryView } = paneOf(win);
    const { tabID } = libraryView;
    for (const id of registered)
      if (id.endsWith("test-host-item")) {
        Zotero.MenuManager.unregisterMenu(id);
        registered.delete(id);
      }
    const id = register("item", 80);
    await libraryView.selectItems([papers[0].id]);
    const menu = await openNativeMenu(win, "item");
    try {
      assert.notInclude(menu.labels(), "Host");
      await libraryView.selectItems([papers[1].id]);
      await menu.expand("Host");
      await menu.choose("Tell");
      assert.deepEqual(seen, [`showing A ${tabID}`, `command A ${tabID}`]);
    } finally {
      await menu.close();
      Zotero.MenuManager.unregisterMenu(id);
      registered.delete(id);
      register("item");
    }
  });

  it("open on a collection that is not selected, also behind another window", async function () {
    const win = Zotero.getMainWindow();
    const { collectionsView, tabID } = paneOf(win).libraryView;
    await collectionsView.selectCollection(collections[0].id);
    const row = collectionsView.getRowIndexByID(`C${collections[1].id}`);
    // Before the menu: on Linux a window that opens closes the open menus.
    const other = await anotherWindow();
    let menu: Awaited<ReturnType<typeof openNativeMenu>> | undefined;
    try {
      menu = await openNativeMenu(win, "collection", row);
      assert.equal(
        collectionsView.getSelectedCollection()?.id,
        collections[0].id,
      );
      await menu.expand("Host");
      assert.strictEqual(
        Zotero.getActiveZoteroPane() as unknown,
        paneOf(other),
      );
      await menu.choose("Tell");
      assert.deepEqual(seen, [`showing B ${tabID}`, `command B ${tabID}`]);
    } finally {
      await menu?.close();
      other.close();
    }
  });

  it("send nothing when they are closed, but may add the command of the closed opening to the next one", async function () {
    const win = Zotero.getMainWindow();
    const { libraryView } = paneOf(win);
    const { tabID } = libraryView;
    await libraryView.selectItems([papers[0].id]);
    const left = await openNativeMenu(win, "item");
    await left.expand("Host");
    await left.close();
    assert.deepEqual(seen, [`showing A ${tabID}`]);
    await libraryView.selectItems([papers[1].id]);
    const menu = await openNativeMenu(win, "item");
    await menu.expand("Host");
    assert.equal(seen.pop(), `showing B ${tabID}`);
    seen = [];
    await menu.choose("Tell");
    // Zotero 11.0 takes the listener of a closed menu away only when it is idle. Until then
    // one click is told twice, first for the papers of the menu that was closed.
    assert.include(
      [`command A ${tabID},command B ${tabID}`, `command B ${tabID}`],
      seen.join(),
    );
  });
});

import { assert } from "chai";
import type { DatasetBody, PaperPath } from "../src/modules/paperData/contract";
import { createDataDesk } from "../src/modules/paperData/dataDesk";
import { createPaperKeys } from "../src/modules/paperData/paperKeys";
import { createPaperPart } from "../src/modules/paperData/paperPart";
import type {
  DataDesk,
  DeskParts,
} from "../src/modules/paperData/viewContract";
import { zoteroDesk, zoteroSources } from "../src/modules/paperData/zoteroDesk";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import { liveFixtures, pathOf } from "./paperC1LiveFixtures";
import { openChooseWindow } from "./paperChooseEntries";
import { DATASET, environment } from "./paperDataFixtures";
import { runningStore } from "./paperDeskFixtures";
import { noPictures, keyStorage, within } from "./paperServiceFixtures";
import {
  Page,
  cleanupViews,
  endWindow,
  openView,
  startWindow,
  until,
  type By,
} from "./paperViewFixture";

type Chrome = Window & typeof globalThis;
export type ChoosePage = Page<{ element: HTMLElement }>;
export const collectionId = ({ libraryID, key }: Zotero.Collection) =>
  `${libraryID}/${key}`;
export const collectionPath = ({ libraryID, key }: Zotero.Collection) =>
  `${Zotero.URI.getLibraryPath(libraryID)}/collections/${key}`;
export const chooseWindows = () =>
  ([...Services.wm.getEnumerator("")] as unknown as Chrome[]).filter(
    (win) =>
      !win.closed && /\/choosePapers\.xhtml$/.test(win.document.documentURI),
  );

export const tree = (page: ChoosePage) => page.one('[role="tree"]');
export const grid = (page: ChoosePage) => page.one('[role="grid"]');
export const collection = (page: ChoosePage, item: Zotero.Collection) =>
  page.one(`[data-collection="${collectionId(item)}"]`, tree(page));
export const paperRow = (page: ChoosePage, paper: PaperPath) =>
  page.one(`[data-paper="${paper}"]`, grid(page));
export const search = (page: ChoosePage) =>
  page.one('[data-input="search"]') as HTMLInputElement;
export const papersShown = (page: ChoosePage) =>
  page.all("[data-paper]", grid(page)).map((row) => row.dataset.paper);
export const hasPaper = (page: ChoosePage, paper: PaperPath) =>
  page.all(`[role="grid"] [data-paper="${paper}"]`)[0];
export const readOf = (row: Element) =>
  row.getAttribute("data-read") ??
  row.querySelector("[data-read]")?.getAttribute("data-read");
export const tickControl =
  'input[type="checkbox"], [role="checkbox"], checkbox';

export function tickOf(row: HTMLElement): string | null {
  return (
    (row.matches("[aria-checked]")
      ? row
      : row.querySelector("[aria-checked]")
    )?.getAttribute("aria-checked") ?? null
  );
}

export function tick(page: ChoosePage, row: HTMLElement, by: By = "mouse") {
  if (by === "keys") {
    // The roving item may be focused directly, or the composite holds DOM focus.
    const item = (row.closest('[role="treeitem"], [role="row"]') ??
      row) as HTMLElement;
    item.focus();
    if (!item.contains(page.document.activeElement)) page.press(row);
    page.key(" ");
  } else {
    // The name opens a collection. Its own tick changes the selection.
    const check = row.querySelector<HTMLElement>(tickControl);
    assert.exists(check, "a mouse-operable tick");
    page.press(check!);
  }
}

const numbers: Record<string, RegExp> = {
  known: /(\d+) (?:already in|篇已在)/,
};
/** The ticked beside the list, the rest under the pointer of "Add". */
export function count(page: ChoosePage, name: string): number {
  if (name === "ticked")
    return Number(
      page.words(page.one(".cc-part-count", page.act("show-ticked"))),
    );
  const found = numbers[name].exec(page.act("add").title);
  return Number(found?.[1] ?? 0);
}

export async function pressAdd(page: ChoosePage, by: By = "mouse") {
  await until(() => {
    const buttons = page.acts("add");
    assert.isAtMost(buttons.length, 1, "at most one Add button");
    const [button] = buttons;
    if (!button || !page.usable(button)) return false;
    page.use(button, by);
    return true;
  }, "Add becomes usable");
}

export async function menu(
  page: Page | ChoosePage,
  name: string,
  by: By = "mouse",
) {
  page.use(page.act(name), by);
  return until(
    () =>
      [...page.document.querySelectorAll<HTMLElement>("menupopup")].find(
        (popup) => (popup as HTMLElement & { state: string }).state === "open",
      ),
    `the native ${name} menu`,
  );
}

export function entry(popup: Element, label: RegExp): HTMLElement {
  const items = [...popup.querySelectorAll("menuitem")] as HTMLElement[];
  const found = items.filter((item) =>
    label.test(item.getAttribute("label") ?? item.textContent ?? ""),
  );
  assert.lengthOf(found, 1, label.toString());
  return found[0];
}

type Popup = HTMLElement & {
  state: string;
  activateItem(item: Element): void;
  hidePopup(): void;
};

/** Opens the menu behind an arrow, as the pointer on its entry does. */
async function unfold(popup: Popup) {
  const entry = popup.parentElement;
  if (entry?.localName !== "menu" || popup.state === "open") return;
  (entry as HTMLElement & { openMenu(open: boolean): void }).openMenu(true);
  await until(() => popup.state === "open", "the menu behind the arrow opens");
}

/** Gecko sends the command of an entry a moment after it was pressed. */
export async function command(item: HTMLElement) {
  const popup = item.closest("menupopup") as Popup;
  await unfold(popup);
  assert.equal(popup.state, "open", "the native menu item is available");
  const win = item.ownerDocument!.defaultView!;
  let sent = false;
  const see = (event: Event) => {
    if (event.target === item) sent = true;
  };
  win.addEventListener("command", see, true);
  try {
    popup.activateItem(item);
    await until(() => sent, "the menu item sends its command");
  } finally {
    win.removeEventListener("command", see, true);
  }
}

export async function closeMenu(page: Page | ChoosePage, popup: HTMLElement) {
  assert.equal(
    (popup as Popup).state,
    "open",
    "the native menu stays open until dismissed",
  );
  // The window's keyboard driver may not reach the native popup widget.
  // hidePopup stands for dismissal in that case and still sends popuphidden.
  page.key("Escape");
  await page.frames(1);
  if ((popup as Popup).state !== "closed") (popup as Popup).hidePopup();
  await until(
    () => (popup as Popup).state === "closed",
    "the native popup closes",
  );
}

export async function openedChoose(owner: Page, desk: DataDesk) {
  const win = await until(
    () =>
      chooseWindows().find(
        (one) =>
          one.opener === owner.win &&
          one.document.querySelector('[data-input="search"]'),
      ),
    "Choose papers not built or did not open for this Center",
  );
  return new Page(
    win,
    { element: win.document.documentElement as HTMLElement },
    desk,
  );
}

export function chooseFixtures() {
  const live = liveFixtures();
  const stops: (() => Promise<unknown>)[] = [];
  const watches = new Set<() => void>();
  const pending = new Set<Promise<unknown>>();
  const setup = async (body: Partial<DatasetBody> = {}) => {
    const env = await environment();
    const library = zoteroPapers();
    const sources = zoteroSources();
    const hashes: PaperPath[] = [];
    const text = {
      async md5(paper: PaperPath) {
        hashes.push(paper);
        return null;
      },
      async read() {
        return null;
      },
    };
    const part = createPaperPart({
      environment: env,
      library,
      text,
      pictures: noPictures,
      keys: createPaperKeys(keyStorage()),
      settings: { enabled: () => true, service: () => false, port: () => 0 },
      async startService() {
        throw new Error("Choose fixtures have no HTTP listener");
      },
    });
    stops.push(() => part.close());
    await part.apply();
    const dataset = await runningStore(part).saveDataset(null, {
      ...DATASET,
      extract: ["output-power"],
      ...body,
    });
    const makeDesk = (
      observe: (parts: DeskParts) => DeskParts = (parts) => parts,
    ) => {
      const desk = createDataDesk(
        observe({
          ...zoteroDesk(),
          part,
          library,
          text,
          watch(listen) {
            const stop = sources.watch(listen);
            watches.add(stop);
            return () => {
              if (watches.delete(stop)) stop();
            };
          },
        }),
      );
      desk.openDataset(dataset);
      return desk;
    };
    const desk = makeDesk();
    const current = async (using = desk) => {
      await using.settled();
      const shown = using.shown().open;
      assert.exists(shown, "the dataset is open");
      return shown!;
    };
    await current();
    const members = async () => {
      const store = runningStore(part);
      const body = (await store.datasets()).find(
        ({ object }) => object === dataset,
      )!.body;
      return store.membership(
        dataset,
        library.look([], body.collections ?? []),
      );
    };
    const choose = async (
      options: {
        desk?: typeof desk;
        sources?: typeof sources;
      } = {},
    ) => {
      const using = options.desk ?? desk;
      const inventory = options.sources ?? sources;
      const owner = await openView(using, inventory);
      const answer = openChooseWindow(
        owner.win,
        using,
        await current(using),
        inventory,
      );
      pending.add(answer);
      void answer.then(
        () => pending.delete(answer),
        () => pending.delete(answer),
      );
      const page = await Promise.race([
        openedChoose(owner, using),
        answer.then(() => {
          throw new Error("Choose papers closed before it opened");
        }),
      ]);
      return { owner, page, answer };
    };
    return {
      env,
      library,
      sources,
      hashes,
      get store() {
        return runningStore(part);
      },
      dataset,
      desk,
      makeDesk,
      current,
      members,
      choose,
    };
  };
  const addTo = async (
    item: Zotero.Item,
    ...collections: Zotero.Collection[]
  ) => {
    for (const where of collections) item.addToCollection(where.id);
    await item.saveTx();
    return pathOf(item);
  };
  return {
    live,
    setup,
    addTo,
    before: startWindow,
    after: endWindow,
    async afterEach() {
      const errors: unknown[] = [];
      for (const win of chooseWindows()) win.close();
      const work = [
        async () => {
          await within(
            Promise.allSettled([...pending]),
            "the choosers settled on close",
          );
        },
        async () => {
          for (const stop of watches) stop();
          watches.clear();
        },
        ...stops.splice(0),
        cleanupViews,
        () => live.cleanup(),
      ];
      for (const cleanup of work) {
        try {
          await cleanup();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length)
        throw new AggregateError(errors, "Choose fixture cleanup");
    },
  };
}

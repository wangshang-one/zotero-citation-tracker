/**
 * What a card says of a work that does not remind: the words and the state, in a real
 * window over real items. How the signs look is not asked here.
 */
import { assert } from "chai";
import { config } from "../../package.json";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "../../src/modules/resultsDialog";
import type {
  RecordBatch,
  Stamped,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import * as access from "../../src/modules/trackerStoreAccess";
import { JOURNAL, LOW_WRITER, PREPRINT, SAVED } from "../trackerStoreFixtures";
import { deferred, openCenter, until, visible } from "./fixtures";
import { steadyLibrary, type SteadyLibrary } from "./steadyFixture";

const doiOf = (work: WorkId) => `10.1000/aside.${work.toLowerCase()}`;
const NOWHERE = "Not in Library";
const ONCE = "Once in library, but deleted later";
const EITHER = "this work or another version of it";
const user = (value: boolean, sequence = 9): Stamped<boolean> => ({
  value,
  stamp: { sequence, writer: LOW_WRITER },
});
const USERS_READ = user(true);

/** What the paper found on 20 December 2026: the date and the mark of each work. */
type Works = Record<
  WorkId,
  [publicationDate: string | null, mark?: Stamped<boolean>, pair?: number]
>;
const WORKS: Works = {
  W10: ["2026-11-01"],
  W11: ["2015-06-01"],
  // OpenAlex knows the year only.
  W12: ["2015-01-01"],
  W13: ["2026-11-01", SAVED],
  W14: ["2026-11-01", SAVED],
  W15: ["2026-11-01", SAVED],
  W16: ["2015-06-01", SAVED],
  W17: ["2026-11-01", USERS_READ],
  W18: ["2015-06-01", USERS_READ],
};
/** Two works with one number are the preprint and the journal edition of one text. */
const NEWS: Works = {
  ...WORKS,
  W19: ["2015-06-01", user(false)],
  W20: ["2026-11-01", user(false)],
  W21: [null],
  // Both are unread by the mark of the journal edition,
  W22: ["2025-06-01", undefined, 1],
  W23: ["2026-11-01", user(false), 1],
  W24: ["2026-06-01", USERS_READ, 2],
  W25: ["2026-11-01", user(false, 10), 2],
  // both read by that of one of them,
  W26: ["2026-06-01", SAVED, 3],
  W27: ["2026-11-01", undefined, 3],
  W28: ["2026-06-01", user(false), 4],
  W29: ["2026-11-01", user(true, 10), 4],
  // and without a mark each by its own date.
  W30: ["2025-06-01", undefined, 5],
  W31: ["2026-11-01", undefined, 5],
};
/** W2 and W3 are of the paper's earlier check. */
const UNREAD = [
  ...["W2", "W3", "W10", "W19", "W20", "W21"],
  ...["W22", "W23", "W24", "W25", "W31"],
];

describe("cards of works that do not remind", function () {
  this.timeout(60_000);
  let library: SteadyLibrary;
  let request: typeof Zotero.HTTP.request;

  beforeEach(async function () {
    request = Zotero.HTTP.request;
    Zotero.HTTP.request = (async () => {
      throw new Error("No request belongs to these cases");
    }) as typeof request;
    library = await steadyLibrary();
  });

  afterEach(async function () {
    disposeCitationCenter();
    await library?.dispose();
    Zotero.HTTP.request = request;
  });

  const cardsOf = (win: Window) => [
    ...win.document.querySelectorAll<HTMLElement>(
      "#citation-center-paper-detail [data-citation-result-entry-id]",
    ),
  ];
  const cardOf = (win: Window, work: WorkId) =>
    cardsOf(win).find((card) =>
      card.dataset.citationResultEntryId!.endsWith(`/${work}`),
    );

  /** The word of the state, that of the place, and what the button offers. */
  function said(win: Window, work: WorkId) {
    const card = cardOf(win, work);
    const words = (selector: string) =>
      [...(card?.querySelectorAll(selector) ?? [])]
        .filter((element) => visible(win, element))
        .map((element) =>
          element.textContent!.replace(/[\u2068\u2069]/g, "").trim(),
        )
        .join(" | ");
    return [
      words(".cc-result-read .cc-state"),
      words("[data-reference-membership]"),
      card
        ?.querySelector("[data-citation-read-action]")
        ?.getAttribute("data-citation-read-action"),
    ];
  }

  async function assertSaid(
    win: Window,
    expected: Record<WorkId, string[]>,
    what: string,
  ) {
    const now = () =>
      Object.fromEntries(
        Object.keys(expected).map((work) => [work, said(win, work)]),
      );
    await until(
      () => JSON.stringify(now()) === JSON.stringify(expected),
      `${what}: ${JSON.stringify(now())}`,
    ).catch(() => undefined);
    assert.deepEqual(now(), expected, what);
  }

  const factsOf = (
    id: WorkId,
    publicationDate: string | null,
    { pair = 0, sequence = 5 } = {},
  ): RecordBatch => ({
    works: [
      {
        id,
        facts: {
          value: {
            ...(pair && Number(id.slice(1)) % 2 === 0 ? PREPRINT : JOURNAL),
            title: pair ? `Text number ${pair} in two versions` : `Work ${id}`,
            ...{ publicationDate, doi: doiOf(id) },
          },
          stamp: { sequence, writer: LOW_WRITER },
        },
      },
    ],
  });

  /** What the paper has found, and its list as the user opens it. */
  async function openWith(works: Works, filter = "all"): Promise<Window> {
    const { papers, runtime } = library;
    const { path } = papers.one;
    const row = { paper: path, alert: false };
    const batch: RecordBatch = {
      relationships: Object.keys(works).map((work) => ({
        ...{ ...row, work },
        firstSeen: "2026-12-20T12:00:00.000Z",
      })),
      works: Object.entries(works).map(([id, [date, mark, pair]]) => ({
        ...{ ...factsOf(id, date, { pair }).works![0], mark },
      })),
    };
    await runtime.apply(batch);
    return openAt(filter);
  }

  async function openAt(filter: string): Promise<Window> {
    const win = await openCenter(library.papers.one.item, showCitationCenter);
    await choose(win, filter);
    await until(() => cardsOf(win).length > 0, "works are listed");
    await access.whenUnreadViewSettled(win, "center-detail");
    return win;
  }

  async function choose(win: Window, value: string) {
    const filter = () =>
      win.document.querySelector<HTMLElement & { value: string }>(
        "[data-center-filter]",
      );
    await until(() => Boolean(filter()), "the filter is there");
    filter()!.value = value;
    filter()!.dispatchEvent(new win.Event("command", { bubbles: true }));
  }

  /** The list of all works of a paper that the user opens. */
  const openAll = () => openWith(WORKS);

  /** The works that the window lists, whatever their order. */
  async function assertListed(win: Window, works: WorkId[], what: string) {
    const now = () =>
      cardsOf(win)
        .map((card) => card.dataset.citationResultEntryId!.split("/").at(-1)!)
        .sort();
    const expected = [...works].sort();
    await until(() => now().join() === expected.join(), what).catch(
      () => undefined,
    );
    assert.deepEqual(now(), expected, what);
  }

  it("lists under Unread what reminds, and nothing old, saved or read", async function () {
    const { runtime } = library;
    let win = await openWith(NEWS, "new");
    await assertListed(win, UNREAD, "opened");
    // Chosen again, it holds no card that has been read meanwhile.
    const again = async (works: WorkId[], what: string) => {
      await choose(win, "all");
      await until(() => Boolean(cardOf(win, "W18")), "all works are listed");
      await choose(win, "new");
      await assertListed(win, works, what);
    };
    await again(UNREAD, "chosen again");
    // One becomes old, another recent, and one is matched with the library.
    await runtime.apply(factsOf("W10", "2014-03-03", { sequence: 6 }));
    await runtime.apply(factsOf("W12", "2026-03-03", { sequence: 6 }));
    await runtime.markSaved([{ work: "W21", doi: doiOf("W21") }]);
    const later = UNREAD.filter((id) => id !== "W10" && id !== "W21");
    later.push("W12");
    await access.whenUnreadViewSettled(win, "center-detail");
    await again(later, "after the corrections");
    await access.rebuildTrackerLibraryIndex();
    await access.whenUnreadViewSettled(win, "center-detail");
    await again(later, "after a refresh of the library");
    disposeCitationCenter();
    await until(() => win.closed, "the window is closed");
    win = await openAt("new");
    await assertListed(win, later, "opened again");
  });

  it("says that a work was deleted only when no version of it is in the library", async function () {
    const { paper } = library;
    const { item } = await paper(doiOf("W26"));
    const win = await openWith({
      W26: NEWS.W26,
      W27: NEWS.W27,
      W15: NEWS.W15,
    });
    const place = () => said(win, "W26")[1]!;
    await until(() => Boolean(place()), "the preprint has a place");
    assert.notInclude([NOWHERE, ONCE], place());
    await assertSaid(
      win,
      {
        W15: ["Read", ONCE, "unread"],
        W26: ["Read", place(), "unread"],
        // Read by the mark of the preprint, which is still there.
        W27: ["Read", NOWHERE, "unread"],
      },
      "with the preprint",
    );
    const title = (work: WorkId) =>
      cardOf(win, work)!
        .querySelector("[data-reference-membership]")!
        .closest("[title]")
        ?.getAttribute("title") ?? "";
    for (const words of [EITHER, "deleted", "no reminder"])
      assert.include(title("W15"), words);
    assert.notInclude(title("W27"), EITHER);
    await item.eraseTx();
    await assertSaid(
      win,
      {
        W26: ["Read", ONCE, "unread"],
        W27: ["Read", ONCE, "unread"],
      },
      "without it",
    );
    for (const work of ["W26", "W27"]) assert.include(title(work), EITHER);
    // The journal edition brings both back from there.
    await paper(doiOf("W27"));
    await until(() => said(win, "W27")[1] !== ONCE, "the edition has a place");
    assert.notEqual(said(win, "W27")[1], NOWHERE);
    await assertSaid(
      win,
      { W26: ["Read", NOWHERE, "unread"] },
      "with the journal edition",
    );
  });

  it("says the years of an old work, Read for a saved one, and where a saved one was", async function () {
    const { paper, group, user } = library;
    await paper(doiOf("W13"));
    const { libraryID } = await group();
    assert.notEqual(libraryID, user);
    await paper(doiOf("W14"), [], { libraryID });
    const win = await openAll();
    const [, ownPlace] = said(win, "W13");
    const [, groupPlace] = said(win, "W14");
    for (const [work, place] of [
      ["W13", ownPlace],
      ["W14", groupPlace],
    ]) {
      assert.notInclude([NOWHERE, ONCE, ""], place!, `the library of ${work}`);
      assert.equal(
        cardOf(win, work!)!
          .querySelector("[data-reference-membership]")!
          .getAttribute("data-reference-membership"),
        "local",
      );
    }
    await assertSaid(
      win,
      {
        W10: ["Unread", NOWHERE, "read"],
        W11: ["Published 2015, first found 2026", NOWHERE, "unread"],
        W12: ["Published 2015, first found 2026", NOWHERE, "unread"],
        W13: ["Read", ownPlace!, "unread"],
        W14: ["Read", groupPlace!, "unread"],
        W15: ["Read", ONCE, "unread"],
        // One reason is given: the mark before the age.
        W16: ["Read", ONCE, "unread"],
        // Read by the user: nobody says that it was in the library.
        W17: ["Read", NOWHERE, "unread"],
        W18: ["Read", NOWHERE, "unread"],
      },
      "all works",
    );
  });

  it("brings an old and a saved work back with Mark as Unread", async function () {
    const win = await openAll();
    for (const work of ["W11", "W15"]) {
      const button = () =>
        cardOf(win, work)!.querySelector(
          "[data-citation-read-action]",
        ) as HTMLElement;
      assert.equal(
        button().textContent?.trim() || button().title,
        "Mark as Unread",
      );
      button().click();
      await assertSaid(win, { [work]: ["Unread", NOWHERE, "read"] }, work);
      // Read again, it is read by the user.
      button().click();
      await assertSaid(win, { [work]: ["Read", NOWHERE, "unread"] }, work);
    }
  });

  it("follows the library and the marks while the window is open", async function () {
    const { paper, runtime } = library;
    const win = await openAll();
    const { item } = await paper(doiOf("W10"));
    await until(() => said(win, "W10")[1] !== NOWHERE, "it is in the library");
    const [, place] = said(win, "W10");
    await assertSaid(win, { W10: ["Unread", place!, "read"] }, "saved");
    await runtime.markSaved([{ work: "W10", doi: doiOf("W10") }]);
    await assertSaid(win, { W10: ["Read", place!, "unread"] }, "matched");
    await Zotero.Items.trashTx([item.id]);
    await assertSaid(win, { W10: ["Read", ONCE, "unread"] }, "in the trash");
    item.deleted = false;
    await item.saveTx();
    await assertSaid(win, { W10: ["Read", place!, "unread"] }, "restored");
    await item.eraseTx();
    await assertSaid(win, { W10: ["Read", ONCE, "unread"] }, "deleted");
  });

  it("follows a date that is corrected while the window is open", async function () {
    const { runtime } = library;
    const win = await openAll();
    await runtime.apply(factsOf("W10", "2014-03-03", { sequence: 6 }));
    await assertSaid(
      win,
      { W10: ["Published 2014, first found 2026", NOWHERE, "unread"] },
      "corrected to an old one",
    );
    await runtime.apply(factsOf("W10", "2026-03-03", { sequence: 7 }));
    await assertSaid(win, { W10: ["Unread", NOWHERE, "read"] }, "and back");
  });

  it("withdraws the list while the library is not known, so it says of no work that it was deleted", async function () {
    const win = await openAll();
    await assertSaid(win, { W15: ["Read", ONCE, "unread"] }, "known");
    const { getAll } = Zotero.Items;
    const entered = deferred();
    const release = deferred();
    Zotero.Items.getAll = (async (...args: Parameters<typeof getAll>) => {
      entered.resolve();
      await release.promise;
      return getAll.apply(Zotero.Items, args);
    }) as typeof getAll;
    const build = access.rebuildTrackerLibraryIndex().catch(() => undefined);
    try {
      await entered.promise;
      await assertListed(win, [], "while it is read");
      release.reject(new Error("library enumeration failed"));
      await build;
      await Zotero.Promise.delay(200);
      await assertListed(win, [], "nor without an index");
    } finally {
      release.resolve();
      Zotero.Items.getAll = getAll;
    }
    await access.rebuildTrackerLibraryIndex();
    await assertSaid(win, { W15: ["Read", ONCE, "unread"] }, "known again");
    assert.isTrue(
      visible(win, cardOf(win, "W15")!.querySelector('[data-sign="former"]')),
    );
  });

  it("has the user's words in Chinese", async function () {
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile) as nsIFile;
    const chinese = await IOUtils.readUTF8(
      PathUtils.join(
        profile.parent!.parent!.path,
        ...["build", "addon", "locale", "zh-CN"],
        `${config.addonRef}-addon.ftl`,
      ),
    );
    assert.match(chinese, / = 曾在文库，后来删除\r?\n/);
    // The tooltip: this or another version, deleted since, and why there is no reminder.
    assert.match(
      chinese,
      / = 曾在文库，后来删除。[^\r\n]*其他版本[^\r\n]*删除[^\r\n]*不再提醒/,
    );
  });
});

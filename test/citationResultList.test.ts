import { assert } from "chai";
import {
  CITATION_RESULT_BATCH_SIZE,
  CitationResultListModel,
  applyCitationResultLibraryStatusChange,
  bindCitationResultList,
  citationResultListElements,
  type CitationResultListEntry,
} from "../src/modules/citationResultList";
import { getString } from "../src/utils/locale";

interface FixtureValue {
  index: number;
}

function entry(
  index: number,
  overrides: Partial<CitationResultListEntry<FixtureValue>> = {},
): CitationResultListEntry<FixtureValue> {
  return {
    id: `W${index}`,
    value: { index },
    temporalStatus: index % 3 === 0 ? "new" : "known",
    libraryStatus: index % 2 === 0 ? "in-target-library" : "not-in-library",
    ...overrides,
  };
}

describe("citation result list", function () {
  it("preserves filter and loaded batches across replacement and return navigation", function () {
    const entries = Array.from({ length: 300 }, (_, index) => entry(index));
    const model = new CitationResultListModel(entries);
    model.setFilter("not-in-library");
    model.loadNext();
    const saved = model.viewState();
    model.replaceEntries(entries.filter((e) => e.id !== "W1"));
    assert.equal(model.snapshot().filter, "not-in-library");
    assert.equal(model.snapshot().visible.length, 100);
    assert.isFalse(model.snapshot().visible.some((e) => e.id === "W1"));
    const returned = new CitationResultListModel(entries);
    returned.restoreView(saved);
    assert.equal(returned.snapshot().filter, "not-in-library");
    assert.equal(returned.snapshot().visible.length, 100);
  });

  it("builds the status line, the card container and Load More in order", function () {
    const elements = citationResultListElements("paper-results", {
      loadMore: "Load More",
    });
    assert.deepEqual(
      elements.map((element) => element.attributes?.id),
      ["paper-results-status", "paper-results-items", "paper-results-more"],
    );
    assert.include(elements[0].classList ?? [], "cc-list-status");
    assert.equal(elements[2].properties?.textContent, "Load More");
    // The filter is the pane's dropdown, not a chip row in the list.
    assert.notInclude(JSON.stringify(elements), "data-citation-result-filter");
  });

  // Fault: a filter is blamed where there is nothing to filter.
  it("says that no citations were found when there are none, and names the filter only when it hides some", async function () {
    const { document } = Zotero.getMainWindow();
    const globals = globalThis as unknown as Record<string, unknown>;
    const previous = [globals.addon, globals.ztoolkit];
    const instance = (Zotero as unknown as Record<string, any>).CitationTracker;
    [globals.addon, globals.ztoolkit] = [instance, instance.data.ztoolkit];
    const host = document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    );
    document.documentElement!.append(host);
    try {
      for (const [entries, filter, message] of [
        [[], "all", "result-none"],
        [[], "in-library", "result-none"],
        [[entry(1)], "in-library", "result-no-matches"],
      ] as const) {
        host.replaceChildren(
          ...["status", "items", "more"].map((part) => {
            const element = document.createElementNS(
              "http://www.w3.org/1999/xhtml",
              "div",
            );
            element.id = `none-results-${part}`;
            return element;
          }),
        );
        const model = new CitationResultListModel([...entries]);
        model.setFilter(filter);
        bindCitationResultList(document, "none-results", model, () => {
          throw new Error("no row is shown");
        })();
        assert.equal(
          host.querySelector(".cc-empty")?.textContent,
          getString(message),
          `${entries.length} under ${filter}`,
        );
      }
    } finally {
      host.remove();
      [globals.addon, globals.ztoolkit] = previous;
    }
  });

  it("renders high-citation fixtures in batches of 50", function () {
    const model = new CitationResultListModel(
      Array.from({ length: 527 }, (_, index) => entry(index)),
    );

    assert.equal(model.snapshot().visible.length, CITATION_RESULT_BATCH_SIZE);
    assert.isTrue(model.snapshot().hasMore);
    model.loadNext();
    assert.equal(model.snapshot().visible.length, 100);
  });

  it("can start with a requested filter", function () {
    const model = new CitationResultListModel(
      [
        entry(1, { temporalStatus: "unread" }),
        entry(2, { temporalStatus: "known" }),
      ],
      CITATION_RESULT_BATCH_SIZE,
      "new",
    );

    assert.equal(model.snapshot().filter, "new");
    assert.deepEqual(
      model.snapshot().visible.map(({ id }) => id),
      ["W1"],
    );
  });

  it("filters temporal and local-library dimensions independently", function () {
    const model = new CitationResultListModel([
      entry(1, { temporalStatus: "unread", libraryStatus: "in-other-library" }),
      entry(2, { temporalStatus: "known", libraryStatus: "not-in-library" }),
      entry(3, { temporalStatus: "baseline", libraryStatus: "unmatchable" }),
    ]);

    model.setFilter("new");
    assert.deepEqual(
      model.snapshot().visible.map(({ id }) => id),
      ["W1"],
    );
    model.setFilter("in-library");
    assert.deepEqual(
      model.snapshot().visible.map(({ id }) => id),
      ["W1"],
    );
    model.setFilter("not-in-library");
    assert.deepEqual(
      model.snapshot().visible.map(({ id }) => id),
      ["W2"],
    );
    model.setFilter("no-doi");
    assert.deepEqual(
      model.snapshot().visible.map(({ id }) => id),
      ["W3"],
    );
    const counts = model.snapshot().filterCounts;
    assert.deepEqual(counts, {
      all: 3,
      new: 1,
      "in-library": 1,
      "not-in-library": 1,
      "no-doi": 1,
    });
    assert.equal(
      counts["in-library"] + counts["not-in-library"] + counts["no-doi"],
      counts.all,
      "The three local-library filters partition every result",
    );
  });

  it("updates filter membership after an import transition", function () {
    const model = new CitationResultListModel([entry(1)]);
    model.setFilter("not-in-library");
    assert.equal(model.snapshot().visible.length, 1);

    model.updateLibraryStatus("W1", "in-target-library");
    assert.equal(model.snapshot().visible.length, 0);
    model.setFilter("in-library");
    assert.equal(model.snapshot().visible.length, 1);
  });

  it("updates unread filter membership after a read transition", function () {
    const model = new CitationResultListModel([
      entry(1, { temporalStatus: "unread" }),
    ]);
    model.setFilter("new");
    assert.equal(model.snapshot().visible.length, 1);

    model.updateTemporalStatus("W1", "known");
    assert.equal(model.snapshot().visible.length, 0);
    assert.equal(model.snapshot().filterCounts.new, 0);
  });

  it("keeps a card read on screen under Unread until the filter is chosen again", function () {
    // The user's own Mark as Read replaces the entries with the new read
    // state; the card being looked at stays (user decision 2026-09-24).
    const model = new CitationResultListModel([
      entry(1, { temporalStatus: "unread" }),
      entry(2, { temporalStatus: "known" }),
    ]);
    model.setFilter("new");
    assert.deepEqual(
      model.snapshot().visible.map(({ id }) => id),
      ["W1"],
    );
    model.replaceEntries([
      entry(1, { temporalStatus: "known" }),
      entry(2, { temporalStatus: "known" }),
    ]);
    const after = model.snapshot();
    assert.deepEqual(
      after.visible.map(({ id }) => id),
      ["W1"],
      "the read card stays where the user marked it",
    );
    assert.equal(after.filterCounts.new, 0, "the count tells the truth");
    model.setFilter("new");
    assert.deepEqual(
      model.snapshot().visible,
      [],
      "re-choosing Unread applies it",
    );
    // Under any other filter nothing is retained.
    model.setFilter("in-library");
    model.replaceEntries([entry(1, { libraryStatus: "not-in-library" })]);
    assert.deepEqual(model.snapshot().visible, []);
  });

  it("retains read cards through a detail rebuild without retaining them after a filter choice", function () {
    const original = new CitationResultListModel(
      [
        entry(1, { temporalStatus: "unread" }),
        entry(2, { temporalStatus: "known" }),
      ],
      undefined,
      "new",
    );
    const rebuilt = new CitationResultListModel([
      entry(1, { temporalStatus: "known" }),
      entry(2, { temporalStatus: "known" }),
    ]);
    rebuilt.restoreView(original.viewState());
    rebuilt.restoreReadRetention(original.readRetention());
    assert.isTrue(rebuilt.isRetainedRead("W1"));
    assert.deepEqual(
      rebuilt.snapshot().visible.map(({ id }) => id),
      ["W1"],
    );
    assert.equal(rebuilt.snapshot().filterCounts.new, 0);
    rebuilt.setFilter("new");
    assert.isEmpty(rebuilt.snapshot().visible);
    assert.isEmpty(rebuilt.readRetention());
    assert.isFalse(rebuilt.isRetainedRead("W1"));
    const revisited = new CitationResultListModel([
      entry(1, { temporalStatus: "known" }),
    ]);
    revisited.restoreView(original.viewState());
    assert.isEmpty(
      revisited.snapshot().visible,
      "saved reading position carries no retention",
    );
  });

  it("rerenders the active filter after an import transition", function () {
    const model = new CitationResultListModel([entry(1)]);
    let renderCount = 0;
    model.setFilter("not-in-library");

    applyCitationResultLibraryStatusChange(
      model,
      "W1",
      "in-target-library",
      () => {
        renderCount += 1;
      },
    );

    assert.equal(renderCount, 1);
    assert.equal(model.snapshot().visible.length, 0);
  });
});

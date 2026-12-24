import { assert } from "chai";
import {
  applyCollectionTreeCitationContribution,
  buildCollectionTreeCitationContribution,
  buildCollectionTreeCitationContributions,
  type CollectionTreeCitationIndex,
  type CollectionTreeCitationSource,
  type CollectionTreeCollectionSource,
} from "../src/modules/collectionTreeCitationIndex";

/** The whole index at once, the way the badges build it one contribution at
 * a time: production never rebuilds it wholesale, so this composition lives
 * here rather than as an export nothing ships. */
function buildCollectionTreeCitationIndex(
  papers: CollectionTreeCitationSource[],
  collections: CollectionTreeCollectionSource[],
): CollectionTreeCitationIndex {
  const index: CollectionTreeCitationIndex = new Map();
  for (const contribution of buildCollectionTreeCitationContributions(
    papers,
    collections,
  )) {
    applyCollectionTreeCitationContribution(index, contribution, 1);
  }
  return index;
}

describe("collection tree citation index", function () {
  it("aggregates monitored papers and unread citations through ancestors", function () {
    const index = buildCollectionTreeCitationIndex(
      [
        {
          libraryID: 1,
          key: "A",
          collectionIDs: [12],
          unreadCitations: 2,
        },
        {
          libraryID: 1,
          key: "B",
          collectionIDs: [11],
          unreadCitations: 3,
        },
      ],
      [
        { id: 10, libraryID: 1 },
        { id: 11, libraryID: 1, parentID: 10 },
        { id: 12, libraryID: 1, parentID: 11 },
      ],
    );

    assert.deepEqual(index.get("L1"), {
      monitoredPapers: 2,
      unreadCitations: 5,
    });
    assert.deepEqual(index.get("C10"), {
      monitoredPapers: 2,
      unreadCitations: 5,
    });
    assert.deepEqual(index.get("C12"), {
      monitoredPapers: 1,
      unreadCitations: 2,
    });
  });

  it("counts a paper once per ancestor when it is in multiple descendants", function () {
    const index = buildCollectionTreeCitationIndex(
      [
        {
          libraryID: 1,
          key: "A",
          collectionIDs: [11, 12],
          unreadCitations: 4,
        },
      ],
      [
        { id: 10, libraryID: 1 },
        { id: 11, libraryID: 1, parentID: 10 },
        { id: 12, libraryID: 1, parentID: 10 },
      ],
    );

    assert.deepEqual(index.get("C10"), {
      monitoredPapers: 1,
      unreadCitations: 4,
    });
  });

  it("replaces one paper contribution without rebuilding unrelated rows", function () {
    const collections = [
      { id: 10, libraryID: 1 },
      { id: 11, libraryID: 1, parentID: 10 },
      { id: 12, libraryID: 1, parentID: 10 },
    ];
    const previousPaper = {
      libraryID: 1,
      key: "A",
      collectionIDs: [11],
      unreadCitations: 2,
    };
    const index = buildCollectionTreeCitationIndex(
      [
        previousPaper,
        {
          libraryID: 1,
          key: "B",
          collectionIDs: [11],
          unreadCitations: 1,
        },
      ],
      collections,
    );

    applyCollectionTreeCitationContribution(
      index,
      buildCollectionTreeCitationContribution(previousPaper, collections),
      -1,
    );
    applyCollectionTreeCitationContribution(
      index,
      buildCollectionTreeCitationContribution(
        {
          ...previousPaper,
          collectionIDs: [12],
          unreadCitations: 5,
        },
        collections,
      ),
      1,
    );

    assert.deepEqual(index.get("C11"), {
      monitoredPapers: 1,
      unreadCitations: 1,
    });
    assert.deepEqual(index.get("C12"), {
      monitoredPapers: 1,
      unreadCitations: 5,
    });
    assert.deepEqual(index.get("C10"), {
      monitoredPapers: 2,
      unreadCitations: 6,
    });
  });

  it("removes empty rows when the last monitored contribution disappears", function () {
    const paper = {
      libraryID: 1,
      key: "A",
      collectionIDs: [10],
      unreadCitations: 2,
    };
    const collections = [{ id: 10, libraryID: 1 }];
    const index = buildCollectionTreeCitationIndex([paper], collections);

    applyCollectionTreeCitationContribution(
      index,
      buildCollectionTreeCitationContribution(paper, collections),
      -1,
    );

    assert.isEmpty(index);
  });

  it("stops safely at cycles, missing parents, and foreign libraries", function () {
    const index = buildCollectionTreeCitationIndex(
      [
        {
          libraryID: 1,
          key: "A",
          collectionIDs: [10, 20, 99],
          unreadCitations: -1,
        },
      ],
      [
        { id: 10, libraryID: 1, parentID: 11 },
        { id: 11, libraryID: 1, parentID: 10 },
        { id: 20, libraryID: 2 },
      ],
    );

    assert.equal(index.get("L1")?.unreadCitations, 0);
    assert.equal(index.get("C10")?.monitoredPapers, 1);
    assert.equal(index.get("C11")?.monitoredPapers, 1);
    assert.isUndefined(index.get("C20"));
    assert.isUndefined(index.get("C99"));
  });
});

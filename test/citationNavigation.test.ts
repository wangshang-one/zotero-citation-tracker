import { assert } from "chai";
import {
  buildZoteroNavigationDestinations,
  zoteroNavigationMenuKind,
  type ZoteroNavigationSource,
} from "../src/modules/citationNavigation";

function source(
  itemID: number,
  libraryID: number,
  libraryName: string,
  collections: ZoteroNavigationSource["collections"] = [],
): ZoteroNavigationSource {
  return { itemID, libraryID, libraryName, collections };
}

describe("citation navigation destinations", function () {
  it("opens one unfiled item directly in its library root", function () {
    const destinations = buildZoteroNavigationDestinations([
      source(10, 1, "My Library"),
    ]);

    assert.equal(zoteroNavigationMenuKind(destinations), "direct-library");
    assert.deepEqual(destinations, [
      {
        libraryID: 1,
        libraryName: "My Library",
        collectionID: undefined,
        collectionPath: undefined,
        itemIDs: [10],
        label: "My Library",
      },
    ]);
  });

  it("preserves every direct collection and merges duplicate items by destination", function () {
    const destinations = buildZoteroNavigationDestinations(
      [
        source(10, 1, "My Library", [
          {
            collectionID: 20,
            name: "Projects",
            path: "Projects",
            depth: 1,
          },
          {
            collectionID: 21,
            name: "Current",
            path: "Projects / Current",
            depth: 2,
          },
        ]),
        source(11, 1, "My Library", [
          {
            collectionID: 21,
            name: "Current",
            path: "Projects / Current",
            depth: 2,
          },
        ]),
      ],
      1,
    );

    assert.equal(zoteroNavigationMenuKind(destinations), "collections");
    assert.deepEqual(
      destinations.map(({ collectionID, itemIDs, label }) => ({
        collectionID,
        itemIDs,
        label,
      })),
      [
        {
          collectionID: 20,
          itemIDs: [10],
          label: "My Library / Projects",
        },
        {
          collectionID: 21,
          itemIDs: [10, 11],
          label: "My Library / Projects / Current",
        },
      ],
    );
  });

  it("opens one collection destination directly", function () {
    const destinations = buildZoteroNavigationDestinations([
      source(10, 1, "My Library", [
        {
          collectionID: 20,
          name: "Projects",
          path: "Projects",
          depth: 1,
        },
      ]),
    ]);

    assert.equal(zoteroNavigationMenuKind(destinations), "direct-collection");
  });

  it("uses a location chooser for mixed collection and library roots", function () {
    const destinations = buildZoteroNavigationDestinations(
      [
        source(20, 2, "Group Library"),
        source(10, 1, "My Library", [
          {
            collectionID: 21,
            name: "Current",
            path: "Projects / Current",
            depth: 2,
          },
        ]),
      ],
      1,
    );

    assert.equal(zoteroNavigationMenuKind(destinations), "locations");
    assert.deepEqual(
      destinations.map((destination) => destination.label),
      ["My Library / Projects / Current", "Group Library"],
    );
  });
});

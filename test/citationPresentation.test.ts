import { assert } from "chai";
import {
  citationLibraryLocationText,
  citationLibraryPlace,
} from "../src/modules/citationPresentation";
import type { CitationLibraryStatus } from "../src/modules/citationLibrary";
import { getString } from "../src/utils/locale";

function status(
  overrides: Partial<CitationLibraryStatus>,
): CitationLibraryStatus {
  return {
    kind: "in-target-library",
    normalizedDoi: "10.1000/example",
    matches: [],
    targetLibraryMatches: [],
    otherLibraryMatches: [],
    targetLibraryLocations: [],
    otherLibraryLocations: [],
    ...overrides,
  };
}

describe("citation library location presentation", function () {
  const globals = globalThis as typeof globalThis & { addon?: unknown };
  let previousAddon: unknown;

  beforeEach(function () {
    previousAddon = globals.addon;
    globals.addon = (
      Zotero as unknown as { ZoteroCraft: typeof addon }
    ).ZoteroCraft;
  });

  afterEach(function () {
    if (previousAddon === undefined) delete globals.addon;
    else globals.addon = previousAddon;
  });

  // Rule 4: the place stands in the row by itself, without a word before it.
  it("says where a work is, or why it is nowhere", function () {
    const path = (libraryName: string, path: string) => [
      {
        libraryName,
        itemCount: 1,
        collectionPaths: [path],
        includesLibraryRoot: false,
      },
    ];
    assert.deepEqual(
      [
        status({ targetLibraryLocations: path("My Library", "Optics") }),
        status({
          kind: "in-other-library",
          otherLibraryLocations: path("Group Library", "Shared"),
        }),
        status({}),
        status({ kind: "not-in-library" }),
        status({ kind: "unmatchable" }),
      ].map((each) => citationLibraryPlace(each)),
      [
        { kind: "local", text: "My Library / Optics" },
        { kind: "local", text: "Group Library / Shared" },
        { kind: "local", text: getString("citation-status-in-library") },
        { kind: "absent", text: getString("citation-status-not-in-library") },
        { kind: "none", text: getString("citation-status-no-doi") },
      ],
    );
  });

  it("shows one deepest representative target-library path", function () {
    assert.equal(
      citationLibraryLocationText(
        status({
          targetLibraryLocations: [
            {
              libraryName: "My Library",
              itemCount: 2,
              collectionPaths: [
                "My Publications",
                "Projects / Current / Example University",
              ],
              includesLibraryRoot: true,
            },
          ],
          otherLibraryLocations: [
            {
              libraryName: "Group Library",
              itemCount: 1,
              collectionPaths: ["Longer / But / Not / Preferred"],
              includesLibraryRoot: false,
            },
          ],
        }),
      ),
      "My Library / Projects / Current / Example University",
    );
  });

  it("falls back to a library name when matches are unfiled", function () {
    assert.equal(
      citationLibraryLocationText(
        status({
          targetLibraryLocations: [
            {
              libraryName: "My Library",
              itemCount: 1,
              collectionPaths: [],
              includesLibraryRoot: true,
            },
          ],
        }),
      ),
      "My Library",
    );
  });
});

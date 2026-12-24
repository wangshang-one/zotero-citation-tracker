import { assert } from "chai";
import {
  citationLibraryLocationText,
  citationStatusBadges,
  refreshCitationLibraryPresentation,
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
      Zotero as unknown as { CitationTracker: typeof addon }
    ).CitationTracker;
  });

  afterEach(function () {
    if (previousAddon === undefined) delete globals.addon;
    else globals.addon = previousAddon;
  });

  it("keeps active badge text contrast after creation and library-status refresh", function () {
    const document =
      Zotero.getMainWindow().document.implementation.createHTMLDocument(
        "Badge fixture",
      );
    const contrast = (fill: string) => {
      const channels = fill
        .match(/\d+/g)!
        .slice(0, 3)
        .map((value) => Number(value) / 255);
      const linear = channels.map((value) =>
        value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
      );
      return (
        1.05 /
        (linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722 + 0.05)
      );
    };
    for (const temporal of ["new", "unread", "baseline", "known"] as const) {
      for (const props of citationStatusBadges(temporal, status({}))) {
        if (!props.styles?.background) continue;
        const badge = document.createElement("span");
        badge.style.background = props.styles.background;
        assert.isAtLeast(contrast(badge.style.backgroundColor), 4.5);
      }
    }
    const card = document.createElement("section");
    const badge = document.createElement("span");
    badge.dataset.citationLibraryStatus = "true";
    card.append(badge);
    for (const kind of [
      "in-target-library",
      "not-in-library",
      "unmatchable",
      "in-other-library",
    ] as const) {
      refreshCitationLibraryPresentation(card, status({ kind }));
      assert.isAtLeast(contrast(badge.style.backgroundColor), 4.5, kind);
    }
  });

  it("always labels monitored cards as Unread or Read and shows blue library membership with its path", function () {
    const inLibrary = status({
      targetLibraryLocations: [
        {
          libraryName: "My Library",
          itemCount: 1,
          collectionPaths: ["Optics / Glass"],
          includesLibraryRoot: false,
        },
      ],
    });
    for (const temporal of ["new", "unread", "baseline", "known"] as const) {
      const badges = citationStatusBadges(temporal, inLibrary, {
        locationLayout: "row",
      });
      assert.equal(
        badges[0]?.properties?.textContent,
        getString(
          temporal === "new" || temporal === "unread"
            ? "result-unread-label"
            : "result-read-label",
        ),
      );
      assert.equal(
        badges[0]?.styles?.background,
        temporal === "new" || temporal === "unread" ? "#287e4f" : "#727272",
      );
      assert.equal(badges[1]?.styles?.background, "#416b9b");
      assert.equal(
        badges[2]?.properties?.textContent,
        "My Library / Optics / Glass",
      );
    }
    const otherLibrary = citationStatusBadges(
      "known",
      status({
        kind: "in-other-library",
        otherLibraryLocations: [
          {
            libraryName: "Group Library",
            itemCount: 1,
            collectionPaths: ["Shared"],
            includesLibraryRoot: false,
          },
        ],
      }),
    );
    assert.equal(otherLibrary[1]?.styles?.background, "#416b9b");
    assert.equal(
      otherLibrary[2]?.properties?.textContent,
      "Group Library / Shared",
    );
    const absent = citationStatusBadges(
      "known",
      status({ kind: "not-in-library" }),
    );
    assert.equal(absent[1]?.styles?.background, "#727272");
    assert.lengthOf(absent, 2);
    assert.lengthOf(
      citationStatusBadges("known", inLibrary, { showReadState: false }),
      2,
      "read-only results have no fabricated read state",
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

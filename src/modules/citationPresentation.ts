import type {
  CitationLibraryLocation,
  CitationLibraryStatus,
} from "./citationLibrary";
import { getString } from "../utils/locale";

export const CITATION_UNAVAILABLE_SLASH = {
  svgPath: "M5 15L15 5",
} as const;

/** The colors of the states, one place for the Status column and the collection
 * tree. Darker on light, where the raised number and the thin lines need it. */
export const citationStatusColors = (selector: string): string => `
${selector} {
  --citation-status-unread: #208755;
  --citation-status-checking: #3874d3;
  --citation-status-failed: #b16a17;
  --citation-status-unavailable: #6e6e6e;
}
@media (prefers-color-scheme: dark) {
  ${selector} {
    --citation-status-unread: #2ea66a;
    --citation-status-checking: #4c8bf5;
    --citation-status-failed: #d28a34;
    --citation-status-unavailable: #a0a0a0;
  }
}`;

/**
 * Native Zotero title tooltips do not expose a reliable width API. Explicit
 * sentence boundaries keep status, reason, and next action readable without a
 * custom tooltip implementation or a dependency on Zotero's tree DOM.
 */
export function formatCitationStatusTooltip(message: string): string {
  return message
    .replace(/\s+/g, " ")
    .trim()
    .replace(/([.!?。！？])\s+(?=\S)/g, "$1\n")
    .replace(/([。！？])(?=\S)/g, "$1\n");
}

function representativeLibraryLocation(
  locations: readonly CitationLibraryLocation[],
): string {
  const collectionCandidates = locations.flatMap((location) =>
    location.collectionPaths.map((path) => ({
      libraryName: location.libraryName,
      path,
      depth: path.split(" / ").length,
    })),
  );
  const representativeCollection = collectionCandidates.sort(
    (a, b) =>
      b.depth - a.depth ||
      a.libraryName.localeCompare(b.libraryName) ||
      a.path.localeCompare(b.path),
  )[0];
  if (representativeCollection) {
    return `${representativeCollection.libraryName} / ${representativeCollection.path}`;
  }
  return (
    [...locations].sort((a, b) => a.libraryName.localeCompare(b.libraryName))[0]
      ?.libraryName || ""
  );
}

export function citationLibraryLocationText(
  libraryStatus: CitationLibraryStatus,
): string {
  const preferredLocations = libraryStatus.targetLibraryLocations.length
    ? libraryStatus.targetLibraryLocations
    : libraryStatus.otherLibraryLocations;
  return representativeLibraryLocation(preferredLocations);
}

/** The place of a work, as the row of a result says it: where it is or, with no
 * copy to show, that there is none. */
export function citationLibraryPlace(libraryStatus: CitationLibraryStatus): {
  kind: "local" | "absent" | "none";
  text: string;
} {
  switch (libraryStatus.kind) {
    case "unmatchable":
      return { kind: "none", text: getString("citation-status-no-doi") };
    case "not-in-library":
      return {
        kind: "absent",
        text: getString("citation-status-not-in-library"),
      };
    default:
      return {
        kind: "local",
        text:
          citationLibraryLocationText(libraryStatus) ||
          getString(
            libraryStatus.kind === "in-target-library"
              ? "citation-status-in-library"
              : "citation-status-in-other-library",
          ),
      };
  }
}

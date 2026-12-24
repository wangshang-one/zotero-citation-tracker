import type { CitationTemporalStatus } from "./citationClassification";
import type { TagElementProps } from "zotero-plugin-toolkit";
import type {
  CitationLibraryLocation,
  CitationLibraryStatus,
} from "./citationLibrary";
import { getString } from "../utils/locale";

export const CITATION_UNAVAILABLE_SLASH = {
  svgPath: "M5 15L15 5",
} as const;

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

function badge(
  text: string,
  color: string,
  libraryStatus = false,
): TagElementProps {
  return {
    tag: "span",
    namespace: "html",
    classList: ["cc-badge"],
    ...(libraryStatus
      ? { attributes: { "data-citation-library-status": "true" } }
      : {}),
    properties: { textContent: text },
    // The kind color is data, not layout; it stays inline and is updated by
    // refreshCitationLibraryPresentation.
    styles: { background: color },
  };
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

function libraryBadgePresentation(libraryStatus: CitationLibraryStatus): {
  text: string;
  color: string;
} {
  if (libraryStatus.kind === "in-target-library") {
    return { text: getString("citation-status-in-library"), color: "#416b9b" };
  }
  if (libraryStatus.kind === "in-other-library") {
    return {
      text: getString("citation-status-in-other-library"),
      color: "#416b9b",
    };
  }
  if (libraryStatus.kind === "not-in-library") {
    return {
      text: getString("citation-status-not-in-library"),
      color: "#727272",
    };
  }
  return { text: getString("citation-status-no-doi"), color: "#727272" };
}

export function refreshCitationLibraryPresentation(
  card: Element,
  libraryStatus: CitationLibraryStatus,
): void {
  const badge = card.querySelector(
    '[data-citation-library-status="true"]',
  ) as HTMLElement | null;
  const presentation = libraryBadgePresentation(libraryStatus);
  if (badge) {
    badge.textContent = presentation.text;
    badge.style.background = presentation.color;
  }

  const locationText = citationLibraryLocationText(libraryStatus);
  let location = card.querySelector(
    '[data-citation-library-location="true"]',
  ) as HTMLElement | null;
  if (!locationText) {
    location?.remove();
    return;
  }
  if (!location) {
    const document = card.ownerDocument;
    if (!document) return;
    // Cards can live in a chrome-hosted document where bare createElement
    // would yield a XUL-namespace element.
    location = document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "span",
    ) as HTMLElement;
    location.dataset.citationLibraryLocation = "true";
    location.className = "cc-location";
    const parent = badge?.parentElement;
    if (parent) {
      if (
        card.getAttribute("data-citation-library-location-before-badge") ===
          "true" &&
        badge
      ) {
        parent.insertBefore(location, badge);
      } else {
        parent.append(location);
      }
    }
  }
  // The layout variants are stylesheet contracts on data-location-layout.
  location.setAttribute(
    "data-location-layout",
    card.getAttribute("data-citation-library-location-layout") ?? "inline",
  );
  location.textContent = locationText;
  location.title = locationText;
}

export interface CitationStatusBadgeOptions {
  locationLayout?: "inline" | "block" | "row";
  locationBeforeLibraryBadge?: boolean;
  showReadState?: boolean;
}

export function citationStatusBadges(
  temporalStatus: CitationTemporalStatus,
  libraryStatus: CitationLibraryStatus,
  options: CitationStatusBadgeOptions = {},
): TagElementProps[] {
  const badges: TagElementProps[] = [];
  if (options.showReadState !== false) {
    const unread = temporalStatus === "new" || temporalStatus === "unread";
    badges.push(
      badge(
        getString(unread ? "result-unread-label" : "result-read-label"),
        unread ? "#287e4f" : "#727272",
      ),
    );
  }

  const libraryPresentation = libraryBadgePresentation(libraryStatus);
  const libraryBadge = badge(
    libraryPresentation.text,
    libraryPresentation.color,
    true,
  );
  const location = citationLibraryLocationText(libraryStatus);
  const locationElement: TagElementProps | undefined = location
    ? {
        tag: "span",
        namespace: "html",
        classList: ["cc-location"],
        attributes: {
          "data-citation-library-location": "true",
          "data-location-layout": options.locationLayout ?? "inline",
          title: location,
        },
        properties: { textContent: location },
      }
    : undefined;
  if (options.locationBeforeLibraryBadge) {
    if (locationElement) badges.push(locationElement);
    badges.push(libraryBadge);
    return badges;
  }
  badges.push(libraryBadge);
  if (location) {
    badges.push(locationElement!);
  }
  return badges;
}

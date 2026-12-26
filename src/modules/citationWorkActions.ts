import type { OpenAlexCitingWork } from "./openalex";
import type { TagElementProps } from "zotero-plugin-toolkit";
import {
  isLibraryEditable,
  type CitationLibraryStatus,
} from "./citationLibrary";
import { chooseCitationDestination } from "./citationDestination";
import {
  citationImportOperations,
  citationImportOwner,
  type CitationImportOperation,
} from "./citationImportOperations";
import { getString } from "../utils/locale";
import { errorMessage } from "../utils/errors";
import {
  zoteroNavigationDestinationsForItems,
  zoteroNavigationDestinationsForMatches,
  zoteroNavigationMenuKind,
  type ZoteroNavigationDestination,
  type ZoteroNavigationMenuKind,
} from "./citationNavigation";
import {
  CARD_ACTION_ATTRIBUTE,
  type CardAction,
} from "./citationReadingPosition";
import { openNativePopupMenuAtAnchor } from "./nativePopupMenu";
import { showItemInZotero } from "./zoteroItemNavigator";
import {
  reportCitationWindowError,
  reportCitationWindowNotice,
  type CitationFeedbackTarget,
} from "./citationWindowFeedback";

/** An actual fault: recorded in the Zotero error console. The button is the
 * anchor, so the message lands inside its own card. */
function showMessage(target: CitationFeedbackTarget, text: string): void {
  reportCitationWindowError(target, new Error(text));
}

/** An expected state, such as a destination that can no longer be opened. */
function showNotice(target: CitationFeedbackTarget, text: string): void {
  reportCitationWindowNotice(target, text);
}

export function citationImportErrorMessage(error: unknown): string {
  // A collection-filing failure is reported as a ready message rather than an
  // Error, and it says the metadata was added. Falling through to the generic
  // text would tell the user the opposite of what happened.
  if (typeof error === "string" && error.trim()) return error;
  return errorMessage(error) ?? getString("add-to-zotero-failed");
}

function button(
  action: CardAction,
  label: string,
  listener: (button: HTMLButtonElement) => void,
  primary = false,
): TagElementProps {
  return {
    tag: "button",
    namespace: "html",
    // Base metrics come from sharedWindow.css; cc-primary carries the
    // main-action Highlight emphasis shared with Reference Center cards.
    ...(primary ? { classList: ["cc-primary"] } : {}),
    attributes: {
      type: "button",
      "data-citation-work-action": "true",
      [CARD_ACTION_ATTRIBUTE]: action,
    },
    properties: { textContent: label },
    listeners: [
      {
        type: "click",
        listener: (event: Event) =>
          listener(event.currentTarget as HTMLButtonElement),
      },
    ],
  };
}

function showActionLabel(kind: ZoteroNavigationMenuKind): string {
  if (kind === "direct-collection") {
    return getString("citation-action-show-in-collection");
  }
  if (kind === "collections") {
    return getString("citation-action-show-in-collections");
  }
  if (kind === "locations") {
    return getString("citation-action-show-in-locations");
  }
  return getString("citation-action-show-in-library");
}

function showActionHeading(kind: ZoteroNavigationMenuKind): string {
  return getString(
    kind === "collections"
      ? "citation-action-show-in-collections-heading"
      : "citation-action-show-in-locations-heading",
  );
}

function navigateToCitationDestination(
  destination: ZoteroNavigationDestination,
  anchor: HTMLElement,
): void {
  void showItemInZotero(destination)
    .then((shown) => {
      if (!shown)
        showNotice(anchor, getString("citation-navigation-unavailable"));
    })
    .catch((error) => reportCitationWindowError(anchor, error));
}

function showButton(
  status: CitationLibraryStatus,
  preferredLibraryID?: number,
) {
  const initialDestinations = zoteroNavigationDestinationsForMatches(
    status.matches,
    preferredLibraryID,
  );
  const initialKind = zoteroNavigationMenuKind(initialDestinations);
  return button(
    "show",
    showActionLabel(initialKind),
    (element) => {
      const document = element.ownerDocument;
      const destinations = zoteroNavigationDestinationsForMatches(
        status.matches,
        preferredLibraryID,
      );
      const kind = zoteroNavigationMenuKind(destinations);
      if (kind === "direct-library" || kind === "direct-collection") {
        navigateToCitationDestination(destinations[0], element);
        return;
      }
      if (!document) return;
      if (!destinations.length) {
        showNotice(element, getString("citation-navigation-unavailable"));
        return;
      }
      openNativePopupMenuAtAnchor(document, element, [
        { label: showActionHeading(kind) },
        ...destinations.map((destination) => ({
          label: destination.label,
          command: () => navigateToCitationDestination(destination, element),
        })),
      ]);
    },
    true,
  );
}

/**
 * The Add button carries its own progress. It reads "Add to Library", becomes
 * "In Processing…" while the import runs, and ends as "Show in …", which
 * navigates to the item that was just created.
 *
 * Progress used to be reported in a panel along the bottom of the Citation
 * Center and in a transient notification. The panel duplicated what the button
 * could say itself, and the notification was a window of its own that took
 * focus away from the Center. Both are gone.
 *
 * State belongs to the clicked element, not to the work. A card re-rendered
 * mid-import therefore shows "Add to Library" again; clicking it is harmless
 * because `start` deduplicates by DOI and destination and hands back the
 * operation already running, which the new button then follows.
 */
type ImportButtonState =
  | { kind: "idle" }
  | { kind: "choosing" }
  | { kind: "adding" }
  | { kind: "finding-pdf" }
  | { kind: "done"; destination: ZoteroNavigationDestination };

/** The label for each state; only a finished import changes what a click does. */
function importButtonLabel(
  state: ImportButtonState,
  idleLabel: string,
): string {
  if (state.kind === "adding") return getString("add-to-zotero-adding");
  if (state.kind === "finding-pdf")
    return getString("add-to-zotero-finding-pdf");
  if (state.kind === "done")
    return showActionLabel(zoteroNavigationMenuKind([state.destination]));
  // While the destination chooser is open the button keeps its own label; the
  // user is reading the chooser, and nothing has been added yet.
  return idleLabel;
}

/** Where a finished import can be shown, or undefined when it cannot be. */
function settledDestination(
  record: CitationImportOperation,
): ZoteroNavigationDestination | undefined {
  const item = record.result?.item;
  if (!item) return undefined;
  return zoteroNavigationDestinationsForItems(
    [item],
    record.destination.libraryID,
  )[0];
}

function importButton(
  label: string,
  work: OpenAlexCitingWork,
  preferredLibraryID?: number,
  lockedLibraryID?: number,
  primary = false,
) {
  let state: ImportButtonState = { kind: "idle" };
  let unsubscribe: () => void = () => {};

  const paint = (element: HTMLButtonElement) => {
    element.textContent = importButtonLabel(state, label);
    element.disabled =
      state.kind === "choosing" ||
      state.kind === "adding" ||
      state.kind === "finding-pdf";
  };

  /** Follows one operation to its end, then leaves the button usable again. */
  const follow = (element: HTMLButtonElement, id: number) => {
    unsubscribe = citationImportOperations.subscribe(() => {
      const record = citationImportOperations
        .snapshot()
        .find((candidate) => candidate.id === id);
      // A settled record is dropped straight after it is published, so an id
      // that has vanished without a settled state of its own is finished too.
      if (!record) {
        unsubscribe();
        unsubscribe = () => {};
        if (state.kind !== "done") state = { kind: "idle" };
        paint(element);
        return;
      }
      if (record.phase === "importing") {
        state = { kind: "adding" };
        paint(element);
        return;
      }
      if (record.phase === "finding-pdf") {
        // Only reached when OpenAlex actually reported a file to download, so
        // this label means a download is in flight rather than a search that
        // is about to come up empty.
        state = { kind: "finding-pdf" };
        paint(element);
        return;
      }
      unsubscribe();
      unsubscribe = () => {};
      const destination =
        record.phase === "complete" ? settledDestination(record) : undefined;
      state = destination ? { kind: "done", destination } : { kind: "idle" };
      if (record.phase === "failed") {
        showMessage(element, citationImportErrorMessage(record.error));
      }
      paint(element);
    });
  };

  const beginImport = (element: HTMLButtonElement) => {
    const document = element.ownerDocument!;
    const owner = citationImportOwner(document);
    const parent =
      element
        .closest("[data-citation-parent]")
        ?.getAttribute("data-citation-parent") || "";
    state = { kind: "choosing" };
    paint(element);
    void (async () => {
      let following = false;
      try {
        const destination = await chooseCitationDestination(
          preferredLibraryID,
          lockedLibraryID,
          { window: document.defaultView! },
        );
        if (destination) {
          const record = citationImportOperations.start(
            work,
            destination,
            owner,
            parent,
          );
          following = true;
          follow(element, record.id);
        }
      } catch (error) {
        showMessage(element, citationImportErrorMessage(error));
      } finally {
        // A cancelled or refused start leaves the button exactly as the user
        // found it, so clicking again simply tries once more.
        if (!following) {
          state = { kind: "idle" };
          paint(element);
        }
      }
    })();
  };

  return button(
    "add",
    label,
    (element) => {
      if (state.kind !== "idle" && state.kind !== "done") return;
      if (state.kind === "done") {
        navigateToCitationDestination(state.destination, element);
        return;
      }
      beginImport(element);
    },
    primary,
  );
}

export {
  citationImportResultMessage,
  citationImportResultLabel,
} from "./citationImportPresentation";

/**
 * What a citing work offers, decided by exact-DOI membership and stated
 * here only: nothing to do for a work no DOI can match, Show for a copy in
 * the target library, Show and Add for a copy elsewhere, Add otherwise.
 */
export function citationWorkActionButtons(
  work: OpenAlexCitingWork,
  targetLibraryID: number | undefined,
  status: CitationLibraryStatus,
) {
  if (status.kind === "unmatchable") return [];

  if (status.kind === "in-target-library") {
    return [showButton(status, targetLibraryID)];
  }

  if (status.kind === "in-other-library") {
    const canAddToTarget =
      targetLibraryID !== undefined && isLibraryEditable(targetLibraryID);
    return [
      showButton(status, targetLibraryID),
      importButton(
        !canAddToTarget
          ? getString("citation-action-add-to-library")
          : getString("citation-action-add-to-this-library"),
        work,
        canAddToTarget ? targetLibraryID : undefined,
        canAddToTarget ? targetLibraryID : undefined,
        false,
      ),
    ];
  }

  return [
    importButton(
      getString("citation-action-add-to-library"),
      work,
      targetLibraryID,
      undefined,
      true,
    ),
  ];
}

/** What a button of a card does, for the focus: it goes to the button that does
 * the same, wherever it stands in a card painted anew. The read button is one
 * action, whichever way it marks. */
export type CardAction =
  "show" | "add" | "official" | "openalex" | "views" | "read";
export const CARD_ACTION_ATTRIBUTE = "data-card-action";

export interface CitationReadingPosition {
  scrollTop: number;
  anchors: { id: string; offset: number }[];
}

/** Where the reader is in a list: at a button of a card, by its action, or at
 * the card itself. */
export interface ReaderPlace {
  pane: Element;
  id: string;
  action: string | null;
}

const CARD = "[data-citation-result-entry-id]";
const PANE = "#citation-center-detail, #citation-center-references";

/** The one record for each window: what has the focus or, while nothing has
 * it, what had it last. */
const readers = new WeakMap<Document, ReaderPlace>();

/** What has the focus, if not the page itself. */
function focusedElement(document: Document): Element | null {
  const active = document.activeElement;
  return active === document.documentElement || active === document.body
    ? null
    : active;
}

/** Keeps the record of a window. A button that is turned off and a card that
 * is replaced or removed lose the focus too, but the reader is still there. */
export function followReader(document: Document): void {
  document.addEventListener("focusin", (event: Event) => {
    const element = event.target as Element;
    const card = element.closest(CARD);
    const pane = card?.closest(PANE);
    if (card && pane)
      readers.set(document, {
        pane,
        id: card.getAttribute("data-citation-result-entry-id")!,
        action: element.getAttribute(CARD_ACTION_ATTRIBUTE),
      });
    // Reactivating the window can focus the selected view again before
    // the batch containing the saved action has been painted.
    else if (!element.matches(SELECTED_VIEW)) readers.delete(document);
  });
  // The reader may also leave for nothing, which gets no focusin.
  document.addEventListener("focusout", (event: Event) => {
    const left = event.target as HTMLButtonElement;
    if (
      document.hasFocus() &&
      left.isConnected &&
      !left.disabled &&
      !focusedElement(document)
    )
      readers.delete(document);
  });
}

/** Save the action with the paper's reading position before its cards go. */
export function takeReader(pane: Element): ReaderPlace | undefined {
  const document = pane.ownerDocument!;
  const reader = readers.get(document);
  if (reader?.pane !== pane) return undefined;
  readers.delete(document);
  return reader;
}

export function forgetReader(pane: Element): void {
  takeReader(pane);
}

const SELECTED_VIEW = '[data-center-display][aria-pressed="true"]';

/** The selected view button holds focus while a switch removes the cards.
 * A user who focuses another control supersedes the pending restoration. */
function canReturn(document: Document): boolean {
  const active = focusedElement(document);
  return !active || active.matches(SELECTED_VIEW);
}

export function returnReader(reader: ReaderPlace | undefined): void {
  const document = reader?.pane.ownerDocument;
  if (reader && document && canReturn(document)) readers.set(document, reader);
}

/** Gives the focus back to where the reader is in the pane of this element, if
 * the view still holds it or nothing has it: to the button of the same action, else to the card, never to
 * a button that does something else. Once the list is `complete`, the pane
 * stands for a card that is gone. */
export function focusReader(element: Element, complete = false): void {
  const document = element.ownerDocument!;
  const pane = element.closest(PANE) as HTMLElement | null;
  const reader = readers.get(document);
  if (!pane || reader?.pane !== pane) return;
  if (!document.hasFocus() || !canReturn(document)) return;
  const card = [...pane.querySelectorAll<HTMLElement>(CARD)].find(
    (card) => card.dataset.citationResultEntryId === reader.id,
  );
  const button = [...(card?.querySelectorAll("button") ?? [])].find(
    (button) =>
      reader.action &&
      button.getAttribute(CARD_ACTION_ATTRIBUTE) === reader.action,
  );
  // A busy button gets the focus when it is on again, or the one in its place.
  if (button?.hasAttribute("aria-busy")) return;
  const target =
    button && !button.disabled ? button : (card ?? (complete ? pane : null));
  if (!target) return;
  // A card or the pane does nothing by itself; Tab goes on from there.
  if (target !== button) target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

export function captureCitationReadingPosition(
  container: HTMLElement,
): CitationReadingPosition {
  const top = container.getBoundingClientRect().top + container.clientTop;
  const cards = [
    ...container.querySelectorAll<HTMLElement>(
      "[data-citation-result-entry-id]",
    ),
  ];
  const visible = cards.filter(
    // Ignore a one-pixel edge left by native scroll rounding. Anchoring that
    // nearly invisible previous card moves the actual reading target on removal.
    (card) => card.getBoundingClientRect().bottom > top + 1,
  );
  return {
    scrollTop: container.scrollTop,
    anchors: visible.slice(0, 3).map((card) => ({
      id: card.dataset.citationResultEntryId!,
      offset: card.getBoundingClientRect().top - top,
    })),
  };
}
export function restoreCitationReadingPosition(
  container: HTMLElement,
  position: CitationReadingPosition,
): void {
  container.scrollTop = position.scrollTop;
  const cards = [
    ...container.querySelectorAll<HTMLElement>(
      "[data-citation-result-entry-id]",
    ),
  ];
  for (const anchor of position.anchors) {
    const card = cards.find(
      (card) => card.dataset.citationResultEntryId === anchor.id,
    );
    if (card) {
      container.scrollTop +=
        card.getBoundingClientRect().top -
        container.getBoundingClientRect().top -
        container.clientTop -
        anchor.offset;
      break;
    }
  }
}

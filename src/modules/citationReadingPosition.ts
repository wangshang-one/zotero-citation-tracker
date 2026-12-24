export interface CitationReadingPosition {
  scrollTop: number;
  anchors: { id: string; offset: number }[];
  focus?: { id: string; button: number };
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
  const focused = container.ownerDocument?.activeElement;
  const focusedCard = focused?.closest(
    "[data-citation-result-entry-id]",
  ) as HTMLElement | null;
  return {
    scrollTop: container.scrollTop,
    anchors: visible.slice(0, 3).map((card) => ({
      id: card.dataset.citationResultEntryId!,
      offset: card.getBoundingClientRect().top - top,
    })),
    focus:
      focusedCard && container.contains(focusedCard)
        ? {
            id: focusedCard.dataset.citationResultEntryId!,
            button: [...focusedCard.querySelectorAll("button")].indexOf(
              focused as HTMLButtonElement,
            ),
          }
        : undefined,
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
  if (position.focus && container.ownerDocument?.hasFocus()) {
    const card =
      cards.find(
        (card) => card.dataset.citationResultEntryId === position.focus!.id,
      ) || cards[0];
    const buttons = card?.querySelectorAll("button") as
      NodeListOf<HTMLButtonElement> | undefined;
    (buttons?.[Math.max(0, position.focus.button)] || buttons?.[0])?.focus({
      preventScroll: true,
    });
  }
}

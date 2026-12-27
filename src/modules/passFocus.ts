/** Something that can take the focus: a control, or a work of the Map. */
export type FocusTarget = Element & {
  focus?: (options?: FocusOptions) => void;
};

const usable = (target: FocusTarget | null | undefined): boolean =>
  Boolean(
    target?.isConnected &&
    target.getClientRects().length &&
    !(target as HTMLButtonElement).disabled &&
    target.getAttribute("aria-disabled") !== "true",
  );

/**
 * A control that goes with the focus of the keys on it leaves it on what takes
 * its place, never on the document (rule 5 of doc/design/MAIN_WINDOW_DESIGN.md).
 * It is passed on after the present task, when the whole window shows what has
 * become of the read: the first of `next` that can take it does, else the chosen
 * view in the toolbar, else the open paper in the list. Nothing moves
 * when the focus is elsewhere by then. A window that is behind takes no focus,
 * so there it is passed on when the window is in front again.
 */
export function passFocus(
  lost: FocusTarget,
  next: () => readonly (FocusTarget | null | undefined)[],
): void {
  const document = lost.ownerDocument;
  const view = document?.defaultView;
  if (!document || !view) return;
  const pass = (): void => {
    // Nothing of a window goes on once it has ended (resultsDialog.ts).
    if (view.closed) return;
    const active = document.activeElement;
    if (
      active &&
      active !== lost &&
      active !== document.body &&
      active !== document.documentElement
    )
      return;
    if (!document.hasFocus()) {
      view.addEventListener("focus", pass, { once: true });
      return;
    }
    // It can be back already: one read ended and the next one began.
    [
      lost,
      ...next(),
      document.querySelector<FocusTarget>(
        '[data-center-display][aria-pressed="true"]',
      ),
      document.querySelector<FocusTarget>(
        '[data-citation-center-selected="true"]',
      ),
    ]
      .find((target) => usable(target))
      ?.focus?.({ preventScroll: true });
  };
  view.queueMicrotask(pass);
}

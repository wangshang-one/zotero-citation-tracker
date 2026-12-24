/**
 * The popup joins the owning chrome window's popupset and receives Zotero's
 * real native machinery, so placement, styling and scrolling are native.
 *
 * Still: use it only for lists whose length is fixed by an item's actual
 * locations. Never use it to enumerate a library. Anything unbounded belongs
 * in a real XUL window opened with openDialog. Replacing the destination
 * chooser with this menu was tried and reverted for exactly this reason; see
 * doc/design/CITATION_WINDOW_FOCUS_DESIGN.md.
 */
export interface NativePopupMenuEntry {
  label: string;
  command?: () => void;
}

const LOCATION_POPUP_ID = "citation-tracker-location-popup";

function locationPopup(document: Document): XULMenuPopupElement | undefined {
  const existing = document.getElementById(
    LOCATION_POPUP_ID,
  ) as XULMenuPopupElement | null;
  if (existing) return existing;
  const parent = document.querySelector("popupset");
  if (!parent) return undefined;
  const popup = ztoolkit.UI.createElement(document, "menupopup", {
    id: LOCATION_POPUP_ID,
  }) as XULMenuPopupElement;
  parent.append(popup);
  return popup;
}

function prepareLocationPopup(
  document: Document,
  entries: readonly NativePopupMenuEntry[],
): XULMenuPopupElement | undefined {
  const popup = locationPopup(document);
  if (!popup) return undefined;
  // A native popup mid-hide can refuse an immediate reopen; that narrow race
  // is accepted, but never call hidePopup on an already-closed popup.
  if (popup.state !== "closed") popup.hidePopup();
  popup.replaceChildren();
  for (const entry of entries) {
    const item = ztoolkit.UI.createElement(document, "menuitem", {
      attributes: {
        label: entry.label,
        ...(entry.command ? {} : { disabled: "true" }),
      },
    });
    if (entry.command) item.addEventListener("command", entry.command);
    popup.append(item);
  }
  return popup;
}

export function openNativePopupMenuAtScreen(
  document: Document,
  event: MouseEvent,
  entries: readonly NativePopupMenuEntry[],
): void {
  const popup = prepareLocationPopup(document, entries);
  popup?.openPopupAtScreen(event.screenX, event.screenY, true, event);
}

export function openNativePopupMenuAtAnchor(
  document: Document,
  anchor: Element,
  entries: readonly NativePopupMenuEntry[],
): void {
  const popup = prepareLocationPopup(document, entries);
  popup?.openPopup(anchor, "after_start", 0, 0, false, false, null);
}

export function removeNativePopupMenu(document: Document): void {
  const popup = document.getElementById(
    LOCATION_POPUP_ID,
  ) as XULMenuPopupElement | null;
  popup?.hidePopup();
  popup?.remove();
}

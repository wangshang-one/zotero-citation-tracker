import { getString } from "../utils/locale";
import type { UnreadAvailability } from "./trackerStoreAccess";

/**
 * The one way this plugin's chrome windows make an HTML element.
 *
 * A chrome document is XUL, so an HTML element has to be created in the
 * XHTML namespace by hand — `createElement` would make a XUL element of the
 * same name. Three places wrote that out for themselves; they call this
 * instead, so the namespace is stated once.
 */
export function htmlElement<K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    tag,
  ) as HTMLElementTagNameMap[K];
  if (text !== undefined) element.textContent = text;
  return element;
}

/**
 * Says in the page how current the unread values below `host` are, with one
 * line: `line` if there is one, else the one that `add` puts in its place.
 * "Unavailable" is shown and announced at once. "Updating" is mostly over in a
 * moment: the stylesheet shows its line after a second (citationCenter.css),
 * and it is not announced. The line stays the same one as long as the state
 * lasts, so the second counts from its beginning.
 */
export function markUnreadAvailability(
  host: Element,
  availability: UnreadAvailability,
  line: HTMLElement | null | undefined,
  add: () => HTMLElement,
): HTMLElement | undefined {
  host.setAttribute("data-unread-availability", availability);
  if (availability === "updating") host.setAttribute("aria-busy", "true");
  else host.removeAttribute("aria-busy");
  if (availability === "current") {
    line?.remove();
    return undefined;
  }
  const marker = line ?? add();
  if (marker.getAttribute("data-unread-marker") !== availability) {
    marker.setAttribute("data-unread-marker", availability);
    if (availability === "updating") marker.removeAttribute("role");
    else marker.setAttribute("role", "status");
    marker.textContent = getString(`unread-state-${availability}`);
  }
  return marker;
}

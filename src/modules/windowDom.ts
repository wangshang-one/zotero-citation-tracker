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

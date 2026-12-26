import type { CenterViewChoice } from "../src/modules/citationCenterView";

/** An entry of the two switches that lead the toolbar of the content. */
export function viewEntry(doc: Document, name: string): HTMLButtonElement {
  return doc.querySelector<HTMLButtonElement>(
    `[data-center-display="${name}"], [data-center-relation="${name}"]`,
  )!;
}

/** The view that the switches show as chosen. */
export function shownView(doc: Document): CenterViewChoice {
  const pressed = (kind: "display" | "relation") =>
    [
      ...doc.querySelectorAll<HTMLElement>(
        `[data-center-${kind}][aria-pressed="true"]`,
      ),
    ].map((button) => button.getAttribute(`data-center-${kind}`));
  const [displays, relations] = [pressed("display"), pressed("relation")];
  if (displays.length !== 1 || relations.length !== 1)
    throw new Error(`Chosen entries: ${[...displays, ...relations].join()}`);
  return `${relations[0]}${displays[0] === "map" ? "-map" : ""}` as CenterViewChoice;
}

/** Goes to a view the way a reader does: by a press or two of the switches. */
export function chooseView(doc: Document, view: CenterViewChoice): void {
  const [relation, map] = view.split("-");
  const steps = [relation!, map ? "map" : "list"];
  // Both stands in the Map alone, so the Map comes first there.
  if (relation === "both") steps.reverse();
  for (const name of steps) {
    const entry = viewEntry(doc, name);
    if (entry.getAttribute("aria-pressed") !== "true") entry.click();
  }
  if (shownView(doc) !== view)
    throw new Error(`${shownView(doc)} is shown, not ${view}`);
}

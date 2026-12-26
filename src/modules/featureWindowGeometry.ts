import {
  CITATION_CENTER_RAIL_WIDTH,
  citationCenterWindowDimension,
} from "./citationCenterModel";

/** All three feature windows open centered at this shared computed size, per
 * the 2026-09-22 decisions: one consistent default, no size or position
 * memory, and identical stacking accepted instead of cascading. The size goes
 * into the window features so `centerscreen` centers the final geometry;
 * resizing after load would grow from the top-left corner and push the
 * window off-center or past the screen edge.
 *
 * No window imposes a minimum size of its own (user decision 2026-09-23, so
 * Windows snap layouts can tile the windows on any screen): the operating
 * system's own floor is the only one. Each window copes with narrowness in
 * its layout instead: the list and the content keep their least widths and
 * scroll sideways, and the Map's floating cards shrink with the canvas. */
export function sharedWindowGeometry(): { width: number; height: number } {
  const screen = Zotero.getMainWindow().screen;
  return {
    width: citationCenterWindowDimension(
      screen.availWidth,
      980 + CITATION_CENTER_RAIL_WIDTH,
      0.9,
    ),
    height: citationCenterWindowDimension(screen.availHeight, 720, 0.88),
  };
}

export function sharedWindowFeatures(): string {
  const geometry = sharedWindowGeometry();
  return `chrome,dialog=no,resizable,centerscreen,width=${geometry.width},height=${geometry.height}`;
}

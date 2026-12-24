/**
 * Titles carry Zotero's own markup, and the Map and both Centers used to
 * print it (user report 2026-09-24: a sidebar row read
 * `GaAs<sub>0.51</sub>Sb<sub>0.49</sub>/InP`). Zotero's item fields accept a
 * small citeproc-style set — `<i>`, `<b>`, `<sub>`, `<sup>`, a small-caps
 * span and a `nocase` span — which Zotero renders everywhere it shows a
 * title, and which this plugin rendered nowhere.
 *
 * `Zotero.Utilities.Internal.renderItemTitle` is that renderer: it appends
 * the marked-up title to a node and returns the text without the tags. It
 * is what Zotero's own tab bar, item tree, reader and citation dialog use,
 * so borrowing it keeps a title looking the same inside this plugin as it
 * does outside. It also handles what a hand-written parser would get
 * wrong: unbalanced tags, a closing tag with no opening one, nested
 * emphasis that has to invert, and the control characters that break the
 * tab bar.
 *
 * It is not declared in `zotero-types`, so every call goes through the
 * guard below and falls back to stripping the tags. A missing renderer
 * then costs the styling, never the words.
 */

interface TitleRenderer {
  renderItemTitle(title: string, target?: Element): string;
}

function renderer(): TitleRenderer | undefined {
  const internal = (
    Zotero as unknown as {
      Utilities?: { Internal?: Partial<TitleRenderer> };
    }
  ).Utilities?.Internal;
  return typeof internal?.renderItemTitle === "function"
    ? (internal as TitleRenderer)
    : undefined;
}

/** The tags Zotero accepts in a title, for the fallback path only. */
const TITLE_MARKUP =
  /<\/?(?:i|b|sub|sup)>|<span style="font-variant:small-caps;">|<span class="nocase">|<\/span>/g;

/**
 * The title's words, without its markup: for an accessible label, a
 * tooltip, a window title or anything else that is plain text.
 */
export function titleText(title: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = title.replace(/[\x00-\x1f\x7f]/g, "");
  return renderer()?.renderItemTitle(clean) ?? clean.replace(TITLE_MARKUP, "");
}

/**
 * Replaces `node`'s contents with the title, rendered. Returns the plain
 * text, so a caller that also needs a label does not have to strip it
 * twice.
 */
/**
 * The title your own copy of a work carries, when you have one.
 *
 * OpenAlex flattens a title's markup before we ever see it, and sometimes
 * leaves a scar: `Ho3+-Doped`, `Pr:LiYF 4` (user report 2026-09-24). That
 * loss is upstream and cannot be undone here — guessing which digits were
 * subscripts would wreck `2-GHz`, `4H-SiC` and `1195 nm`. What can be done
 * is to prefer the better copy we already hold: a work matched to an item
 * in your library has that item's title, which keeps Zotero's markup, and
 * showing it also ends a split where one paper read differently in the
 * sidebar and in a card.
 *
 * Returns nothing for a work with no local copy, or whose match no longer
 * resolves to a live regular item in the library it claims.
 */
export function libraryTitleFor(
  matches: readonly {
    itemID: number;
    itemKey: string;
    libraryID: number;
  }[],
): string | undefined {
  for (const match of matches) {
    const item = indexedItem(match);
    if (!item) continue;
    const title = item.getDisplayTitle();
    if (title) return title;
  }
  return undefined;
}

/**
 * The attribute a props-built element carries its raw title in. The
 * builders here describe elements as plain data, which cannot hold DOM
 * nodes, so a title is written twice: its words as the element's text, so
 * the element is correct even if nothing else runs, and its markup in this
 * attribute for `renderTitlesIn` to render afterwards.
 */
export const RICH_TITLE_ATTRIBUTE = "data-rich-title";

/** Renders every marked title under `root`, once the tree exists. */
export function renderTitlesIn(root: ParentNode): void {
  for (const node of root.querySelectorAll(`[${RICH_TITLE_ATTRIBUTE}]`))
    renderTitle(node, node.getAttribute(RICH_TITLE_ATTRIBUTE) ?? "");
}

export function renderTitle(node: Element, title: string): string {
  node.replaceChildren();
  const render = renderer();
  if (render) return render.renderItemTitle(title, node);
  const text = titleText(title);
  node.textContent = text;
  return text;
}
import { indexedItem } from "./citationLibrary";

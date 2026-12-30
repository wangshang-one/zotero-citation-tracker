/**
 * One row of a list of results, the same in the Citation and the Reference List
 * (doc/design/MAIN_WINDOW_DESIGN.md, "A result"): the title with its count, the
 * details, the place in the library, each on a line with its sign, and, last, the
 * actions. The button that marks the work tells its state by its sign and the title
 * by its weight; a screen reader hears it as a word. What a row does not offer takes
 * no room there. A column has the width of the widest
 * word that can stand in it, which its cells carry unseen, so nothing moves when a
 * word changes; in a pane too narrow for all columns only the mark keeps that.
 */
import type { TagElementProps } from "zotero-plugin-toolkit";
import { getString } from "../utils/locale";
import {
  CARD_ACTION_ATTRIBUTE,
  type CardAction,
} from "./citationReadingPosition";
import type { NativePopupMenuEntry } from "./nativePopupMenu";
import { openNativePopupMenuAtAnchor } from "./nativePopupMenu";
import { RICH_TITLE_ATTRIBUTE, titleText } from "./richTitle";

/** A sign of the window (citationCenter.css). */
export type RowSign =
  | "mail-read"
  | "mail-unread"
  | "folder"
  | "plus"
  | "globe"
  | "openalex"
  | "related";

export function rowSign(sign: RowSign): TagElementProps {
  return {
    tag: "span",
    namespace: "html",
    classList: ["cc-sign"],
    attributes: { "data-sign": sign, "aria-hidden": "true" },
  };
}

/** A button of a row: its sign, its word and what the reader's place knows it
 * by. */
export function rowButton(
  action: CardAction,
  label: string,
  sign: RowSign | undefined,
  listener: (button: HTMLButtonElement) => void,
  options: {
    attributes?: Record<string, string>;
    disabled?: boolean;
  } = {},
): TagElementProps {
  return {
    tag: "button",
    namespace: "html",
    attributes: {
      type: "button",
      [CARD_ACTION_ATTRIBUTE]: action,
      ...options.attributes,
    },
    properties: { disabled: options.disabled ?? false },
    children: [
      ...(sign ? [rowSign(sign)] : []),
      {
        tag: "span",
        namespace: "html",
        attributes: { "data-row-label": "true" },
        properties: { textContent: label },
      },
    ],
    listeners: [
      {
        type: "click",
        listener: (event: Event) =>
          listener(event.currentTarget as HTMLButtonElement),
      },
    ],
  };
}

/** Gives a button of a row another word, and the sign that belongs to it. */
export function setRowButton(
  button: HTMLButtonElement,
  label: string,
  sign: RowSign,
): void {
  button.querySelector("[data-row-label]")!.textContent = label;
  button.querySelector(".cc-sign")?.setAttribute("data-sign", sign);
}

/** Opens a page of the work. Without one it is greyed and keeps its place, as in
 * the card of a work. */
const pageButton = (
  action: "official" | "openalex",
  label: string,
  sign: RowSign,
  url: string | null,
): TagElementProps =>
  rowButton(action, label, sign, () => url && Zotero.launchURL(url), {
    disabled: !url,
  });

/** The menu with the views of the work. */
const viewsButton = (
  entries: readonly NativePopupMenuEntry[],
): TagElementProps =>
  rowButton(
    "views",
    getString("result-views"),
    "related",
    (button) =>
      openNativePopupMenuAtAnchor(button.ownerDocument!, button, entries),
    { attributes: { "aria-haspopup": "menu" } },
  );

/** What marks a work read or unread. */
export interface RowMark {
  readonly label: string;
  readonly attributes: Record<string, string>;
  readonly press: (button: HTMLButtonElement) => void;
}

/** What the button of a marked row does now; before that what it was built with. */
const marks = new WeakMap<HTMLButtonElement, RowMark["press"]>();

/** The state that the work has, not the one that a press gives it. */
const markSign = (unread: boolean) => (unread ? "mail-unread" : "mail-read");

const markButton = (
  { label, attributes, press }: RowMark,
  unread: boolean,
): TagElementProps =>
  rowButton(
    "read",
    label,
    markSign(unread),
    (button) => (marks.get(button) ?? press)(button),
    { attributes },
  );

/** What tells whether a row was marked anew since a press of its button. */
export const rowMarkPress = (button: HTMLButtonElement) => marks.get(button);

export interface ResultRow {
  /** With Zotero's markup. */
  readonly title: string;
  readonly untitledId?: string;
  readonly citedBy?: number | null;
  readonly authors: readonly string[];
  readonly published: string;
  readonly doi: string;
  /** Listed versions of the same work, and what keeps it from being added. */
  readonly notes?: readonly TagElementProps[];
  /** Absent where a list has no unread state. */
  readonly read?: {
    readonly unread: boolean;
    readonly stateLabel?: string;
    readonly mark?: RowMark;
  };
  readonly place: {
    /** In a library; not in one; not known; without a DOI to know it by, which
     * takes no line, as the DOI that is not there takes none. */
    readonly kind: "local" | "absent" | "unknown" | "none";
    readonly text: string;
    /** Every place, for the tooltip. */
    readonly title?: string;
    readonly former?: boolean;
    readonly actions: readonly TagElementProps[];
  };
  /** The addresses of its pages, null where there is none. */
  readonly pages: {
    readonly official: string | null;
    readonly openAlex: string | null;
  };
  /** Where a list offers the views of the work. */
  readonly views?: readonly NativePopupMenuEntry[];
}

const span = (
  classList: string[],
  textContent: string,
  attributes: Record<string, string> = {},
): TagElementProps => ({
  tag: "span",
  namespace: "html",
  classList,
  attributes,
  properties: { textContent },
});
const div = (
  classList: string[],
  children: TagElementProps[],
  attributes: Record<string, string> = {},
): TagElementProps => ({
  tag: "div",
  namespace: "html",
  classList,
  attributes,
  children,
});

/** The words that a column of the actions can hold. */
const columnWords = () => ({
  read: [getString("action-mark-read"), getString("action-mark-unread")],
  place: [
    getString("citation-action-show-in-library"),
    getString("citation-action-show-in-collection"),
    getString("citation-action-show-in-collections"),
    getString("citation-action-show-in-locations"),
    getString("citation-action-add-to-library"),
    getString("citation-action-add-to-this-library"),
    getString("add-to-zotero-adding"),
    getString("add-to-zotero-finding-pdf"),
  ],
  official: [getString("action-official-page")],
  openalex: ["OpenAlex"],
  views: [getString("result-views")],
});

const column = (
  name: keyof ReturnType<typeof columnWords>,
  children: readonly TagElementProps[],
): TagElementProps =>
  div(["cc-result-column"], [...children], {
    "data-column": name,
    "data-words": columnWords()[name].join("\n"),
  });

/** Gives the actions of a list their shared widths while all its columns fit on
 * one line; else each has its own width (`data-own-widths`). The columns stand once
 * beside the list, unseen, and are measured there. Ends with what it returns. */
export function fitResultColumns(
  list: HTMLElement,
  names: readonly Parameters<typeof column>[0][],
): () => void {
  const document = list.ownerDocument!;
  const ruler = ztoolkit.UI.createElement(
    document,
    "div",
    div(
      ["cc-card-actions", "cc-result-ruler"],
      names.map((name) => column(name, [])),
      { "aria-hidden": "true" },
    ),
  ) as HTMLElement;
  list.before(ruler);
  const { ResizeObserver: Observer } =
    document.defaultView as unknown as typeof globalThis;
  const sizes = new Observer(() => {
    const { right } = ruler.lastElementChild!.getBoundingClientRect();
    list.toggleAttribute(
      "data-own-widths",
      right > ruler.getBoundingClientRect().right + 0.1,
    );
  });
  for (const part of [ruler, ...ruler.children]) sizes.observe(part);
  return () => sizes.disconnect();
}

/** "Cited by 1,234" with the number apart. */
function countElement(count: number): TagElementProps {
  const text = getString("map-cited-by", { args: { count } });
  const number = /\d(?:[\d.,\s]*\d)?/.exec(text)?.[0] ?? "";
  const [before, after = ""] = number ? text.split(number) : [text];
  return {
    tag: "span",
    namespace: "html",
    classList: ["cc-result-count"],
    children: [
      span([], before),
      {
        tag: "strong",
        namespace: "html",
        properties: { textContent: number },
      },
      span([], after),
    ],
  };
}

/** As many authors a line of details names. */
const NAMED_AUTHORS = 6;

/** The authors of a work, alike in every list and card. */
export function authorsLine(names: readonly string[]): string {
  return (
    names.slice(0, NAMED_AUTHORS).join(", ") +
    (names.length > NAMED_AUTHORS ? " et al." : "")
  );
}

/** The details below a title, one kind to a line, each with its sign, in lists and
 * in the card of a work. */
export function workDetails(
  authors: readonly string[],
  published: string,
  doi = "",
  untitledId?: string,
): TagElementProps[] {
  const lines: [StateSign, string][] = [
    ["authors", authorsLine(authors)],
    ["published", published],
    doi ? ["doi", doi] : ["openalex", untitledId || ""],
  ];
  return lines
    .filter(([, text]) => text)
    .map(([sign, text]) =>
      // A number alone does not say to a screen reader what it is.
      stateElement(sign, text, {}, sign === "doi" ? "DOI: " : ""),
    );
}

export type StateSign =
  | "unread"
  | "read"
  | "history"
  | "monitored"
  | "authors"
  | "published"
  | "doi"
  | "openalex"
  | "former"
  | Exclude<ResultRow["place"]["kind"], "none">;

function readSign({
  unread,
  stateLabel,
}: NonNullable<ResultRow["read"]>): StateSign {
  if (stateLabel) return "history";
  return unread ? "unread" : "read";
}

/** The word carries the meaning even with the sign hidden; what only the sign says
 * is `spoken` before it. */
export function stateElement(
  sign: StateSign,
  text: string,
  attributes: Record<string, string> = {},
  spoken = "",
): TagElementProps {
  return {
    tag: "span",
    namespace: "html",
    classList: ["cc-state"],
    attributes,
    children: [
      {
        tag: "span",
        namespace: "html",
        classList: ["cc-state-sign"],
        attributes: { "data-sign": sign, "aria-hidden": "true" },
      },
      ...(spoken ? [span(["cc-spoken"], spoken)] : []),
      span([], text),
    ],
  };
}

export function resultRow(
  row: ResultRow,
  attributes: Record<string, string>,
): TagElementProps {
  const unread = getString("result-unread-label");
  const read = getString("result-read-label");
  const { official, openAlex } = row.pages;
  const place = row.place.former ? "former" : row.place.kind;
  const details = workDetails(
    row.authors,
    row.published,
    row.doi,
    row.untitledId,
  );
  return {
    tag: "article",
    namespace: "html",
    classList: ["cc-card"],
    attributes: {
      ...attributes,
      "data-read-state": row.read ? (row.read.unread ? "unread" : "read") : "",
    },
    children: [
      div(
        ["cc-result-head"],
        [
          {
            tag: "h3",
            namespace: "html",
            // A title carries Zotero's own markup, so it is written twice: its
            // words here, and its markup for `renderTitlesIn` to render once
            // the row exists. A row without a title has no markup, so that
            // rendering it cannot erase the "Untitled work" fallback.
            attributes: row.title ? { [RICH_TITLE_ATTRIBUTE]: row.title } : {},
            properties: {
              textContent:
                titleText(row.title) || getString("result-untitled-work"),
            },
          },
          // A mark changes the weight of the title, which may take a line more
          // when it is heavy: the row has that room from the start.
          ...(row.read
            ? [
                span(
                  ["cc-title-room"],
                  titleText(row.title) || getString("result-untitled-work"),
                  {
                    "aria-hidden": "true",
                    ...(row.title ? { [RICH_TITLE_ATTRIBUTE]: row.title } : {}),
                  },
                ),
              ]
            : []),
          ...(typeof row.citedBy === "number"
            ? [countElement(row.citedBy)]
            : []),
        ],
      ),
      ...(details.length ? [div(["cc-card-meta"], details)] : []),
      ...(row.notes ?? []),
      div(
        ["cc-card-status"],
        [
          ...(row.read
            ? [
                // Seen only with the dates of an old work (sharedWindow.css).
                div(
                  ["cc-result-read"],
                  [
                    stateElement(
                      readSign(row.read),
                      row.read.stateLabel ?? (row.read.unread ? unread : read),
                      {
                        "data-read-state": row.read.unread ? "unread" : "read",
                        // A mark changes the word in place: a screen reader says it.
                        "aria-live": "polite",
                      },
                    ),
                  ],
                ),
              ]
            : []),
          ...(place === "none"
            ? []
            : [
                stateElement(place, row.place.text, {
                  "data-reference-membership": row.place.kind,
                  ...(row.place.former ? { "data-former-place": "true" } : {}),
                  ...(row.place.title ? { title: row.place.title } : {}),
                }),
              ]),
        ],
      ),
      div(
        ["cc-card-actions"],
        [
          ...(row.read
            ? [
                column(
                  "read",
                  row.read.mark
                    ? [markButton(row.read.mark, row.read.unread)]
                    : [],
                ),
              ]
            : []),
          column("place", row.place.actions),
          column("official", [
            pageButton(
              "official",
              getString("action-official-page"),
              "globe",
              official,
            ),
          ]),
          column("openalex", [
            pageButton("openalex", "OpenAlex", "openalex", openAlex),
          ]),
          ...(row.views ? [column("views", [viewsButton(row.views)])] : []),
        ],
      ),
    ],
  };
}

/** Says of a row, which stays with its buttons, that its work is read or unread. */
export function markResultRow(
  row: HTMLElement,
  { unread, mark, stateLabel }: NonNullable<ResultRow["read"]>,
): void {
  const state = unread ? "unread" : "read";
  row.setAttribute("data-read-state", state);
  const said = row.querySelector(".cc-result-read > .cc-state")!;
  // Written only when it changes: a screen reader says each word written here.
  if (said.getAttribute("data-read-state") !== state) {
    said.setAttribute("data-read-state", state);
  }
  const sign = said.querySelector<HTMLElement>(".cc-state-sign")!;
  const next = readSign({ unread, stateLabel });
  if (sign.dataset.sign !== next) sign.dataset.sign = next;
  const text = stateLabel ?? getString(`result-${state}-label`);
  if (said.lastElementChild!.textContent !== text)
    said.lastElementChild!.textContent = text;
  const cell = row.querySelector('[data-column="read"]')!;
  const button = cell.querySelector("button");
  if (!mark) {
    button?.remove();
    return;
  }
  if (!button) {
    ztoolkit.UI.appendElement(markButton(mark, unread), cell);
    return;
  }
  setRowButton(button, mark.label, markSign(unread));
  for (const [name, value] of Object.entries(mark.attributes))
    button.setAttribute(name, value);
  marks.set(button, mark.press);
  // The press that led here has its answer.
  button.removeAttribute("aria-busy");
  button.removeAttribute("data-unread-disabled");
  button.disabled = false;
}

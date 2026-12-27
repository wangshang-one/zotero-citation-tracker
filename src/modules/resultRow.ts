/**
 * One row of a list of results, the same in the Citation and the Reference List
 * (doc/design/MAIN_WINDOW_DESIGN.md, "A result"): the title with its count, the
 * details, and a line with the state, the place in the library and the actions
 * in columns that all rows share. A column has the width of the widest word that
 * can stand in it, which its cells carry unseen, so nothing is measured and
 * nothing moves when a word changes.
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
import { authorsLine } from "./workCard";

/** A sign of the window (citationCenter.css). */
export type RowSign = "folder" | "plus" | "open-link";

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

/** What the last button of a row opens: the pages of the work and, where a
 * list offers them, its views. */
export function openRowButton(
  entries: readonly { label: string; command: () => void }[],
): TagElementProps {
  return rowButton(
    "open",
    getString("map-card-open"),
    "open-link",
    (button) =>
      openNativePopupMenuAtAnchor(
        button.ownerDocument!,
        button,
        entries as readonly NativePopupMenuEntry[],
      ),
    { attributes: { "aria-haspopup": "menu" }, disabled: !entries.length },
  );
}

/** What marks a work read or unread. */
export interface RowMark {
  readonly label: string;
  readonly attributes: Record<string, string>;
  readonly press: (button: HTMLButtonElement) => void;
}

/** What the button of a marked row does now; before that what it was built with. */
const marks = new WeakMap<HTMLButtonElement, RowMark["press"]>();

const markButton = ({ label, attributes, press }: RowMark): TagElementProps =>
  rowButton(
    "read",
    label,
    undefined,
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
  /** Date, venue and DOI. */
  readonly details: readonly string[];
  /** Listed versions of the same work, and what keeps it from being added. */
  readonly notes?: readonly TagElementProps[];
  /** Absent where a list has no unread state. */
  readonly read?: {
    readonly unread: boolean;
    readonly mark?: RowMark;
  };
  readonly place: {
    /** In a library; not in one; not known; without a DOI to know it by. */
    readonly kind: "local" | "absent" | "unknown" | "none";
    readonly text: string;
    /** Every place, for the tooltip. */
    readonly title?: string;
    readonly actions: readonly TagElementProps[];
  };
  readonly open: TagElementProps;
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
  open: [getString("map-card-open")],
});

const column = (
  name: "read" | "place" | "open",
  children: readonly TagElementProps[],
): TagElementProps =>
  div(["cc-result-column"], [...children], {
    "data-column": name,
    "data-words": columnWords()[name].join("\n"),
  });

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

/** A state with its dot, which says nothing that the word does not say. */
function stateElement(
  text: string,
  attributes: Record<string, string>,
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
        classList: ["cc-dot"],
        attributes: { "aria-hidden": "true" },
      },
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
  const details = [
    row.untitledId ?? "",
    authorsLine(row.authors),
    ...row.details,
  ].filter(Boolean);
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
      // A line breaks between the parts first.
      div(
        ["cc-card-meta"],
        details.map((text, index) =>
          span([], index < details.length - 1 ? `${text} · ` : text),
        ),
      ),
      ...(row.notes ?? []),
      div(
        ["cc-result-foot"],
        [
          div(
            ["cc-card-status"],
            [
              ...(row.read
                ? [
                    div(
                      ["cc-result-read"],
                      [
                        stateElement(row.read.unread ? unread : read, {
                          "data-read-state": row.read.unread
                            ? "unread"
                            : "read",
                        }),
                      ],
                      { "data-words": `${unread}\n${read}` },
                    ),
                  ]
                : []),
              stateElement(row.place.text, {
                "data-reference-membership": row.place.kind,
                ...(row.place.title ? { title: row.place.title } : {}),
              }),
            ],
          ),
          div(
            ["cc-card-actions"],
            [
              ...(row.read
                ? [
                    column(
                      "read",
                      row.read.mark ? [markButton(row.read.mark)] : [],
                    ),
                  ]
                : []),
              column("place", row.place.actions),
              column("open", [row.open]),
            ],
          ),
        ],
      ),
    ],
  };
}

/** Says of a row, which stays with its buttons, that its work is read or unread. */
export function markResultRow(
  row: HTMLElement,
  { unread, mark }: NonNullable<ResultRow["read"]>,
): void {
  const state = unread ? "unread" : "read";
  row.setAttribute("data-read-state", state);
  const said = row.querySelector(".cc-result-read > .cc-state")!;
  said.setAttribute("data-read-state", state);
  said.lastElementChild!.textContent = getString(`result-${state}-label`);
  const cell = row.querySelector('[data-column="read"]')!;
  const button = cell.querySelector("button");
  if (!mark) {
    button?.remove();
    return;
  }
  if (!button) {
    ztoolkit.UI.appendElement(markButton(mark), cell);
    return;
  }
  button.querySelector("[data-row-label]")!.textContent = mark.label;
  for (const [name, value] of Object.entries(mark.attributes))
    button.setAttribute(name, value);
  marks.set(button, mark.press);
  // The press that led here has its answer.
  button.removeAttribute("aria-busy");
  button.removeAttribute("data-unread-disabled");
  button.disabled = false;
}

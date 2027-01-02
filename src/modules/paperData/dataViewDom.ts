import type { FluentMessageId } from "../../../typings/i10n";
import { getString } from "../../utils/locale";
import { htmlElement } from "../windowDom";
import { yearOf } from "./chartModel";
import {
  FIRST_FIELDS,
  type Computed,
  type Doubt,
  type FieldBody,
  type PaperPath,
  type Place,
  type Snapshot,
  type Value,
} from "./contract";
import { showComputed, showValue } from "./typedValue";
import type {
  DataDesk,
  DeskAnswer,
  DeskView,
  PlaceAnswer,
} from "./viewContract";

export const words = (key: string, args?: Record<string, string | number>) =>
  getString(`data-view-${key}` as FluentMessageId, { args });

export type Target = { paper: PaperPath; object: string | null };
export function identify(element: HTMLElement, { paper, object }: Target) {
  element.dataset.paper = paper;
  if (object !== null) element.dataset.object = object;
}
export const sameTarget = (a: Target | null, b: Target | null) =>
  a?.paper === b?.paper && a?.object === b?.object;

export function missingResultText(view: DeskView, { paper, object }: Target) {
  const seen = view.open;
  const review = seen?.toLookAt.find((item) => item.paper === paper);
  if (review?.conflicts.some((conflict) => conflict.object === object))
    return words("state-conflict");
  if (object && review?.locked.includes(object)) return words("state-locked");
  return words(
    seen?.papers.some((member) => member.paper === paper)
      ? "state-result-removed"
      : "state-result-unavailable",
  );
}

export const paperName = (snapshot: Snapshot | null) =>
  snapshot?.title || words("unknown-paper");

export const authorYear = (snapshot: Snapshot | null) =>
  [snapshot?.firstAuthor, yearOf(snapshot)].filter(Boolean).join(" ");

export type ResultSubject = Target & {
  snapshot: Snapshot | null;
  name: string;
};

export const resultName = (snapshot: Snapshot | null, name: string) =>
  [authorYear(snapshot), name || words("by-hand")].filter(Boolean).join(" · ");

export function fieldName(fields: Record<string, FieldBody>, field: string) {
  const name = fields[field]?.name;
  if (!name) return words("unknown-field");
  return name === FIRST_FIELDS[field]?.name ? words(`field-${field}`) : name;
}

export const valueText = (value: Value | null): string =>
  !value
    ? words("unread-value")
    : value.kind === "not-reported"
      ? words("unreported-value")
      : value.kind === "open"
        ? openText(value, valueText)
        : showValue(value);

const openText = (
  { answers, against }: Extract<Value, { kind: "open" }>,
  text: (value: Value) => string,
) =>
  words("open-value", {
    answers: [
      answers.map(({ value }) => text(value)).join(" / "),
      ...(against?.length ? [words("conflicting-evidence")] : []),
    ].join(" · "),
  });

export function choiceText(field: string, choice: string) {
  const type = FIRST_FIELDS[field]?.type;
  return type?.kind === "choice" && type.choices.includes(choice)
    ? words(`choice-${choice.toLowerCase().replaceAll(" ", "-")}`)
    : choice;
}

export const displayedValue = (field: string, value: Value | null): string =>
  value?.kind === "choice"
    ? choiceText(field, value.choice)
    : value?.kind === "open"
      ? openText(value, (answer) => displayedValue(field, answer))
      : valueText(value);

export const computedText = (computed: Computed, field: FieldBody) =>
  `${showComputed(computed, field)} · ${words("computed")}`;

export function actionSign(
  document: Document,
  button: HTMLButtonElement,
  sign: "page" | "previous" | "next" | "close" | "✓",
) {
  const icon = htmlElement(document, "span", sign === "✓" ? sign : undefined);
  if (sign !== "✓") icon.className = `data-button-sign data-sign-${sign}`;
  icon.setAttribute("aria-hidden", "true");
  button.classList.add("data-signed-action");
  button.prepend(icon);
  return button;
}

export function statusLine(document: Document, text: string, answer?: string) {
  const line = htmlElement(document, "div", text);
  line.setAttribute("role", "status");
  if (answer) line.dataset.answer = answer;
  return line;
}

export function stateMark(
  document: Document,
  state: string,
  label = words(`state-${state}`),
) {
  const sign = { checked: "✓", "not-checked": "○", doubtful: "⚠", locked: "◇" }[
    state
  ];
  const mark = htmlElement(document, "span");
  mark.dataset.state = state;
  if (sign) {
    const icon = htmlElement(document, "span", sign);
    icon.setAttribute("aria-hidden", "true");
    mark.append(icon, " ");
  }
  mark.append(htmlElement(document, "span", label));
  return mark;
}

export interface DataDrawing {
  document: Document;
  desk: DataDesk;
  view: DeskView;
  redraw(): void;
  button(
    act: string,
    run: () => void,
    options?: {
      text?: string;
      disabled?: boolean;
      needsWrite?: boolean;
      writes?: boolean;
    },
  ): HTMLButtonElement;
  act(
    run: () => Promise<DeskAnswer>,
    subject?: ResultSubject,
    renewsCard?: boolean,
  ): Promise<DeskAnswer | undefined>;
  ask(text: string, yes: () => void): void;
  open(target: Target, edit?: boolean, action?: "check" | "remove"): void;
  place(key: string, paper: PaperPath, place: Place): void;
  tell(text: string): void;
  picks(entry: string): Set<string>;
}

export function drawDoubts(
  document: Document,
  owner: HTMLElement,
  doubts: Doubt[],
) {
  // What was found for an answer of an open value stands with that answer.
  for (const { reason } of doubts.filter(
    ({ answer }) => answer === undefined,
  )) {
    const line = htmlElement(document, "div", `⚠ ${words(`doubt-${reason}`)}`);
    line.className = "data-doubt";
    owner.append(line);
  }
}

export function placeControl(
  drawing: DataDrawing,
  owner: HTMLElement,
  key: string,
  paper: PaperPath,
  place: Place,
  pageAction?: { file?: number },
) {
  owner.dataset.place = key;
  const label = words(pageAction ? "open-page" : "page", {
    page: place.label || String(place.page + 1),
  });
  const part = place.part?.match(/^(fig(?:ure)?\.?|table)\s+(.+)$/i);
  const reference = pageAction
    ? pageAction.file && words("pdf-number", { number: pageAction.file })
    : part
      ? words(
          part[1].toLowerCase().startsWith("fig") ? "figure" : "table-part",
          {
            number: part[2],
          },
        )
      : place.part;
  const button = drawing.button(
    "open-place",
    () => drawing.place(key, paper, place),
    {
      text: reference ? `${label} · ${reference}` : label,
    },
  );
  if (!pageAction) button.classList.add("data-page-link");
  owner.append(actionSign(drawing.document, button, "page"));
}

export function placeStatus(document: Document, answer: PlaceAnswer) {
  const line = statusLine(document, words(`place-${answer}`), answer);
  line.classList.add("data-place-answer");
  return line;
}

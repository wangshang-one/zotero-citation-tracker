import { htmlElement } from "../windowDom";
import { snapshotOf, valueOf } from "./chartModel";
import type { FieldBody, Snapshot } from "./contract";
import type { DatasetView, ShownPaper, ShownRow } from "./viewContract";
import { convert } from "./values";
import {
  authorYear,
  computedText,
  displayedValue,
  identify,
  fieldName,
  paperName,
  sameTarget,
  stateMark,
  words,
  type DataDrawing,
} from "./dataViewDom";

export interface Sort {
  column: string;
  descending: boolean;
}

function paperLabel(snapshot: Snapshot | null) {
  return authorYear(snapshot) || paperName(snapshot);
}
/** Beside its title a paper is named by author and year alone. */
const besideTitle = (snapshot: Snapshot | null) =>
  snapshot ? authorYear(snapshot) || "—" : "";

const paperState = (paper: ShownPaper) =>
  paper.library === "gone"
    ? "gone"
    : paper.twins?.duplicate
      ? "duplicate"
      : paper.state;

type Key = string | number | null;
/** In the order of the keys; what has none stands last, whatever the direction. */
const byKey = <T>(list: T[], keyOf: (one: T) => Key, descending: boolean) =>
  list
    .map((one) => ({ one, key: keyOf(one) }))
    .sort((a, b) => {
      if (a.key === null) return b.key === null ? 0 : 1;
      if (b.key === null) return -1;
      const order =
        typeof a.key === "number" && typeof b.key === "number"
          ? a.key - b.key
          : String(a.key).localeCompare(String(b.key));
      return descending ? -order : order;
    })
    .map(({ one }) => one);
export const filledColumns = (
  seen: DatasetView,
  fields: Record<string, FieldBody>,
) =>
  new Set(
    seen.body.fields.filter((field) =>
      seen.rows.some(
        ({ row }) =>
          Object.hasOwn(row.point.values, field) ||
          valueOf(row, field, fields).computed !== null,
      ),
    ),
  );

export function sortedRows(
  drawing: DataDrawing,
  seen: DatasetView,
  sort?: Sort,
) {
  if (!sort) return seen.rows;
  const { column, descending } = sort;
  const papers =
    column === "@paper" || column === "@title"
      ? new Map(seen.papers.map((paper) => [paper.paper, paper]))
      : null;
  const field = drawing.view.fields[column];
  const key = ({ row }: ShownRow) => {
    if (column === "@state") return words(`state-${row.state}`);
    if (papers) {
      const item = papers.get(row.paper);
      const snapshot = snapshotOf(row, item ? [item] : []);
      return column === "@title"
        ? snapshot.title || null
        : authorYear(snapshot) || null;
    }
    const { reported, computed } = valueOf(row, column, drawing.view.fields);
    const value = reported?.value;
    if (!value) return computed?.value.value ?? null;
    return value.kind === "number" && field
      ? (convert(value, field)?.value ?? null)
      : displayedValue(column, value);
  };
  return byKey(seen.rows, key, descending);
}

/** The papers without a result follow the heads that say something of them. */
function sortedPapers(papers: ShownPaper[], sort?: Sort) {
  const keys: Record<string, (paper: ShownPaper) => Key> = {
    "@state": (paper) => words(`state-${paperState(paper)}`),
    "@paper": ({ snapshot }) => authorYear(snapshot) || null,
    "@title": ({ snapshot }) => snapshot?.title || null,
  };
  const key = sort && keys[sort.column];
  return key ? byKey(papers, key, sort.descending) : papers;
}

export function drawTable(
  drawing: DataDrawing,
  seen: DatasetView,
  rows: ShownRow[],
  fields: string[],
  sort: Sort | undefined,
  chooseSort: (column: string) => void,
  focusPaper: (paper: string) => void,
) {
  const { document, view, button } = drawing;
  const table = htmlElement(document, "table");
  table.setAttribute("aria-label", words("view-table"));
  const head = htmlElement(document, "thead");
  const header = htmlElement(document, "tr");
  const body = htmlElement(document, "tbody");
  head.append(header);
  table.append(head, body);
  // Without a column of values the titles take their room.
  const titled = !fields.length;
  if (titled) table.classList.add("data-titled");
  for (const column of [
    "@state",
    "@paper",
    ...(titled ? ["@title"] : fields),
  ]) {
    const cell = htmlElement(document, "th");
    const active = sort?.column === column;
    const sortWord = sort?.descending ? "descending" : "ascending";
    cell.scope = "col";
    if (active) cell.setAttribute("aria-sort", sortWord);
    if (!column.startsWith("@")) cell.dataset.field = column;
    if (column === "@paper") cell.classList.add("data-paper-column");
    const name = column.startsWith("@")
      ? words(column.slice(1))
      : fieldName(view.fields, column);
    if (view.fields[column]?.type.kind === "number")
      cell.classList.add("data-number");
    cell.append(
      button("sort", () => chooseSort(column), {
        text: active ? `${name} ${sort?.descending ? "↓" : "↑"}` : name,
      }),
    );
    header.append(cell);
  }
  const papers = new Map(seen.papers.map((paper) => [paper.paper, paper]));
  const represented = new Set<string>();
  const handDrafts = new Set(
    view.drafts
      .filter(({ object }) => object === null)
      .map(({ paper }) => paper),
  );
  for (const { row, draft } of rows) {
    const item = papers.get(row.paper);
    represented.add(row.paper);
    const tr = htmlElement(document, "tr");
    identify(tr, row);
    tr.dataset.state = row.state;
    tr.setAttribute("aria-selected", String(sameTarget(view.card, row)));
    tr.tabIndex = 0;
    const open = () => drawing.open(row);
    tr.addEventListener("click", open);
    tr.addEventListener("keydown", (event) => {
      const { key } = event as KeyboardEvent;
      if (event.target === tr && (key === "Enter" || key === " ")) {
        event.preventDefault();
        open();
      }
    });
    const state = htmlElement(document, "td");
    state.append(
      stateMark(
        document,
        row.state,
        row.checkedBefore
          ? words("state-checked-added", { count: row.added.length })
          : undefined,
      ),
    );
    if (Object.values(row.versions).includes("preprint"))
      state.append(htmlElement(document, "div", words("version-preprint")));
    if (draft) state.append(htmlElement(document, "div", words("unsaved")));
    if (item?.locked) state.append(stateMark(document, "locked"));
    const snapshot = snapshotOf(row, item ? [item] : []);
    const paper = htmlElement(
      document,
      "td",
      titled ? besideTitle(snapshot) : paperLabel(snapshot),
    );
    if (authorYear(snapshot)) paper.classList.add("data-paper-column");
    paper.title = snapshot.title;
    const operation = row.point.values["operation-mode"]?.value;
    if (
      row.point.name &&
      (operation?.kind !== "choice" || row.point.name !== operation.choice)
    )
      paper.append(htmlElement(document, "small", row.point.name));
    if (item?.twins?.papers.length)
      paper.append(twins(drawing, seen, rows, item.twins.papers, focusPaper));
    tr.append(state, paper);
    if (titled) {
      const cell = htmlElement(document, "td");
      cell.append(titleLine(document, snapshot));
      tr.append(cell);
    }
    for (const field of fields) {
      const value = row.point.values[field]?.value;
      const { reported, computed } = valueOf(row, field, view.fields);
      const calculated = reported ? null : computed;
      const text = calculated
        ? computedText(calculated, view.fields[field])
        : value
          ? displayedValue(field, value)
          : "—";
      const cell = htmlElement(document, "td");
      if (calculated) {
        const line = htmlElement(document, "em", text);
        line.className = "data-computed";
        cell.append(line);
      } else cell.textContent = text;
      cell.dataset.field = field;
      if (view.fields[field]?.type.kind === "number")
        cell.classList.add("data-number");
      if (
        (calculated ?? reported)?.state === "doubtful" ||
        (!calculated && row.doubts.some((doubt) => doubt.field === field))
      ) {
        cell.prepend("⚠ ");
        cell.title = words("state-doubtful");
        cell.setAttribute("aria-label", `${words("state-doubtful")}: ${text}`);
        cell.classList.add("data-doubt");
      }
      tr.append(cell);
    }
    body.append(tr);
  }
  for (const paper of sortedPapers(seen.papers, sort)) {
    const handDraft = handDrafts.has(paper.paper);
    if (represented.has(paper.paper) && paper.library !== "gone" && !handDraft)
      continue;
    const row = htmlElement(document, "tr");
    identify(row, { paper: paper.paper, object: null });
    row.dataset.state = paper.state;
    row.setAttribute(
      "aria-selected",
      String(sameTarget(view.card, { paper: paper.paper, object: null })),
    );
    row.tabIndex = -1;
    const state = htmlElement(document, "td");
    state.append(stateMark(document, paperState(paper)));
    if (paper.library === "there" && !paper.pdfs)
      state.append(htmlElement(document, "div", words("no-pdf")));
    if (paper.locked) state.append(" ", stateMark(document, "locked"));
    if (handDraft) state.append(htmlElement(document, "div", words("unsaved")));
    const title = htmlElement(document, "td", besideTitle(paper.snapshot));
    if (paper.snapshot) title.title = paper.snapshot.title;
    if (authorYear(paper.snapshot)) title.classList.add("data-paper-column");
    const controls = htmlElement(document, "td");
    const line = titleLine(document, paper.snapshot);
    const actions = htmlElement(document, "div");
    actions.className = "data-actions";
    line.append(actions);
    controls.append(line);
    controls.colSpan = Math.max(fields.length, 1);
    if (!paper.locked) {
      if (
        handDraft ||
        (paper.library === "there" && !represented.has(paper.paper))
      )
        actions.append(
          button(
            "by-hand",
            () => drawing.open({ paper: paper.paper, object: null }),
            { needsWrite: true },
          ),
        );
      actions.append(
        button(
          "take-out",
          () => void drawing.act(() => drawing.desk.takeOut(seen, paper.paper)),
          { writes: true },
        ),
      );
    }
    if (paper.twins?.papers.length)
      controls.append(
        twins(drawing, seen, rows, paper.twins.papers, focusPaper),
      );
    row.append(state, title, controls);
    body.append(row);
  }
  return table;
}

/** The title of a paper on one line, in full under the pointer, with room behind it. */
function titleLine(document: Document, snapshot: Snapshot | null) {
  const line = htmlElement(document, "div");
  line.className = "data-title-line";
  const title = htmlElement(
    document,
    "span",
    snapshot ? paperName(snapshot) : "",
  );
  title.title = title.textContent!;
  line.append(title);
  return line;
}

function twins(
  drawing: DataDrawing,
  seen: DatasetView,
  rows: ShownRow[],
  other: string[],
  focusPaper: (paper: string) => void,
) {
  const list = htmlElement(drawing.document, "div");
  list.append(htmlElement(drawing.document, "small", words("same-doi")));
  for (const paper of other) {
    const member = seen.papers.find((other) => other.paper === paper);
    const row = rows.find(({ row }) => row.paper === paper)?.row;
    if (member) {
      const control = drawing.button("other-paper", () => {
        if (row) drawing.open(row);
        else focusPaper(paper);
      });
      control.addEventListener("click", (event) => event.stopPropagation());
      if (member.snapshot) control.title = member.snapshot.title;
      list.append(control);
    } else
      list.append(
        htmlElement(drawing.document, "small", words("other-outside")),
      );
  }
  return list;
}

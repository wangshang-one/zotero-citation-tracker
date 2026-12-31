import { htmlElement } from "../windowDom";
import {
  drawFigure,
  figureFile,
  FIGURE_HEIGHT,
  FIGURE_WIDTH,
  marksAt,
} from "./chartFigure";
import { chartOf, firstChart, snapshotOf, valueOf, yearOf } from "./chartModel";
import {
  authorYear,
  choiceText,
  computedText,
  fieldName,
  identify,
  paperName,
  resultName,
  valueText,
  words,
  type DataDrawing,
} from "./dataViewDom";
import { same } from "./shapes";
import { unitFactor, unitsOf } from "./values";
import type {
  Chart,
  ChartView,
  DatasetView,
  Figure,
  FigureOutput,
  Mark,
  NotDrawn,
} from "./viewContract";
import type { FieldBody, Row } from "./contract";
import { figureName, figurePicture } from "./zoteroFigure";

export type ChartSheet = "chart-notes" | "export" | "chart-choice";
export interface DrawnMark {
  dataset: string;
  mark: Mark;
  axes: Chart;
  author: string | null;
  year: number | null;
  text: string;
}

export const chartIn = (
  seen: DatasetView,
  fields: Record<string, FieldBody>,
  chart = seen.body.chart ?? firstChart(seen.body, fields),
) =>
  chart &&
  chartOf(
    seen.rows.map(({ row }) => row),
    chart,
    fields,
    seen.papers,
  );

export function compareMark(
  point: DrawnMark,
  seen: DatasetView | null,
  fields: Record<string, FieldBody>,
) {
  const row =
    seen?.object === point.dataset
      ? seen.rows.find(
          ({ row }) =>
            row.object === point.mark.object && row.paper === point.mark.paper,
        )?.row
      : undefined;
  if (!row || !seen) return "gone";
  const snapshot = snapshotOf(row, seen.papers);
  const now = chartOf([row], point.axes, fields, seen.papers).marks[0];
  return now &&
    now.entry === point.mark.entry &&
    same(now.x, point.mark.x) &&
    same(now.y, point.mark.y) &&
    snapshot.firstAuthor === point.author &&
    yearOf(snapshot) === point.year
    ? "same"
    : "changed";
}

function describeMark(
  seen: DatasetView,
  view: ChartView,
  mark: Mark,
  row: Row,
  fields: Record<string, FieldBody>,
): DrawnMark {
  const { chart } = view;
  const snapshot = snapshotOf(row, seen.papers);
  const amount = (id: string, useComputed: boolean) => {
    const { reported, computed } = valueOf(row, id, fields);
    return useComputed && computed
      ? computedText(computed, fields[id])
      : valueText(reported?.value ?? null);
  };
  const group = mark.group === null ? null : view.groups[mark.group];
  const name = row.point.name;
  let groupText = "";
  if (group?.kind === "value") {
    const label =
      chart.group === null ? group.name : choiceText(chart.group, group.name);
    if (name !== group.name && name !== label) groupText = label;
  } else if (group) {
    groupText = words(`chart-${group.kind}`);
  }
  return {
    dataset: seen.object,
    mark,
    axes: chart,
    author: snapshot.firstAuthor,
    year: yearOf(snapshot),
    text: [
      amount(chart.y, mark.y.computed),
      chart.x === "year" ? "" : amount(chart.x, mark.x.computed),
      authorYear(snapshot) || paperName(snapshot),
      name || words("by-hand"),
      groupText,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}

interface ChartActions {
  writable: boolean;
  focus: string | null;
  remember(object: string | null): void;
  open(mark: DrawnMark): void;
  show(sheet: ChartSheet, objects?: string[]): void;
}
let optionId = 0;

function chartSurface(
  drawing: DataDrawing,
  figure: Figure,
  points: DrawnMark[],
  actions: ChartActions,
  element: HTMLElement,
) {
  const { document } = drawing;
  element.tabIndex = 0;
  element.setAttribute("role", "listbox");
  element.setAttribute("aria-label", words("view-chart"));
  const picture = htmlElement(document, "div");
  picture.setAttribute("aria-hidden", "true");
  picture.append(figure.svg);
  const overlay = htmlElement(document, "div");
  overlay.className = "data-chart-over";
  element.append(picture, overlay);
  const id = `data-chart-option-${++optionId}`;
  let focus = points.findIndex(({ mark }) => mark.object === actions.focus);
  let pointed: number | null = null;
  const update = () => {
    const focused = document.activeElement === element;
    const index = focused ? focus : (pointed ?? -1);
    overlay.replaceChildren();
    element.removeAttribute("aria-activedescendant");
    if (index < 0) return;
    const { at } = figure.marks[index];
    const { mark, text } = points[index];
    const ring = htmlElement(document, "div");
    ring.className = "data-chart-ring";
    ring.setAttribute("aria-hidden", "true");
    ring.style.left = `${(at.x / FIGURE_WIDTH) * 100}%`;
    ring.style.top = `${(at.y / FIGURE_HEIGHT) * 100}%`;
    const label = htmlElement(document, "div", text);
    label.className = "data-chart-text";
    label.id = id;
    label.dataset.object = mark.object;
    label.setAttribute("role", "option");
    label.setAttribute("aria-selected", "true");
    label.style.setProperty("--data-chart-x", ring.style.left);
    label.style.setProperty("--data-chart-y", ring.style.top);
    if (at.y > FIGURE_HEIGHT / 2) label.dataset.above = "";
    overlay.append(ring, label);
    if (focused) element.setAttribute("aria-activedescendant", id);
  };
  const aim = (event: MouseEvent, reach: number) => {
    const matrix = figure.svg.getScreenCTM();
    if (!matrix) return [];
    const position = figure.svg.createSVGPoint();
    position.x = event.clientX;
    position.y = event.clientY;
    return marksAt(figure, position.matrixTransform(matrix.inverse()), reach);
  };
  const pick = (index: number) => {
    focus = index;
    actions.remember(points[index]?.mark.object ?? null);
  };
  element.addEventListener("focus", () => {
    if (pointed !== null) pick(pointed);
    else if (focus < 0 && actions.focus === null) pick(0);
    update();
  });
  element.addEventListener("blur", update);
  element.addEventListener("pointermove", (event) => {
    const index = aim(event as MouseEvent, 14)[0] ?? null;
    if (index !== null && document.activeElement === element && focus !== index)
      pick(index);
    else if (pointed === index) return;
    pointed = index;
    update();
  });
  element.addEventListener("pointerleave", () => {
    pointed = null;
    update();
  });
  element.addEventListener("mousedown", (event) => {
    // Preserve the current focus if the press lands in empty space.
    if ((event as MouseEvent).button === 0) event.preventDefault();
  });
  element.addEventListener("click", (event) => {
    const close = aim(event as MouseEvent, 6);
    if (close.length > 1)
      actions.show(
        "chart-choice",
        close.map((index) => points[index].mark.object),
      );
    else {
      const [index] = aim(event as MouseEvent, 14);
      if (index === undefined) return;
      pick(index);
      actions.open(points[index]);
    }
  });
  element.addEventListener("keydown", (event) => {
    const last = points.length - 1;
    const { key } = event as KeyboardEvent;
    if (key === "Home") pick(0);
    else if (key === "End") pick(last);
    else if (key === "ArrowRight" || key === "ArrowDown")
      pick(Math.min(last, focus + 1));
    else if (key === "ArrowLeft" || key === "ArrowUp")
      pick(Math.max(0, focus - 1));
    else if (key === "Enter" && focus >= 0) actions.open(points[focus]);
    else return;
    event.preventDefault();
    update();
  });
}

const REASONS: NotDrawn[] = [
  "no-x",
  "no-y",
  "no-year",
  "not-on-log",
  "no-number",
];

export function drawChart(
  drawing: DataDrawing,
  seen: DatasetView,
  actions: ChartActions,
) {
  const { document, view, button, act, desk } = drawing;
  const { fields } = view;
  const chart = chartIn(seen, fields);
  const rows = new Map(seen.rows.map(({ row }) => [row.object, row]));
  const points =
    chart?.marks.map((mark) =>
      describeMark(seen, chart, mark, rows.get(mark.object)!, fields),
    ) ?? [];
  const figure = chart?.marks.length
    ? drawFigure(document, chart, fields)
    : null;
  const missed = chart?.notDrawn ?? [];
  const conflicts = seen.toLookAt.reduce(
    (count, { conflicts }) => count + conflicts.length,
    0,
  );
  const notShown = missed.length + conflicts;
  const counts =
    chart &&
    (["y", "x"] as const).flatMap((axis) => {
      if (axis === "x" && chart.chart.x === "year") return [];
      const name = fieldName(fields, chart.chart[axis]);
      const about = chart.marks.filter((mark) => {
        const { extent } = mark[axis];
        return extent.kind === "point" && extent.about;
      }).length;
      const computed = chart.marks.filter((mark) => mark[axis].computed).length;
      return [
        { key: `about-${axis}`, word: "chart-about-count", name, count: about },
        {
          key: `computed-${axis}`,
          word: "chart-computed-count",
          name,
          count: computed,
        },
      ];
    });
  const notes = notShown
    ? words("not-shown", { count: notShown })
    : counts && counts.some(({ count }) => count)
      ? words("about-points")
      : "";
  const bar = htmlElement(document, "div");
  bar.className = "data-toolbar data-chart-bar";
  const element = htmlElement(document, "div");
  element.className = "data-chart";
  if (figure) chartSurface(drawing, figure, points, actions, element);
  else {
    element.tabIndex = -1;
    element.append(
      htmlElement(
        document,
        "p",
        words(chart ? "chart-empty" : "chart-no-field"),
      ),
    );
  }
  if (chart) {
    const current = chart.chart;
    const numeric = seen.body.fields.filter(
      (id) => fields[id]?.type.kind === "number",
    );
    const fieldOption = (id: string): [string, string] => [
      id,
      fieldName(fields, id),
    ];
    const yType = fields[current.y].type;
    const select = (
      key: keyof Chart,
      options: [string, string][],
      selected: string,
      change: (value: string) => Partial<Chart>,
    ) => {
      const input = htmlElement(document, "select");
      const label = htmlElement(document, "label", words(`chart-${key}`));
      input.dataset.input = `chart-${key}`;
      input.disabled = !actions.writable || options.length === 0;
      for (const [value, text] of options) {
        const item = htmlElement(document, "option", text);
        item.value = value;
        input.append(item);
      }
      input.value = selected;
      input.addEventListener("change", () => {
        const value = input.value;
        input.value = selected;
        if (!input.disabled && value !== selected)
          void act(() =>
            desk.saveDataset(seen.object, {
              ...seen.body,
              chart: { ...current, ...change(value) },
            }),
          );
      });
      label.append(input);
      bar.append(label);
    };
    select("y", numeric.map(fieldOption), current.y, (y) => {
      const { type } = fields[y];
      return type.kind === "number"
        ? {
            y,
            unit: type.unit,
            scale: type.quantity === "power" ? "log" : "linear",
          }
        : {};
    });
    select(
      "unit",
      yType.kind === "number"
        ? unitsOf(yType.quantity).map((unit): [string, string] => {
            const chosen = current.unit;
            const label =
              chosen &&
              unitFactor(chosen, yType.quantity) ===
                unitFactor(unit, yType.quantity)
                ? chosen
                : unit;
            return [label, label];
          })
        : [],
      current.unit ?? "",
      (unit) => ({ unit }),
    );
    select(
      "scale",
      [
        ["linear", words("chart-linear")],
        ["log", words("chart-log")],
      ],
      current.scale,
      (scale) => ({ scale: scale === "log" ? "log" : "linear" }),
    );
    select(
      "x",
      [["year", words("chart-year")], ...numeric.map(fieldOption)],
      current.x,
      (x) => ({ x }),
    );
    select(
      "group",
      [
        ["", words("chart-no-group")],
        ...Object.keys(fields)
          .filter((id) => fields[id].type.kind !== "number")
          .map(fieldOption),
      ],
      current.group ?? "",
      (group) => ({ group: group || null }),
    );
  }
  if (notes)
    bar.append(
      button("chart-notes", () => actions.show("chart-notes"), { text: notes }),
    );
  bar.append(
    button("export", () => actions.show("export"), { disabled: !figure }),
  );
  return {
    bar,
    element,
    figure,
    notes,
    points,
    drawNotes(
      box: HTMLElement,
      openResult: (row: Row) => void,
      showLook: () => void,
    ) {
      for (const reason of REASONS) {
        const items = missed.filter((item) => item.reason === reason);
        if (!items.length) continue;
        const section = htmlElement(document, "section");
        section.dataset.reason = reason;
        section.append(
          htmlElement(
            document,
            "h3",
            words(`chart-${reason}`, { count: items.length }),
          ),
        );
        for (const { object } of items) {
          const row = rows.get(object)!;
          const item = button("open-result", () => openResult(row), {
            text: resultName(snapshotOf(row, seen.papers), row.point.name),
          });
          identify(item, row);
          section.append(item);
        }
        box.append(section);
      }
      if (conflicts) {
        const section = htmlElement(document, "section");
        section.dataset.reason = "conflict";
        section.append(
          htmlElement(
            document,
            "h3",
            words("chart-conflicts", { count: conflicts }),
          ),
          button("show-look", showLook),
        );
        box.append(section);
      }
      for (const { key, word, name, count } of counts ?? [])
        if (count) {
          const line = htmlElement(document, "p", words(word, { name, count }));
          line.dataset.count = key;
          box.append(line);
        }
    },
  };
}

export async function exportFigure(
  figure: Figure,
  dataset: string,
  kind: "svg" | "png" | "copy",
  output: FigureOutput,
) {
  const name = figureName(dataset);
  try {
    const bytes =
      kind === "svg"
        ? new TextEncoder().encode(figureFile(figure))
        : await figurePicture(figure);
    if (kind === "copy") {
      await output.copy(bytes);
      return words("figure-copied");
    }
    const saved = await output.save(name, kind, bytes);
    if (!saved) return null;
    if (!saved.whole) return words("figure-unfinished", { file: saved.name });
    return saved.asChosen
      ? words("figure-saved")
      : words("figure-saved-as", { file: saved.name });
  } catch {
    return words(kind === "copy" ? "figure-not-copied" : "figure-not-saved");
  }
}

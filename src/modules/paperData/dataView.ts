import { htmlElement } from "../windowDom";
import { surfaceGround, type GroundLayer } from "../surfaceGround";
import { PaneFooter } from "../paneFooter";
import { drawCard } from "./dataViewCard";
import {
  compareMark,
  drawChart,
  exportFigure,
  type ChartSheet,
  type DrawnMark,
} from "./dataViewChart";
import {
  placeStatus,
  fieldName,
  resultName,
  sameTarget,
  statusLine,
  words,
  type DataDrawing,
  type ResultSubject,
  type Target,
} from "./dataViewDom";
import {
  drawDatasets,
  drawDrafts,
  drawProposal,
  drawSources,
  keepProposalChoices,
  proposalWithTicks,
} from "./dataViewLists";
import { drawLook } from "./dataViewLook";
import {
  drawTable,
  filledColumns,
  sortedRows,
  type Sort,
} from "./dataViewTable";
import type {
  AddSource,
  CardView,
  DataDesk,
  DatasetView,
  DeskAnswer,
  DeskView,
  FigureOutput,
  PlaceAnswer,
  Proposal,
} from "./viewContract";
import { zoteroSources, type PaperSources } from "./zoteroDesk";
import { zoteroFigureOutput } from "./zoteroFigure";

export interface DataView {
  element: HTMLElement;
  show(): void;
  hide(): void;
  close(): void;
}

const FIRST_COLUMNS = [
  "gain-medium",
  "operation-mode",
  "wavelength",
  "output-power",
  "slope-efficiency-incident",
  "slope-efficiency-absorbed",
  "slope-efficiency",
  "pulse-duration",
  "repetition-rate",
];

type Sheet =
  | "new-dataset"
  | "columns"
  | "drafts"
  | "add-papers"
  | "allowed"
  | "proposal"
  | ChartSheet;

const answerText = (text: string, subject?: string) =>
  subject ? words("answer-for-result", { subject, text }) : text;

export function createDataView(
  document: Document,
  desk: DataDesk,
  sources: PaperSources = zoteroSources(),
  output: FigureOutput = zoteroFigureOutput(document),
): DataView {
  const window = document.defaultView!;
  const element = htmlElement(document, "div");
  element.className = "data-view";
  element.hidden = true;
  const positions = new Map<string, { left: number; top: number }>();
  const sorts = new Map<string, Sort>();
  const hiddenColumns = new Map<string, Set<string>>();
  const placeAnswers = new Map<string, PlaceAnswer>();
  const pendingPlaces = new Map<string, symbol>();
  const fieldPicks = new Map<string, Set<string>>();
  const chartDatasets = new Set<string>();
  const chartFocus = new Map<string, string>();
  let choices: string[] = [];
  let markVisit: { point: DrawnMark; first: boolean; changed: boolean } | null =
    null;
  let ground: ReturnType<typeof surfaceGround> | undefined;
  let shown = false;
  let closed = false;
  let frame: number | null = null;
  let composing = false;
  let editing: Target | null = null;
  let displayedCard: CardView | null = null;
  let returnTo: Target | null = null;
  let promptFocus = "";
  let openingFocus: {
    target: Target;
    selector: string;
    settled: boolean;
  } | null = null;
  let looking = false;
  let sheet: Sheet | null = null;
  let sheetTurn = 0;
  let savingDataset = false;
  let question: { text: string; yes(): void } | null = null;
  let datasetName = "";
  let collections = false;
  let proposal: Proposal | null = null;
  const proposalChoices = new Map<string, boolean>();
  let proposalSource: AddSource | null = null;
  let accepting: Proposal | null = null;
  let proposalFrom: "allowed" | "add-papers" = "add-papers";
  let sourceNotice = "";
  let viewNotice = "";
  let exportEnds: { text: string; shown: boolean }[] = [];
  let request: symbol | null = null;
  let answer: { result: DeskAnswer; subject?: string } | null = null;
  let lastActMayBeThere = false;
  let actNumber = 0;
  let cardVisit = 0;
  let retrying = false;
  let dataset: string | null = null;

  function redraw() {
    if (!shown || closed || frame !== null || composing) return;
    frame = window.requestAnimationFrame(draw);
  }

  function clearShownExportEnds() {
    exportEnds = exportEnds.filter(({ shown }) => !shown);
  }

  function open(target: Target, edit = false, action?: "check" | "remove") {
    clearShownExportEnds();
    markVisit = null;
    resetPlaces();
    displayedCard = null;
    returnTo = null;
    editing = edit || target.object === null ? target : null;
    const selector =
      target.object === null
        ? '[data-input="point-name"]'
        : edit
          ? ".data-card .data-field :is(input, select)"
          : action
            ? `.data-card [data-act="${action}"]:not(:disabled)`
            : '[role="dialog"][data-paper]';
    const opening = { target, selector, settled: false };
    openingFocus = opening;
    promptFocus = "";
    answer = null;
    viewNotice = "";
    actNumber++;
    cardVisit++;
    desk.openCard(target);
    void desk
      .settled()
      .catch(() => {})
      .then(() => {
        if (openingFocus !== opening) return;
        opening.settled = true;
        redraw();
      });
  }

  function goneFromChart() {
    closeCard();
    promptFocus = ".data-chart";
    answer = null;
    viewNotice = words("chart-gone");
    redraw();
  }

  function openChartMark(point: DrawnMark) {
    if (sheet) closeSheet();
    chartFocus.set(point.dataset, point.mark.object);
    const current = desk.shown();
    const status = compareMark(point, current.open, current.fields);
    if (status === "gone") {
      goneFromChart();
      return;
    }
    open(point.mark);
    markVisit = { point, first: true, changed: status === "changed" };
  }

  function resetPlaces() {
    placeAnswers.clear();
    pendingPlaces.clear();
    fieldPicks.clear();
  }

  function closeCard() {
    const fromChart = markVisit !== null;
    markVisit = null;
    returnTo = displayedCard;
    cardVisit++;
    displayedCard = editing = null;
    openingFocus = null;
    resetPlaces();
    promptFocus = fromChart ? ".data-chart" : "";
    desk.openCard(null);
    redraw();
  }

  function closeSheet(afterAct = false) {
    if (sheet)
      promptFocus = afterAct
        ? sheet === "new-dataset"
          ? ".data-dataset-list"
          : ".data-scroll"
        : sheet === "chart-choice"
          ? ".data-chart"
          : `[data-act="${sheet === "proposal" ? proposalFrom : sheet}"]`;
    sheet = null;
    choices = [];
    sheetTurn++;
    request = null;
    proposal = null;
    proposalSource = null;
    proposalChoices.clear();
    redraw();
  }

  function showSheet(next: Sheet) {
    sheet = next;
    sheetTurn++;
    datasetName = "";
    collections = false;
    sourceNotice = "";
    if (
      next !== "export" &&
      next !== "chart-notes" &&
      next !== "chart-choice"
    ) {
      viewNotice = "";
      clearShownExportEnds();
    }
    request = null;
    proposal = null;
    proposalSource = null;
    proposalChoices.clear();
    promptFocus =
      next === "new-dataset"
        ? '[data-input="dataset-name"]'
        : ".data-sheet button";
    redraw();
  }

  async function propose(
    seen: DatasetView,
    source: AddSource,
    afterAct = false,
  ) {
    const requested: AddSource =
      "papers" in source
        ? { papers: [...source.papers] }
        : { collection: { ...source.collection } };
    const token = Symbol();
    request = token;
    sourceNotice = words("getting-papers");
    redraw();
    let result: Proposal | "changed" | null;
    try {
      result = await desk.propose(seen, requested);
    } catch {
      result = null;
    }
    if (closed || request !== token) return;
    request = null;
    if (result === "changed") {
      sourceNotice = "";
      answer = { result: { kind: "changed" } };
      viewNotice = "";
      redraw();
      return;
    }
    if (!result?.papers.length) {
      sourceNotice = words(
        sheet === "allowed"
          ? result
            ? "allowed-empty"
            : "allowed-unavailable"
          : result
            ? "no-source-papers"
            : "source-unavailable",
      );
      redraw();
      return;
    }
    proposalFrom = sheet === "allowed" ? "allowed" : "add-papers";
    sheet = "proposal";
    proposalSource = requested;
    proposal = result;
    keepProposalChoices(result, proposalChoices);
    promptFocus = afterAct
      ? ".data-sheet"
      : ".data-sheet input:not(:disabled), .data-sheet button:not(:disabled)";
    redraw();
  }

  async function act(
    run: () => Promise<DeskAnswer>,
    subject?: ResultSubject,
    renewsCard = false,
  ) {
    const number = ++actNumber;
    const visit = cardVisit;
    const otherResult = (card: CardView | null) =>
      subject && !sameTarget(card, subject) && (card || visit !== cardVisit)
        ? resultName(subject.snapshot, subject.name)
        : undefined;
    try {
      const result = await run();
      if (!closed) {
        const card = subject ? desk.shown().card : null;
        const name = otherResult(card);
        if (
          renewsCard &&
          visit === cardVisit &&
          (result.kind === "saved" || result.kind === "changed") &&
          sameTarget(card, subject ?? null)
        )
          resetPlaces();
        if (result.kind === "saved") lastActMayBeThere = false;
        if (number === actNumber || result.kind !== "saved" || name) {
          answer = { result, subject: name };
          viewNotice = "";
        }
        redraw();
      }
      return result;
    } catch {
      if (!closed) {
        answer = null;
        viewNotice = answerText(
          words("action-unavailable"),
          otherResult(displayedCard),
        );
        redraw();
      }
    }
  }

  function drawingFor(view: DeskView): DataDrawing {
    const cannotWrite =
      retrying ||
      view.loading ||
      view.part.state !== "running" ||
      !!view.part.failed;
    return {
      document,
      desk,
      view,
      redraw,
      open,
      act,
      button(name, run, options = {}) {
        const button = htmlElement(
          document,
          "button",
          options.text ?? words(name),
        );
        button.type = "button";
        button.dataset.act = name;
        button.disabled =
          !!options.disabled ||
          (!!(options.writes || options.needsWrite) && cannotWrite);
        button.addEventListener("click", (event) => {
          if (options.writes && (event as MouseEvent).detail > 1) return;
          if (!button.disabled) run();
        });
        return button;
      },
      ask(text, yes) {
        question = { text, yes };
        promptFocus = '.data-question [data-act="no"]';
        redraw();
      },
      place(key, paper, place) {
        const token = Symbol();
        pendingPlaces.set(key, token);
        placeAnswers.delete(key);
        redraw();
        void desk
          .openPlace(paper, place)
          .catch(() => "unknown" as const)
          .then((answer) => {
            if (closed || pendingPlaces.get(key) !== token) return;
            pendingPlaces.delete(key);
            placeAnswers.set(key, answer);
            redraw();
          });
      },
      tell(text) {
        answer = null;
        viewNotice = text;
        redraw();
      },
      picks(entry) {
        let picks = fieldPicks.get(entry);
        if (!picks) {
          picks = new Set();
          fieldPicks.set(entry, picks);
        }
        return picks;
      },
    };
  }

  function redrawPlaces(root: HTMLElement) {
    for (const field of root.querySelectorAll<HTMLElement>("[data-place]")) {
      const answer = placeAnswers.get(field.dataset.place!);
      if (answer) field.append(placeStatus(document, answer));
    }
  }

  function chooseDataset(object: string) {
    closeSheet();
    if (markVisit?.first) goneFromChart();
    markVisit = null;
    resetPlaces();
    displayedCard = editing = null;
    openingFocus = null;
    answer = null;
    actNumber++;
    cardVisit++;
    desk.openDataset(object);
  }

  function fill(view: DeskView, root: HTMLElement) {
    const drawing = drawingFor(view);
    const { button } = drawing;
    const seen = view.open;
    let card = view.card;
    if (markVisit?.first) {
      const { point } = markVisit;
      const status = compareMark(point, seen, view.fields);
      if (status === "gone") {
        goneFromChart();
        card = null;
      } else if (card && sameTarget(card, point.mark)) {
        markVisit.changed ||= status === "changed";
        markVisit.first = false;
      }
    }
    if (seen && dataset !== seen.object) {
      if (dataset !== null) closeSheet();
      dataset = seen.object;
    }
    if (!seen && !dataset && !view.loading && view.datasets.length) {
      dataset = view.datasets[0].object;
      desk.openDataset(dataset);
    }
    const content = htmlElement(document, "main");
    content.className = "data-content";
    const sidebar = drawDatasets(drawing, chooseDataset, () =>
      showSheet("new-dataset"),
    );
    root.append(sidebar, content);
    const body = htmlElement(document, "div");
    body.className = "data-body";
    const scroll = htmlElement(document, "div");
    scroll.className = "data-scroll";
    const chartShown = !!seen && chartDatasets.has(seen.object);
    scroll.dataset.scroll = chartShown ? "chart" : looking ? "look" : "table";
    body.append(scroll);
    const sort = seen ? sorts.get(seen.object) : undefined;
    const rows = seen && !chartShown ? sortedRows(drawing, seen, sort) : [];
    const chart =
      seen && chartShown
        ? drawChart(drawing, seen, {
            writable:
              !retrying &&
              !view.loading &&
              view.part.state === "running" &&
              !view.part.failed,
            focus: chartFocus.get(seen.object) ?? null,
            remember: (object) => {
              if (object !== null) chartFocus.set(seen.object, object);
            },
            open: openChartMark,
            show: (next, objects = []) => {
              showSheet(next);
              choices = objects;
            },
          })
        : null;
    if (seen) {
      content.append(toolbar(drawing, seen, chartShown));
      const filled = chartShown
        ? new Set<string>()
        : filledColumns(seen, view.fields);
      const fields = seen.body.fields.filter(
        (field) =>
          filled.has(field) && !hiddenColumns.get(seen.object)?.has(field),
      );
      if (chart) {
        content.append(chart.bar);
        scroll.append(chart.element);
      } else if (looking)
        scroll.append(
          drawLook(drawing, seen, (paper) => {
            showSheet("allowed");
            void propose(seen, { papers: [paper] });
          }),
        );
      else
        scroll.append(
          drawTable(
            drawing,
            seen,
            rows,
            fields,
            sort,
            (column) => {
              sorts.set(seen.object, {
                column,
                descending: sort?.column === column && !sort.descending,
              });
              redraw();
            },
            (paper) => {
              [...element.querySelectorAll<HTMLElement>("tr[data-paper]")]
                .find((row) => row.dataset.paper === paper)
                ?.focus();
            },
          ),
        );
    } else {
      const tool = htmlElement(document, "div");
      tool.className = "data-toolbar";
      if (view.drafts.length)
        tool.append(button("drafts", () => showSheet("drafts")));
      content.append(tool);
      if (!view.loading && view.part.state === "running")
        scroll.append(htmlElement(document, "p", words("choose-dataset")));
    }
    const foot = footer(drawing, chartShown);
    content.append(body, foot);
    const layers: GroundLayer[] = [{ layer: scroll }];
    if (openingFocus?.settled && !sameTarget(openingFocus.target, card))
      openingFocus = null;
    if (card) {
      if (!sameTarget(card, displayedCard)) {
        if (openingFocus && sameTarget(openingFocus.target, card)) {
          promptFocus = openingFocus.selector;
          openingFocus = null;
        } else if (!promptFocus) promptFocus = '[role="dialog"][data-paper]';
        positions.delete("card");
      } else if (displayedCard?.state !== card.state) {
        resetPlaces();
      }
      displayedCard = card;
      const targets = chart
        ? chart.points.map(({ mark }) => mark)
        : rows.map(({ row }) => row);
      const index = targets.findIndex((row) => sameTarget(row, card));
      const box = drawCard(
        chart
          ? {
              ...drawing,
              open: (target) => {
                const point = chart.points.find(({ mark }) =>
                  sameTarget(target, mark),
                );
                if (point) openChartMark(point);
              },
            }
          : drawing,
        card,
        seen,
        sameTarget(editing, card) || card.object === null,
        targets,
        index,
        closeCard,
        () => {
          editing = card;
          promptFocus = ".data-card .data-field :is(input, select)";
          redraw();
        },
        () => void renewCard(card),
        () => {
          editing = null;
          redraw();
        },
      );
      if (markVisit?.changed && sameTarget(card, markVisit.point.mark))
        box.insertBefore(
          statusLine(document, words("chart-changed")),
          box.querySelector(".data-fields"),
        );
      box.dataset.scroll = "card";
      const place = htmlElement(document, "div");
      place.className = "cc-card-place data-card-place";
      place.append(box);
      body.append(place);
      layers.push({ layer: box, surface: box });
      scroll.addEventListener(
        "click",
        (event) => {
          event.stopPropagation();
          closeCard();
        },
        true,
      );
    } else if (displayedCard) {
      if (markVisit) promptFocus = ".data-chart";
      markVisit = null;
      returnTo = displayedCard;
      displayedCard = editing = null;
      resetPlaces();
    }
    const panelBox = drawSheet(drawing, body, seen, chart);
    if (panelBox) layers.push({ layer: panelBox, surface: panelBox });
    if (question) {
      const { text, yes } = question;
      const box = panel("alertdialog", text);
      box.classList.add("data-question");
      box.setAttribute("aria-modal", "true");
      sidebar.inert = true;
      for (const child of [...content.children, ...body.children])
        if (child !== body) (child as HTMLElement).inert = true;
      box.append(
        button("no", cancelQuestion),
        button(
          "yes",
          () => {
            question = null;
            promptFocus = displayedCard ? ".data-card" : ".data-scroll";
            redraw();
            yes();
          },
          { writes: true },
        ),
      );
      body.append(box);
      layers.push({ layer: box, surface: box });
    }
    redrawPlaces(root);
    layers.push({ layer: foot, surface: foot });
    ground = surfaceGround(content, layers);
  }

  function cancelQuestion() {
    question = null;
    promptFocus = displayedCard
      ? '[role="dialog"][data-paper]'
      : '[data-act="show-look"]';
    redraw();
  }

  function toolbar(
    drawing: DataDrawing,
    seen: DatasetView,
    chartShown: boolean,
  ) {
    const { button } = drawing;
    const tool = htmlElement(document, "div");
    tool.className = "data-toolbar";
    const mode = htmlElement(document, "div");
    mode.className = "cc-switch";
    const table = button("view-table", () => {
      chartDatasets.delete(seen.object);
      looking = false;
      closeSheet();
    });
    const chart = button("view-chart", () => {
      chartDatasets.add(seen.object);
      closeSheet();
    });
    table.setAttribute("aria-pressed", String(!chartShown));
    chart.setAttribute("aria-pressed", String(chartShown));
    mode.append(table, chart);
    const filter = htmlElement(document, "div");
    filter.className = "cc-switch";
    for (const [name, look, count] of [
      ["show-all", false, seen.rows.length],
      ["show-look", true, seen.toLookAt.length],
    ] as const) {
      const option = button(
        name,
        () => {
          looking = look;
          closeSheet();
        },
        { text: words(`${name}-count`, { count }) },
      );
      option.setAttribute("aria-pressed", String(looking === look));
      filter.append(option);
    }
    const add = button("add-papers", () => showSheet("add-papers"), {
      needsWrite: true,
    });
    add.dataset.dataMain = "";
    add.className = "data-trailing";
    tool.append(
      mode,
      ...(chartShown
        ? []
        : [
            filter,
            button("columns", () =>
              sheet === "columns" ? closeSheet() : showSheet("columns"),
            ),
          ]),
      ...(drawing.view.drafts.length
        ? [button("drafts", () => showSheet("drafts"))]
        : []),
      add,
      button(
        "allowed",
        () => {
          showSheet("allowed");
          void propose(seen, { papers: seen.papers.map(({ paper }) => paper) });
        },
        { needsWrite: true },
      ),
    );
    return tool;
  }

  function panel(role: "dialog" | "alertdialog", title: string) {
    const box = htmlElement(document, "section");
    box.className = "data-sheet cc-work-card";
    box.setAttribute("role", role);
    box.setAttribute("aria-label", title);
    box.append(htmlElement(document, "h2", title));
    return box;
  }

  function drawSheet(
    drawing: DataDrawing,
    body: HTMLElement,
    seen: DatasetView | null,
    chart: ReturnType<typeof drawChart> | null,
  ) {
    if (!sheet) return;
    const { button, view } = drawing;
    const listed =
      sheet === "chart-choice"
        ? choices.flatMap(
            (object) =>
              chart?.points.find(({ mark }) => mark.object === object) ?? [],
          )
        : [];
    if (
      (sheet === "chart-choice" && !listed.length) ||
      (sheet === "export" && !chart?.figure) ||
      (sheet === "chart-notes" && !chart?.notes)
    ) {
      closeSheet();
      return;
    }
    const box = panel(
      "dialog",
      sheet === "chart-notes"
        ? chart!.notes
        : words(sheet === "proposal" ? proposalFrom : sheet),
    );
    box.dataset.scroll = "sheet";
    if (sheet === "add-papers" || sheet === "allowed" || sheet === "proposal")
      box.classList.add("data-paper-sheet");
    if (sheet === "chart-choice") {
      box.classList.add("data-chart-choice");
      choices = listed.map(({ mark }) => mark.object);
      for (const point of listed) {
        const item = button("open-mark", () => openChartMark(point), {
          text: point.text,
        });
        item.dataset.object = point.mark.object;
        box.append(item);
      }
    } else if (sheet === "chart-notes" && chart && seen) {
      box.classList.add("data-chart-notes");
      chart.drawNotes(
        box,
        (row) => {
          closeSheet();
          open(row);
        },
        () => {
          chartDatasets.delete(seen.object);
          looking = true;
          closeSheet();
          promptFocus = '[data-act="show-look"]';
        },
      );
    } else if (sheet === "export" && seen && chart?.figure) {
      const { figure } = chart;
      for (const kind of ["svg", "png", "copy"] as const)
        box.append(
          button(`export-${kind}`, () => {
            clearShownExportEnds();
            const exporting = exportFigure(
              figure,
              seen.body.name,
              kind,
              output,
            );
            closeSheet();
            void exporting.then((status) => {
              if (status && !closed) {
                exportEnds.push({ text: status, shown: false });
                redraw();
              }
            });
          }),
        );
    } else if (sheet === "new-dataset") {
      const input = htmlElement(document, "input");
      input.dataset.input = "dataset-name";
      input.setAttribute("aria-label", words("dataset-name"));
      input.placeholder = words("dataset-name");
      input.value = datasetName;
      input.addEventListener("input", () => {
        datasetName = input.value;
      });
      const turn = sheetTurn;
      const accept = button(
        "accept",
        () => {
          if (savingDataset) return;
          if (!datasetName.trim()) {
            drawing.tell(words("name-required"));
            return;
          }
          savingDataset = true;
          redraw();
          void act(async () => {
            const result = await desk.saveDataset(null, {
              name: datasetName.trim(),
              fields: FIRST_COLUMNS.filter((field) =>
                Object.hasOwn(view.fields, field),
              ),
              instructions: "",
              chart: null,
            });
            if (!closed && result.object && sheetTurn === turn) {
              closeSheet(true);
              desk.openDataset(result.object);
            }
            return result;
          }).finally(() => {
            savingDataset = false;
            redraw();
          });
        },
        { writes: true, disabled: savingDataset },
      );
      input.addEventListener("keydown", (event) => {
        if ((event as KeyboardEvent).key === "Enter") accept.click();
      });
      box.append(input, accept);
    } else if (sheet === "drafts") {
      box.append(
        drawDrafts(drawing, view.drafts, (draft) => {
          closeSheet();
          open(draft, draft.object === null);
        }),
      );
    } else if (sheet === "columns" && seen) {
      const filled = filledColumns(seen, view.fields);
      const hidden = hiddenColumns.get(seen.object) ?? new Set<string>();
      hiddenColumns.set(seen.object, hidden);
      for (const field of seen.body.fields) {
        const label = htmlElement(document, "label");
        const toggle = htmlElement(document, "input");
        toggle.type = "checkbox";
        toggle.checked = filled.has(field) && !hidden.has(field);
        toggle.disabled = !filled.has(field);
        if (!filled.has(field)) label.dataset.empty = "";
        label.append(toggle, " ", fieldName(view.fields, field));
        if (!filled.has(field)) label.append(" · ", words("empty-column"));
        toggle.addEventListener("change", () => {
          if (toggle.checked) hidden.delete(field);
          else hidden.add(field);
          redraw();
        });
        box.append(label);
      }
    } else if (seen && sheet === "add-papers") {
      box.append(
        drawSources(
          drawing,
          sources,
          collections,
          () => {
            collections = true;
            sourceNotice = "";
            redraw();
          },
          () => {
            try {
              const papers = sources.selected();
              if (papers.length) {
                void propose(seen, { papers });
                return;
              }
              sourceNotice = words("no-selection");
            } catch {
              sourceNotice = words("source-unavailable");
            }
            redraw();
          },
          (collection) => void propose(seen, { collection }),
          sourceNotice,
          request !== null,
        ),
      );
    } else if (sheet === "proposal" && proposal) {
      const original = proposal;
      const pending = accepting === original;
      const canAccept = (list: Proposal) =>
        list.papers.some(({ ticked, now }) => ticked || now === "in");
      box.append(
        drawProposal(drawing, original, proposalFrom, proposalChoices, pending),
        button(
          "accept",
          () => {
            const drawn = proposalWithTicks(original, proposalChoices);
            if (
              proposal !== original ||
              accepting === original ||
              !canAccept(drawn)
            )
              return;
            accepting = original;
            redraw();
            void act(async () => {
              const result = await desk.add(drawn);
              if (proposal === original) {
                if (result.kind === "saved") closeSheet(true);
                if (result.kind === "changed" && proposalSource) {
                  const current = desk.shown().open;
                  if (current?.object !== original.dataset) return result;
                  const source = proposalSource;
                  sheet = proposalFrom;
                  proposal = null;
                  void propose(current, source, true);
                }
              }
              return result;
            }).finally(() => {
              if (accepting === original) accepting = null;
              redraw();
            });
          },
          {
            writes: true,
            disabled:
              pending ||
              !canAccept(proposalWithTicks(original, proposalChoices)),
          },
        ),
      );
    } else if (sourceNotice) box.append(statusLine(document, sourceNotice));
    const cancel = button("cancel", () => closeSheet());
    const accept = box.querySelector('[data-act="accept"]');
    if (accept) {
      const actions = htmlElement(document, "div");
      actions.className = "data-actions";
      actions.append(accept, cancel);
      box.append(actions);
    } else box.append(cancel);
    body.append(box);
    return box;
  }

  function footer(drawing: DataDrawing, chartShown: boolean) {
    const { view, button } = drawing;
    const pane = new PaneFooter(document);
    pane.element.classList.add("data-footer");
    const foot = htmlElement(document, "div");
    foot.className = "data-footer-lines";
    if (view.loading || view.part.state === "starting")
      foot.append(statusLine(document, words("loading")));
    if (view.part.state === "running") {
      const rows = view.open?.rows ?? [];
      const counts = { checked: 0, "not-checked": 0, doubtful: 0 };
      if (!chartShown) for (const { row } of rows) counts[row.state]++;
      if (view.open)
        foot.append(
          htmlElement(
            document,
            "div",
            chartShown
              ? words("chart-result-count", { count: rows.length })
              : words("result-counts", { ...counts, total: rows.length }),
          ),
        );
      const { service, notices } = view.part;
      const serviceLine = htmlElement(
        document,
        "div",
        service.state === "running"
          ? words("service-running", { port: service.port })
          : words(
              service.state === "stopped"
                ? `service-${service.reason}`
                : "service-off",
            ),
      );
      serviceLine.className = "data-service";
      foot.append(serviceLine);
      if (notices.actsWrittenAgain)
        foot.append(
          statusLine(
            document,
            words("written-again", { count: notices.actsWrittenAgain }),
          ),
        );
      if (notices.databaseSetAside)
        foot.append(statusLine(document, words("database-recovered")));
      if (notices.lastAct !== "whole")
        foot.append(statusLine(document, words(notices.lastAct)));
      if (notices.notUnderstood)
        foot.append(
          statusLine(
            document,
            words("unrecognized-entries", { count: notices.notUnderstood }),
          ),
        );
    }
    const failed =
      (view.part.state === "running" && view.part.failed) ||
      (answer?.result.kind === "failed" ? answer.result.reason : null);
    const reason = view.part.state === "stopped" ? view.part.reason : failed;
    if (reason) {
      foot.append(statusLine(document, words(`stop-${reason}`)));
      if (failed) foot.append(statusLine(document, words("may-have-saved")));
      foot.append(
        button(
          "open-again",
          () => {
            if (failed) lastActMayBeThere = true;
            answer = null;
            void retry(false, view.card);
          },
          { disabled: retrying },
        ),
      );
    } else if (lastActMayBeThere)
      foot.append(statusLine(document, words("may-have-saved")));
    if (viewNotice) foot.append(statusLine(document, viewNotice));
    for (const { text } of exportEnds) foot.append(statusLine(document, text));
    if (answer)
      foot.append(
        statusLine(
          document,
          answerText(words(`answer-${answer.result.kind}`), answer.subject),
          answer.result.kind,
        ),
      );
    if (foot.childElementCount) pane.setStatus("data", [foot]);
    return pane.element;
  }

  async function renewCard(card: CardView) {
    const visit = cardVisit;
    const before = desk.shown().card;
    if (!sameTarget(before, card)) return;
    await desk.renew(card);
    if (closed || visit !== cardVisit) return;
    const after = desk.shown().card;
    if (sameTarget(after, card) && after?.id !== before?.id) {
      resetPlaces();
      redraw();
    }
  }

  async function retry(drawingFailed: boolean, card: DeskView["card"] = null) {
    if (retrying) return;
    retrying = true;
    const visit = cardVisit;
    redraw();
    try {
      if (!drawingFailed) {
        await desk.reopen();
        if (card && !closed && visit === cardVisit) {
          const { part } = desk.shown();
          if (part.state === "running" && !part.failed) await renewCard(card);
        }
      }
    } catch {
      // The data surface reports the failure without exposing a path or title.
    } finally {
      retrying = false;
      redraw();
    }
  }

  function draw() {
    frame = null;
    if (!shown || closed || composing) return;
    const focus = captureFocus(element, document.activeElement);
    rememberScroll();
    ground?.dispose();
    ground = undefined;
    const next = htmlElement(document, "div");
    try {
      fill(desk.shown(), next);
    } catch {
      if (dataset && chartDatasets.delete(dataset)) looking = false;
      const unavailable = htmlElement(document, "section");
      unavailable.className = "data-unavailable";
      unavailable.append(statusLine(document, words("drawing-failed")));
      const again = htmlElement(document, "button", words("open-again"));
      again.type = "button";
      again.dataset.act = "open-again";
      again.addEventListener("click", () => void retry(true));
      unavailable.append(again);
      next.replaceChildren(unavailable);
    }
    element.replaceChildren(...next.children);
    if (element.querySelector(".data-footer"))
      for (const end of exportEnds) end.shown = true;
    headObserver?.disconnect();
    const head = element.querySelector(".data-scroll thead");
    if (head && element.querySelector(".data-card-place, .data-paper-sheet")) {
      placeBelowHead(head);
      headObserver?.observe(head);
    }
    for (const scroller of element.querySelectorAll<HTMLElement>(
      "[data-scroll]",
    )) {
      const old = positions.get(scroller.dataset.scroll!);
      if (old) scroller.scrollTo(old.left, old.top);
    }
    const selector = promptFocus;
    promptFocus = "";
    const desired = selector
      ? element.querySelector<HTMLElement>(selector)
      : null;
    const cardFallback = selector.startsWith(".data-card ")
      ? element.querySelector<HTMLElement>(".data-card")
      : null;
    if (canFocus(desired)) {
      focusAt(desired);
      if (selector.startsWith(".data-card [data-act"))
        desired.scrollIntoView({ block: "nearest", inline: "nearest" });
      returnTo = null;
    } else if (canFocus(cardFallback)) {
      focusAt(cardFallback);
      returnTo = null;
    } else if (returnTo) {
      const target = returnTo;
      returnTo = null;
      const row = [
        ...element.querySelectorAll<HTMLElement>("tr[data-paper]"),
      ].find((row) =>
        sameTarget(target, {
          paper: row.dataset.paper!,
          object: row.dataset.object ?? null,
        }),
      );
      if (row) row.focus({ preventScroll: true });
      else restoreFocus(element, focus);
    } else restoreFocus(element, focus);
  }

  function placeBelowHead(head: Element) {
    element
      .querySelector<HTMLElement>(".data-body")
      ?.style.setProperty(
        "--data-head-height",
        `${head.getBoundingClientRect().height}px`,
      );
  }

  const { ResizeObserver: HeadObserver } = window as unknown as {
    ResizeObserver?: typeof ResizeObserver;
  };
  const headObserver =
    HeadObserver &&
    new HeadObserver(([entry]) => {
      if (shown && entry && element.contains(entry.target)) {
        placeBelowHead(entry.target);
        // A taller header can move the card without resizing it.
        ground?.update();
      }
    });

  function rememberScroll() {
    for (const scroller of element.querySelectorAll<HTMLElement>(
      "[data-scroll]",
    ))
      if (scroller.getClientRects().length)
        positions.set(scroller.dataset.scroll!, {
          left: scroller.scrollLeft,
          top: scroller.scrollTop,
        });
  }

  const unwatch = desk.watch(redraw);
  element.addEventListener("compositionstart", () => {
    composing = true;
  });
  element.addEventListener("compositionend", () => {
    composing = false;
    redraw();
  });
  function escape(event: KeyboardEvent) {
    if (
      event.key !== "Escape" ||
      !shown ||
      event.defaultPrevented ||
      event.isComposing
    )
      return;
    if (question) cancelQuestion();
    else if (sheet) closeSheet();
    else if (displayedCard) closeCard();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  document.addEventListener("keydown", escape);
  function hide() {
    if (shown) rememberScroll();
    composing = false;
    ground?.dispose();
    ground = undefined;
    headObserver?.disconnect();
    shown = false;
    element.hidden = true;
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
  }
  return {
    element,
    show() {
      if (shown || closed) return;
      shown = true;
      element.hidden = false;
      redraw();
    },
    hide,
    close() {
      if (closed) return;
      closed = true;
      hide();
      unwatch();
      document.removeEventListener("keydown", escape);
      element.remove();
    },
  };
}

const FOCUS_REGIONS =
  ".data-card, .data-sheet, .data-look-paper, article[data-paper], tr[data-paper], .data-chart, .data-scroll, .data-toolbar, .data-dataset-list, .data-footer";
const FOCUS_CONTROLS = `button, input, select, ${FOCUS_REGIONS}`;
const FOCUS_SCOPES = `[data-field], [data-entry], [data-object], [data-paper], ${FOCUS_REGIONS}`;
const FOCUS_KEYS = [
  "act",
  "input",
  "dataset",
  "paper",
  "object",
  "field",
  "entry",
  "collection",
  "scroll",
];
function focusKey(element: HTMLElement, root: HTMLElement) {
  const path: string[][] = [];
  for (
    let node: HTMLElement | null = element;
    node && node !== root;
    node = node.parentElement as HTMLElement | null
  ) {
    const keys = FOCUS_KEYS.flatMap((key) =>
      node!.dataset[key] !== undefined ? [key, node!.dataset[key]!] : [],
    );
    if (keys.length) path.push(keys);
  }
  return JSON.stringify([element.localName, ...path]);
}

function captureFocus(root: HTMLElement, element: Element | null) {
  if (!element || !root.contains(element)) return null;
  const control = element as HTMLInputElement;
  const key = focusKey(control, root);
  const matches = [
    ...root.querySelectorAll<HTMLElement>(FOCUS_CONTROLS),
  ].filter((one) => focusKey(one, root) === key);
  const scopes: string[] = [];
  for (
    let scope = control.closest(FOCUS_SCOPES);
    scope && root.contains(scope);
    scope = scope.parentElement?.closest(FOCUS_SCOPES) ?? null
  )
    scopes.push(focusKey(scope as HTMLElement, root));
  return {
    key,
    scopes,
    index: matches.indexOf(control),
    start: control.selectionStart,
    end: control.selectionEnd,
    direction: control.selectionDirection,
  };
}

function restoreFocus(
  root: HTMLElement,
  saved: ReturnType<typeof captureFocus>,
) {
  if (!saved) return;
  const matches = [
    ...root.querySelectorAll<HTMLElement>(FOCUS_CONTROLS),
  ].filter((one) => focusKey(one, root) === saved.key);
  const control = matches[saved.index] as HTMLInputElement | undefined;
  if (!canFocus(control)) {
    const scopes = [...root.querySelectorAll<HTMLElement>(FOCUS_SCOPES)];
    for (const key of saved.scopes) {
      const scope: HTMLElement | undefined = scopes.find(
        (candidate) => focusKey(candidate, root) === key,
      );
      if (canFocus(scope) && scope.matches(FOCUS_REGIONS)) {
        focusAt(scope);
        return;
      }
    }
    const fallback = [
      root.querySelector<HTMLElement>(".data-card"),
      root.querySelector<HTMLElement>(".data-scroll"),
      root.querySelector<HTMLElement>(".data-dataset-list"),
    ].find(canFocus);
    if (fallback) focusAt(fallback);
    return;
  }
  focusAt(control);
  if (
    control?.localName === "input" &&
    saved.start != null &&
    saved.end != null
  )
    control.setSelectionRange(
      saved.start,
      saved.end,
      saved.direction ?? undefined,
    );
}

function focusAt(element: HTMLElement) {
  if (element.matches(FOCUS_REGIONS) && !element.hasAttribute("tabindex"))
    element.tabIndex = -1;
  element.focus({ preventScroll: true });
}

function canFocus(
  control: HTMLElement | null | undefined,
): control is HTMLElement {
  return (
    !!control &&
    !control.matches(":disabled") &&
    !control.closest("[hidden], [inert]") &&
    control.getClientRects().length > 0
  );
}

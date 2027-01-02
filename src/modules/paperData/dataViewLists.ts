import { htmlElement } from "../windowDom";
import {
  identify,
  missingResultText,
  paperName,
  words,
  type DataDrawing,
} from "./dataViewDom";
import type { DeskView, DatasetView } from "./viewContract";
import { selectorButton, selectorMenu, kindName } from "./chooseMenus";
import { moreData } from "./ticks";

export function drawDatasets(
  drawing: DataDrawing,
  select: (object: string) => void,
  newDataset: () => void,
) {
  const { document, view, button } = drawing;
  const sidebar = htmlElement(document, "aside");
  sidebar.className = "data-datasets";
  const head = htmlElement(document, "header");
  head.append(
    htmlElement(document, "h2", words("datasets")),
    button("new-dataset", newDataset, { needsWrite: true }),
  );
  const list = htmlElement(document, "div");
  list.className = "data-dataset-list";
  list.dataset.scroll = "datasets";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", words("datasets"));
  const selected = view.open?.object ?? view.datasets[0]?.object;
  const options = view.datasets.map(
    ({ object, body, papers, results, toLookAt }) => {
      const entry = button("choose-dataset", () => select(object), {
        text: body.name,
      });
      entry.dataset.dataset = object;
      entry.setAttribute("role", "option");
      entry.setAttribute("aria-selected", String(view.open?.object === object));
      entry.tabIndex = object === selected ? 0 : -1;
      const counts = htmlElement(
        document,
        "small",
        words("dataset-counts", { papers, results }),
      );
      const review = htmlElement(
        document,
        "small",
        toLookAt
          ? words("dataset-review-count", { count: toLookAt })
          : words("dataset-nothing-to-look"),
      );
      if (toLookAt) review.className = "data-doubt";
      entry.append(counts, review);
      return entry;
    },
  );
  list.append(...options);
  list.addEventListener("keydown", (event) => {
    const at = options.indexOf(document.activeElement as HTMLButtonElement);
    const { key } = event as KeyboardEvent;
    const next =
      key === "ArrowUp" ? at - 1 : key === "ArrowDown" ? at + 1 : null;
    if (next === null || !options[next]) return;
    event.preventDefault();
    options.forEach((option, index) => {
      option.tabIndex = index === next ? 0 : -1;
    });
    options[next].focus();
  });
  sidebar.append(head, list);
  return sidebar;
}

export function drawAllowed(
  drawing: DataDrawing,
  box: HTMLElement,
  seen: DatasetView,
  report: string,
  announce: (text: string) => void,
) {
  const { document, desk, view, act, button } = drawing;
  const actions = htmlElement(document, "div");
  actions.className = "data-actions";
  for (const which of ["rule", "data"] as const) {
    const selector = selectorButton(document, which, seen, view.fields);
    selector.disabled =
      view.loading || view.part.state !== "running" || !!view.part.failed;
    selector.addEventListener("click", () => {
      // Serialize successive checks in one menu. Never carry an old selection over a competing edit.
      let base: DatasetView | null = seen;
      let pending = Promise.resolve();
      const popup = selectorMenu(
        selector,
        which,
        seen,
        view.fields,
        seen.papers.map((p) => p.kind),
        (choice) => {
          pending = pending.then(async () => {
            if (!base) return;
            const current = base;
            const result = await act(() =>
              desk.setAsks(
                current,
                which === "rule"
                  ? { reads: choice.reads }
                  : { extract: choice.extract },
              ),
            );
            base = null;
            if (result?.kind === "saved") await desk.settled();
            const now = result?.kind === "saved" ? desk.shown().open : null;
            if (
              !now ||
              now.object !== seen.object ||
              JSON.stringify(now.reads) !== JSON.stringify(choice.reads) ||
              JSON.stringify(now.extract) !== JSON.stringify(choice.extract)
            ) {
              announce("");
              if (popup.isConnected) popup.hidePopup();
              return;
            }
            base = now;
            if (which === "rule") announce("");
            if (which === "data") {
              const counts = moreData(
                seen.extract,
                choice.extract,
                new Set(
                  now.papers
                    .filter(
                      (p) =>
                        p.pdfs && (p.read === "read" || p.read === "always"),
                    )
                    .map((p) => p.paper),
                ),
                { papers: now.papers, rows: now.rows.map((r) => r.row) },
              );
              announce(counts.more ? words("more-data", counts) : "");
            }
          });
        },
        drawing.redraw,
      );
    });
    actions.append(selector);
  }
  box.append(actions, htmlElement(document, "small", words("rule-note")));
  if (report) box.append(htmlElement(document, "p", report));
  if (!seen.papers.length)
    box.append(htmlElement(document, "p", words("allowed-empty")));
  for (const p of seen.papers) {
    const section = htmlElement(document, "section");
    section.className = "data-allowed";
    identify(section, { paper: p.paper, object: null });
    section.append(htmlElement(document, "h4", paperName(p.snapshot)));
    const row = htmlElement(document, "div");
    row.className = "data-actions";
    const state =
      p.library === "gone"
        ? words("state-gone")
        : p.read === "unknown"
          ? words("unknown-paper")
          : p.read === "left-out"
            ? words("left-out") + " · " + kindName(p.kind)
            : p.read === "always"
              ? words("read-anyway")
              : p.pdfs
                ? words("read")
                : "";
    row.append(
      [
        state,
        p.library === "there" && !p.pdfs && words("no-pdf"),
        p.by === "link" && words("linked"),
        p.twins?.duplicate && words("state-duplicate"),
      ]
        .filter(Boolean)
        .join(" · "),
    );
    if (p.read === "always" || p.read === "left-out")
      row.append(
        button(
          p.read === "always" ? "use-rule" : "read-anyway",
          () => {
            announce("");
            void act(() => desk.always(seen, p.paper, p.read !== "always"));
          },
          { writes: true },
        ),
      );
    row.append(
      button(
        "take-out",
        () => {
          announce("");
          void act(() => desk.takeOut(seen, p.paper));
        },
        {
          writes: true,
        },
      ),
    );
    section.append(row);
    box.append(section);
  }
}

export function drawDrafts(
  drawing: DataDrawing,
  drafts: DeskView["drafts"],
  open: (draft: DeskView["drafts"][number]) => void,
) {
  const group = htmlElement(drawing.document, "div");
  if (!drafts.length)
    group.append(htmlElement(drawing.document, "p", words("no-drafts")));
  for (const draft of drafts) {
    const entry = drawing.button("open-draft", () => open(draft), {
      text: `${draft.name || words("by-hand")} · ${paperName(draft.snapshot)}`,
    });
    identify(entry, draft);
    if (draft.gone) entry.append(" · ", missingResultText(drawing.view, draft));
    group.append(entry);
  }
  return group;
}

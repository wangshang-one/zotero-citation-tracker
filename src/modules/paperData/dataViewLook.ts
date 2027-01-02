import { htmlElement } from "../windowDom";
import {
  placesOf,
  type Doubt,
  type OperatingPoint,
  type PaperPath,
  type Place,
  type Row,
  type Snapshot,
} from "./contract";
import type { DatasetView } from "./viewContract";
import {
  actionSign,
  authorYear,
  displayedValue,
  drawDoubts,
  fieldName,
  identify,
  paperName,
  placeControl,
  stateMark,
  words,
  type DataDrawing,
} from "./dataViewDom";

export function drawLook(drawing: DataDrawing, seen: DatasetView) {
  const { document, desk, button, act, ask } = drawing;
  const list = htmlElement(document, "div");
  if (!seen.toLookAt.length)
    list.append(htmlElement(document, "p", words("nothing-to-look")));
  for (const look of seen.toLookAt) {
    const { paper } = look;
    const section = htmlElement(document, "section");
    section.className = "data-look-paper";
    identify(section, { paper, object: null });
    const snapshot =
      seen.papers.find((one) => one.paper === paper)?.snapshot ?? null;
    if (
      look.merged ||
      look.nothing ||
      look.locked.length ||
      look.conflicts.length
    )
      section.append(
        htmlElement(
          document,
          "h3",
          authorYear(snapshot) || paperName(snapshot),
        ),
      );
    if (look.merged)
      section.append(htmlElement(document, "p", words("merged")));
    for (const row of look.doubtful) {
      const entry = result(drawing, row);
      const actions = actionBar(document, entry);
      drawPlaces(drawing, actions, row.paper, row.entry, row.point);
      actions.append(
        actionSign(
          document,
          button("review-row", () => drawing.open(row, false, "check")),
          "✓",
        ),
        button("correct", () => drawing.open(row, true)),
        button("review-remove", () => drawing.open(row, false, "remove")),
      );
      section.append(entry);
    }
    for (const waiting of look.waiting) {
      const entry = htmlElement(document, "article");
      identify(entry, { paper, object: waiting.object });
      entry.dataset.entry = waiting.entry;
      entry.dataset.state = "waiting";
      const { point, snapshot, doubts } = waiting.body;
      const subject = point && {
        paper,
        object: waiting.object,
        snapshot,
        name: point.name,
      };
      entry.append(
        htmlElement(
          document,
          "h3",
          point
            ? pointHeading(snapshot, point)
            : authorYear(snapshot) || paperName(snapshot),
        ),
      );
      const note = htmlElement(
        document,
        "p",
        waiting.by.kind === "client"
          ? words("read-again-by", { client: waiting.by.client })
          : words("state-waiting"),
      );
      note.className = "data-secondary";
      entry.append(note);
      if (point) drawPoint(drawing, entry, point, doubts);
      else drawDoubts(document, entry, doubts);
      const actions = actionBar(document, entry);
      if (point) {
        drawPlaces(drawing, actions, paper, waiting.entry, point);
        actions.append(
          button(
            "take",
            () =>
              void act(
                () => desk.take(look, waiting.entry),
                subject || undefined,
              ),
            {
              writes: true,
            },
          ),
        );
      }
      actions.append(
        button(
          "dismiss",
          () =>
            void act(() => desk.dismiss([waiting.entry]), subject || undefined),
          {
            writes: true,
          },
        ),
      );
      section.append(entry);
    }
    if (look.nothing) {
      const { entry, doubts } = look.nothing;
      const nothing = htmlElement(document, "article");
      nothing.dataset.entry = entry;
      nothing.append(stateMark(document, "nothing"));
      drawDoubts(document, nothing, doubts);
      actionBar(document, nothing).append(
        button("by-hand", () => drawing.open({ paper, object: null }), {
          needsWrite: true,
        }),
        button("take-out", () => void act(() => desk.takeOut(seen, paper)), {
          writes: true,
        }),
        button("dismiss", () => void act(() => desk.dismiss([entry])), {
          writes: true,
        }),
      );
      section.append(nothing);
    }
    for (const conflict of look.conflicts) {
      const group = htmlElement(document, "article");
      identify(group, { paper, object: conflict.object });
      group.dataset.state = "conflict";
      group.append(stateMark(document, "conflict"));
      for (const row of conflict.results) {
        const entry = result(drawing, row);
        entry.dataset.entry = row.entry;
        const actions = actionBar(document, entry);
        drawPlaces(drawing, actions, paper, row.entry, row.point);
        actions.append(
          button(
            "keep",
            () =>
              void act(
                () => desk.settleConflict(look, conflict.object, row.entry),
                { ...row, name: row.point.name },
              ),
            { writes: true },
          ),
        );
        group.append(entry);
      }
      actionBar(document, group).append(
        button(
          "keep",
          () =>
            void act(() =>
              desk.settleConflict(look, conflict.object, "removed"),
            ),
          {
            text: words(conflict.removed ? "keep-removed" : "remove"),
            writes: true,
          },
        ),
      );
      section.append(group);
    }
    for (const object of look.locked) {
      const locked = htmlElement(document, "article");
      identify(locked, { paper, object });
      locked.dataset.state = "locked";
      locked.append(stateMark(document, "locked"));
      section.append(locked);
    }
    list.append(section);
  }
  if (seen.out.papers.length || seen.out.points.length) {
    const out = htmlElement(document, "section");
    out.className = "data-look-paper";
    out.append(htmlElement(document, "h3", words("taken-out")));
    for (const row of seen.out.points) {
      const entry = result(drawing, row);
      const actions = actionBar(document, entry);
      drawPlaces(drawing, actions, row.paper, row.entry, row.point);
      actions.append(
        button(
          "put-back",
          () =>
            void act(() => desk.putBack(seen, row.object), {
              ...row,
              name: row.point.name,
            }),
          { writes: true },
        ),
      );
      out.append(entry);
    }
    for (const paper of seen.out.papers) {
      const entry = htmlElement(document, "article", paperName(paper.snapshot));
      identify(entry, { ...paper, object: null });
      actionBar(document, entry).append(
        button(
          "put-back",
          () => void act(() => desk.putBack(seen, paper.paper)),
          { writes: true },
        ),
      );
      out.append(entry);
    }
    list.append(out);
  }
  if (seen.runs.length) {
    const section = htmlElement(document, "section");
    section.className = "data-look-paper";
    section.append(htmlElement(document, "h3", words("reading-runs")));
    const actions = actionBar(document, section);
    for (const { client, run, readings } of seen.runs)
      actions.append(
        button(
          "dismiss-run",
          () =>
            ask(
              words("ask-run", { count: readings.length }),
              () => void act(() => desk.dismiss(readings)),
            ),
          { text: words("dismiss-run-by", { client, run }), needsWrite: true },
        ),
      );
    list.append(section);
  }
  return list;
}

function actionBar(document: Document, owner: HTMLElement) {
  const actions = htmlElement(document, "div");
  actions.className = "data-actions";
  owner.append(actions);
  return actions;
}

function pointHeading(snapshot: Snapshot, point: OperatingPoint) {
  const values = ["gain-medium", "operation-mode"].flatMap((field) => {
    const value = point.values[field]?.value;
    return value && value.kind !== "not-reported" && value.kind !== "open"
      ? [displayedValue(field, value)]
      : [];
  });
  return [
    authorYear(snapshot) || paperName(snapshot),
    ...(values.length ? values : [point.name]),
  ].join(" · ");
}

function result(drawing: DataDrawing, row: Row) {
  const entry = htmlElement(drawing.document, "article");
  identify(entry, row);
  entry.dataset.state = row.state;
  entry.append(
    htmlElement(drawing.document, "h3", pointHeading(row.snapshot, row.point)),
  );
  drawPoint(drawing, entry, row.point, row.doubts);
  return entry;
}

function drawPoint(
  drawing: DataDrawing,
  entry: HTMLElement,
  point: OperatingPoint,
  doubts: Doubt[],
) {
  const { document } = drawing;
  const noticed = new Set(doubts.map(({ field }) => field));
  for (const { field, reason, answer } of doubts) {
    if (answer !== undefined) continue;
    const line = htmlElement(document, "p");
    line.className = "data-doubt";
    line.append("⚠ ");
    if (field) {
      line.dataset.field = field;
      line.append(fieldName(drawing.view.fields, field), " ");
      const value = point.values[field]?.value;
      if (value)
        line.append(
          htmlElement(document, "strong", displayedValue(field, value)),
        );
      line.append(" · ");
    }
    line.append(words(`doubt-${reason}`));
    entry.append(line);
  }
  const other = Object.entries(point.values)
    .filter(([field]) => !noticed.has(field))
    .map(
      ([field, { value }]) =>
        `${fieldName(drawing.view.fields, field)} ${displayedValue(field, value)}`,
    );
  if (other.length) {
    const values = other.join(" · ");
    const line = htmlElement(
      document,
      "p",
      doubts.length ? words("other-values", { values }) : values,
    );
    line.className = "data-secondary";
    entry.append(line);
  }
}

function drawPlaces(
  drawing: DataDrawing,
  actions: HTMLElement,
  paper: PaperPath,
  key: string,
  point: OperatingPoint,
) {
  const pages = new Map<
    string,
    { place: Place; file: number; earlier: boolean }
  >();
  const files = new Map<string, number>();
  const places = Object.values(point.values).flatMap((held) =>
    [
      ...placesOf(held),
      ...((held.value.kind === "open" && held.value.against) || []),
    ].map((place) => ({ place, placeOfEarlier: held.placeOfEarlier })),
  );
  for (const held of places) {
    const { pdf, page } = held.place;
    const fileKey = JSON.stringify([pdf.key, pdf.md5]);
    const file = files.get(fileKey) ?? files.size + 1;
    files.set(fileKey, file);
    const pageKey = JSON.stringify([fileKey, page]);
    const previous = pages.get(pageKey);
    if (previous) previous.earlier ||= !!held.placeOfEarlier;
    else
      pages.set(pageKey, {
        place: held.place,
        file,
        earlier: !!held.placeOfEarlier,
      });
  }
  for (const [pageKey, { place, file, earlier }] of pages) {
    const source = htmlElement(drawing.document, "div");
    placeControl(drawing, source, `${key}/${pageKey}`, paper, place, {
      file: files.size > 1 ? file : undefined,
    });
    if (earlier)
      source.append(
        htmlElement(drawing.document, "small", words("earlier-place")),
      );
    actions.append(source);
  }
}

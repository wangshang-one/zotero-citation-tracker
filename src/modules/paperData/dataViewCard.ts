import { same, versionOf } from "./shapes";
import { htmlElement } from "../windowDom";
import { fieldState, snapshotOf, valueOf } from "./chartModel";
import {
  doubtsOf,
  placesOf,
  type AnswerVersions,
  type Doubt,
  type Held,
  type Source,
  type PaperPath,
  type Place,
  type Value,
  type Values,
} from "./contract";
import type { CardField, CardView, DatasetView } from "./viewContract";
import { answersOf, hasEarlierPlace, type Picture } from "./deskCard";
import {
  actionSign,
  choiceText,
  computedText,
  displayedValue,
  drawDoubts,
  fieldName,
  identify,
  missingResultText,
  paperName,
  resultName,
  placeControl,
  stateMark,
  valueText,
  words,
  type DataDrawing,
  type Target,
} from "./dataViewDom";

export function drawCard(
  drawing: DataDrawing,
  card: CardView,
  seen: DatasetView | null,
  editing: boolean,
  targets: Target[],
  index: number,
  close: () => void,
  correct: () => void,
  renew: () => void,
  stopEditing: () => void,
) {
  const { document, desk, button } = drawing;
  const dialog = htmlElement(document, "section");
  dialog.className = "data-card cc-work-card";
  dialog.setAttribute("role", "dialog");
  dialog.tabIndex = -1;
  identify(dialog, card);
  const pointName = card.typedName || card.name;
  const result = seen?.rows.find(
    ({ row }) => row.object === card.object && row.paper === card.paper,
  )?.row;
  const snapshot = result
    ? snapshotOf(result, seen!.papers)
    : (seen?.papers.find(({ paper }) => card.paper === paper)?.snapshot ??
      card.snapshot);
  const title = resultName(snapshot, pointName);
  dialog.setAttribute("aria-label", title);
  const head = htmlElement(document, "header");
  const heading = htmlElement(document, "h2", title);
  const controls = htmlElement(document, "div");
  controls.className = "data-actions data-card-navigation";
  if (card.rowState) {
    dialog.dataset.state = card.rowState;
    const label = card.checkedBefore
      ? words("state-checked-added", { count: card.added.length })
      : undefined;
    controls.append(stateMark(document, card.rowState, label));
  }
  if (card.locked) controls.append(stateMark(document, "locked"));
  else if (card.gone)
    controls.append(
      stateMark(document, "gone", missingResultText(drawing.view, card)),
    );
  const previous = index > 0 ? targets[index - 1] : undefined;
  const next = index >= 0 ? targets[index + 1] : undefined;
  for (const [act, target] of [
    ["previous", previous],
    ["next", next],
  ] as const) {
    const move = button(act, () => target && drawing.open(target), {
      text: "",
      disabled: !target,
    });
    move.setAttribute("aria-label", words(act));
    move.title = words(act);
    controls.append(actionSign(document, move, act));
    if (act === "previous" && index >= 0)
      controls.append(
        htmlElement(
          document,
          "span",
          words("position", {
            position: index + 1,
            total: targets.length,
          }),
        ),
      );
  }
  const cross = button("close", close, { text: "" });
  cross.setAttribute("aria-label", words("close"));
  cross.title = words("close");
  controls.append(actionSign(document, cross, "close"));
  head.append(heading, controls);
  const paperTitle = htmlElement(document, "p", paperName(snapshot));
  paperTitle.className = "data-secondary";
  dialog.append(head, paperTitle);
  drawDoubts(document, dialog, card.doubts);
  if (card.stale)
    dialog.append(
      htmlElement(document, "p", words("stale")),
      button("renew", renew),
    );
  if (card.uses && !card.waiting.some(({ entry }) => entry === card.uses))
    dialog.append(htmlElement(document, "p", words("reading-gone")));

  if (card.object === null) {
    const name = htmlElement(document, "input");
    name.dataset.input = "point-name";
    name.value = card.typedName ?? "";
    name.setAttribute("aria-label", words("point-name"));
    name.placeholder = words("point-name");
    name.addEventListener("input", () => desk.typeName(card, name.value));
    dialog.append(name);
  }
  const fields = htmlElement(document, "div");
  fields.className = "data-fields";
  const values: Values = Object.fromEntries(
    card.fields.flatMap(({ field, value, place }) =>
      value ? [[field, { value, place }]] : [],
    ),
  );
  const saved = card.rowState && {
    state: card.rowState,
    ...(card.locked && { locked: true as const }),
    added: card.added,
    checkedBefore: card.checkedBefore,
    doubts: [...card.doubts, ...card.fields.flatMap(({ doubts }) => doubts)],
    point: { values },
  };
  const calculations = new Map(
    saved
      ? card.fields.flatMap(({ field }) => {
          const { reported, computed } = valueOf(
            saved,
            field,
            drawing.view.fields,
          );
          return computed && (!reported || computed.differs)
            ? [[field, computed] as const]
            : [];
        })
      : [],
  );
  const sources = new Set(
    [...calculations.values()].flatMap(({ from }) => from),
  );
  for (const field of card.fields) {
    const line = drawField(
      drawing,
      card,
      field,
      editing,
      sources.has(field.field),
      saved?.checkedBefore && field.value && !field.draft
        ? fieldState(saved, field.field)
        : null,
    );
    const computed = calculations.get(field.field);
    if (computed) {
      const note = htmlElement(
        document,
        "div",
        computedText(computed, drawing.view.fields[field.field]),
      );
      note.className = "data-computed";
      note.append(
        " · ",
        computed.from
          .map((id) => fieldName(drawing.view.fields, id))
          .join(", "),
        " · ",
        stateMark(document, computed.state),
      );
      if (computed.differs) note.append(" · ", words("computed-differs"));
      if (card.draft) note.append(" · ", words("computed-saved"));
      line.append(note);
    }
    fields.append(line);
  }
  dialog.append(fields);
  if (card.object !== null && !card.gone && !card.locked)
    for (const waiting of card.waiting) {
      if (!waiting.body.point) continue;
      const entry = htmlElement(document, "section");
      identify(entry, { paper: card.paper, object: waiting.object });
      entry.dataset.entry = waiting.entry;
      entry.append(htmlElement(document, "h3", waiting.body.point.name));
      drawDoubts(
        document,
        entry,
        waiting.body.doubts.filter(({ field }) => !field),
      );
      const picks = drawing.picks(waiting.entry);
      for (const [field, held] of Object.entries(waiting.body.point.values)) {
        const line = htmlElement(document, "div");
        line.dataset.field = field;
        const tick = htmlElement(document, "input");
        tick.type = "checkbox";
        tick.checked = picks.has(field);
        tick.addEventListener("change", () => {
          if (tick.checked) picks.add(field);
          else picks.delete(field);
        });
        const label = htmlElement(document, "label");
        label.append(
          tick,
          " ",
          fieldName(drawing.view.fields, field),
          " · ",
          held.value.kind === "open"
            ? words("open")
            : displayedValue(field, held.value),
        );
        const versions = versionsOf(held, waiting.body.sources);
        const version = agreed(versions);
        if (version) label.append(" · ", words("version-" + version));
        line.append(label);
        if (held.place)
          placeControl(
            drawing,
            line,
            `waiting/${waiting.entry}/${field}`,
            card.paper,
            held.place,
          );
        drawDoubts(
          document,
          line,
          waiting.body.doubts.filter((doubt) => doubt.field === field),
        );
        if (held.value.kind === "open")
          drawAnswers(
            drawing,
            line,
            { paper: card.paper, field, key: waiting.entry },
            held.value,
            waiting.body.doubts.filter((doubt) => doubt.field === field),
            version ? [] : versions,
          );
        entry.append(line);
      }
      entry.append(
        button(
          "take-fields",
          () => {
            if (desk.takeFields(card, waiting.entry, [...picks])) picks.clear();
            else drawing.tell(words("take-fields-unavailable"));
          },
          {
            writes: true,
            disabled: !!card.uses && card.uses !== waiting.entry,
          },
        ),
      );
      dialog.append(entry);
    }

  const actions = htmlElement(document, "div");
  actions.className = "data-actions data-card-actions";
  const unavailable = card.locked || card.gone;
  const main = card.draft
    ? button(
        "save",
        () =>
          void drawing.act(
            () => desk.save(card),
            { ...card, name: pointName },
            true,
          ),
        {
          writes: true,
          disabled: unavailable,
        },
      )
    : card.object === null
      ? null
      : button(
          "check",
          () => void drawing.act(() => desk.check(card), card, true),
          {
            writes: true,
            disabled: unavailable,
          },
        );
  if (main) {
    main.dataset.dataMain = "";
    actions.append(actionSign(document, main, "✓"));
  }
  if (card.object !== null && !unavailable && !editing)
    actions.append(button("correct", correct));
  if (card.draft || (editing && card.object !== null))
    actions.append(
      button(
        "give-up",
        () => {
          desk.giveUp(card);
          stopEditing();
        },
        { text: words(card.draft ? "give-up" : "cancel") },
      ),
    );
  if (card.object !== null && !unavailable) {
    const end = htmlElement(document, "div");
    end.className = "data-actions data-trailing";
    if (seen?.rows.some(({ row }) => row.object === card.object))
      end.append(
        button(
          "take-out",
          () => void drawing.act(() => desk.takeOut(seen, card.object!), card),
          { writes: true },
        ),
      );
    end.append(
      button(
        "remove",
        () =>
          drawing.ask(
            words("ask-remove"),
            () => void drawing.act(() => desk.remove(card), card, true),
          ),
        {
          needsWrite: true,
          disabled: card.draft,
        },
      ),
    );
    actions.append(end);
  }
  dialog.append(actions);
  if (card.draft && card.object !== null && !unavailable) {
    const note = htmlElement(document, "p", words("draft-blocks-remove"));
    note.className = "data-secondary";
    dialog.append(note);
  }
  return dialog;
}

function drawField(
  drawing: DataDrawing,
  card: CardView & Partial<Pick<Picture, "versions" | "answerVersions">>,
  field: CardField,
  editing: boolean,
  usedAsSource: boolean,
  state: ReturnType<typeof fieldState> | null,
) {
  const { document, desk, button } = drawing;
  const { draft, value, settled } = field;
  const line = htmlElement(document, "div");
  line.className = "data-field";
  line.dataset.field = field.field;
  const name = fieldName(drawing.view.fields, field.field);
  const label = htmlElement(document, "span", name);
  label.className = "data-field-label";
  const ofAnswers = card.answerVersions?.[field.field] ?? [];
  const versions: AnswerVersions =
    draft?.kind === "taken"
      ? versionsOf(
          draft.held,
          card.waiting.find((one) => one.entry === card.uses)?.body.sources,
        )
      : draft?.kind === "answer"
        ? [
            ofAnswers[
              answersOf(value).findIndex((one) => same(one, draft.held))
            ] ?? null,
          ]
        : draft
          ? []
          : value?.kind === "open"
            ? ofAnswers
            : [card.versions?.[field.field] ?? null];
  const version = agreed(versions);
  if (version) label.append(" · ", words("version-" + version));
  if (state) label.append(" · ", stateMark(document, state));
  line.append(label);
  const typed = draft?.kind === "text" ? draft.typed : null;
  const held = draft && "held" in draft ? draft.held : null;
  const shown =
    draft?.kind === "not-reported"
      ? ({ kind: "not-reported" } as const)
      : (held?.value ??
        (typed ? (typed.kind === "value" ? typed.value : null) : value));
  const type = (change: Parameters<typeof desk.type>[2]) =>
    desk.type(card, field.field, change);
  const mayEdit = editing && !card.gone && !card.locked;
  if (mayEdit) {
    line.classList.add("data-field-editing");
    const edit = htmlElement(document, "div");
    edit.className = "data-field-editor";
    const text =
      draft?.kind === "text"
        ? draft.text
        : !shown || shown.kind === "not-reported" || shown.kind === "open"
          ? ""
          : valueText(shown);
    const fieldType = drawing.view.fields[field.field]?.type;
    const control =
      fieldType?.kind === "choice"
        ? choiceInput(
            document,
            field.field,
            fieldType.choices,
            text,
            shown?.kind === "not-reported",
          )
        : htmlElement(document, "input");
    if (control.localName === "input") control.value = text;
    control.setAttribute("aria-label", name);
    control.addEventListener(
      control.localName === "select" ? "change" : "input",
      () => type({ text: control.value }),
    );
    edit.append(control);
    const unreported = shown?.kind === "not-reported";
    const toggle = button("not-reported", () => {
      if (!unreported) type({ notReported: true });
      else if (value?.kind === "not-reported") type({ text: "" });
      else type(null);
    });
    toggle.setAttribute("aria-pressed", String(unreported));
    edit.append(toggle);
    line.append(edit);
  } else {
    const invalid = draft?.kind === "text" && draft.typed.kind === "fault";
    const empty = !shown && !invalid;
    const value = htmlElement(
      document,
      empty ? "span" : "strong",
      invalid
        ? draft.text
        : shown?.kind === "open"
          ? words("open")
          : displayedValue(field.field, shown),
    );
    if (empty) value.className = "data-secondary";
    line.append(value);
  }
  const place = held ? held.place : field.place;
  const source = htmlElement(document, "div");
  source.className = "data-field-place";
  if (place) {
    const placeKey = JSON.stringify([
      card.paper,
      card.object,
      field.field,
      place,
    ]);
    if (settled === "removed") source.dataset.place = placeKey;
    else placeControl(drawing, source, placeKey, card.paper, place);
    line.append(source);
  } else if (!mayEdit && shown && shown.kind !== "open") {
    source.textContent = "—";
    line.append(source);
  }
  if (draft && (mayEdit || (held && !card.locked && !card.gone))) {
    if (!place) line.append(source);
    source.append(button("take-back", () => type(null)));
  }
  const savedPlace =
    usedAsSource && (held || settled === "removed") ? field.place : null;
  if ((draft || savedPlace) && card.object !== null) {
    const current = htmlElement(
      document,
      "div",
      words(
        value ? "current-value" : "current-value-empty",
        value ? { value: displayedValue(field.field, value) } : undefined,
      ),
    );
    current.className = "data-current-value data-secondary";
    if (savedPlace)
      placeControl(
        drawing,
        current,
        JSON.stringify([
          card.paper,
          card.object,
          field.field,
          "saved",
          savedPlace,
        ]),
        card.paper,
        savedPlace,
      );
    drawDoubts(document, current, field.doubts);
    line.append(current);
  }
  if (typed?.kind === "fault") {
    const fault = htmlElement(document, "div", words(`fault-${typed.reason}`));
    fault.dataset.fault = typed.reason;
    fault.className = "data-doubt";
    line.append(fault);
  }
  if (hasEarlierPlace(field) && !settled) {
    line.append(htmlElement(document, "small", words("earlier-place")));
    if (!card.gone && !card.locked) {
      line.append(
        button("confirm-place", () =>
          desk.settlePlace(card, field.field, "confirmed"),
        ),
      );
      line.append(
        button("remove-place", () =>
          desk.settlePlace(card, field.field, "removed"),
        ),
      );
    }
  }
  if (settled) {
    line.append(htmlElement(document, "small", words(`place-${settled}`)));
    if (!card.gone && !card.locked)
      line.append(
        button("undo-place", () => desk.settlePlace(card, field.field, null)),
      );
  }
  const doubts =
    draft && "held" in draft ? draft.doubts : draft ? [] : field.doubts;
  drawDoubts(document, line, doubts);
  if (shown?.kind === "open")
    drawAnswers(
      drawing,
      line,
      { paper: card.paper, field: field.field, key: card.object },
      shown,
      doubts,
      version ? [] : versions,
      draft || card.locked || card.gone
        ? undefined
        : (answer) => desk.takeAnswer(card, field.field, answer),
    );
  return line;
}

const versionsOf = (held: Held, sources: Source[] | undefined) =>
  placesOf(held).map(({ pdf }) => versionOf(sources, pdf) ?? null);
const agreed = ([first = null, ...rest]: AnswerVersions) =>
  rest.every((one) => one === first) ? first : null;

/** The possible answers of an open value, each with the way to its page. */
function drawAnswers(
  drawing: DataDrawing,
  line: HTMLElement,
  {
    paper,
    field,
    key,
  }: { paper: PaperPath; field: string; key: string | null },
  { answers, against = [] }: Extract<Value, { kind: "open" }>,
  doubts: Doubt[],
  /** Where they are not all the same. */
  versions: AnswerVersions,
  /** Without it none can be taken: an open value of a reading is used whole first. */
  take?: (answer: number) => boolean,
) {
  const { document, button } = drawing;
  const list = htmlElement(document, "ul");
  list.className = "data-answers";
  const entry = (places: Place[], name: string, text: HTMLElement) => {
    const one = htmlElement(document, "li");
    one.append(text);
    for (const [index, place] of places.entries()) {
      const page = htmlElement(document, "span");
      placeControl(
        drawing,
        page,
        JSON.stringify([paper, key, field, name, index, place]),
        paper,
        place,
      );
      one.append(page);
    }
    list.append(one);
    return one;
  };
  for (const [index, { value, place }] of answers.entries()) {
    const one = entry(
      [place],
      `answer ${index}`,
      htmlElement(document, "strong", displayedValue(field, value)),
    );
    const version = versions[index];
    if (version)
      one.append(htmlElement(document, "span", words("version-" + version)));
    if (take) {
      const press = button("take-answer", () => {
        if (!take(index)) drawing.tell(words("answer-changed"));
      });
      press.dataset.answer = String(index);
      one.append(press);
    }
    drawDoubts(document, one, doubtsOf(doubts, index));
  }
  if (against.length)
    entry(
      against,
      "against",
      htmlElement(document, "span", words("conflicting-evidence")),
    );
  line.append(list);
}

function choiceInput(
  document: Document,
  field: string,
  choices: string[],
  text: string,
  unreported: boolean,
) {
  const select = htmlElement(document, "select");
  for (const choice of ["", ...choices]) {
    const option = htmlElement(
      document,
      "option",
      choice ? choiceText(field, choice) : words("empty-choice"),
    );
    option.value = choice;
    select.append(option);
  }
  if (text && !choices.includes(text)) {
    const option = htmlElement(document, "option", text);
    option.value = text;
    option.disabled = true;
    select.append(option);
  }
  select.value = text;
  if (unreported) {
    const option = htmlElement(document, "option", words("unreported-value"));
    option.value = "";
    option.disabled = true;
    select.append(option);
    select.selectedIndex = select.options.length - 1;
  }
  return select;
}

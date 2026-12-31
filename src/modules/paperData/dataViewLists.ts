import { htmlElement } from "../windowDom";
import {
  identify,
  missingResultText,
  paperName,
  statusLine,
  words,
  type DataDrawing,
} from "./dataViewDom";
import type { DeskView, Proposal, ProposedPaper } from "./viewContract";
import type { PaperSources } from "./zoteroDesk";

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

export function drawSources(
  drawing: DataDrawing,
  sources: PaperSources,
  collections: boolean,
  chooseCollection: () => void,
  chooseSelected: () => void,
  propose: (collection: { libraryID: number; key: string }) => void,
  message: string,
  pending: boolean,
) {
  const { document, button } = drawing;
  const group = htmlElement(document, "div");
  const choices = htmlElement(document, "div");
  choices.className = "data-source-choices";
  choices.append(
    button("source-collection", chooseCollection, { disabled: pending }),
    button("source-selected", chooseSelected, { disabled: pending }),
  );
  group.append(choices);
  if (message) group.append(statusLine(document, message));
  if (!collections) return group;
  let previous = -1;
  let libraryGroup: HTMLElement = group;
  let listed: ReturnType<PaperSources["collections"]>;
  try {
    listed = sources.collections();
  } catch {
    group.append(statusLine(document, words("collections-unavailable")));
    return group;
  }
  if (!listed.length)
    group.append(statusLine(document, words("no-collections")));
  for (const collection of listed) {
    const { libraryID, library, key, name, depth } = collection;
    if (previous !== libraryID) {
      libraryGroup = htmlElement(document, "section");
      libraryGroup.setAttribute("role", "group");
      libraryGroup.setAttribute("aria-label", library);
      libraryGroup.append(htmlElement(document, "h4", library));
      group.append(libraryGroup);
    }
    previous = libraryID;
    const row = htmlElement(document, "div");
    row.className = "data-collection";
    row.style.setProperty("--data-depth", String(depth));
    const entry = button(
      "choose-collection",
      () => propose({ libraryID, key }),
      { text: name, disabled: pending },
    );
    entry.dataset.collection = `${libraryID}/${key}`;
    row.append(entry);
    libraryGroup.append(row);
  }
  return group;
}

export function drawProposal(
  drawing: DataDrawing,
  proposal: Proposal,
  from: "allowed" | "add-papers",
  choices: Map<string, boolean>,
  pending: boolean,
) {
  const { document } = drawing;
  const group = htmlElement(document, "div");
  group.append(htmlElement(document, "p", words("grant")));
  for (const entry of proposal.papers) {
    const { paper, snapshot, now, duplicateOf, pdfs } = entry;
    const section = htmlElement(document, "section");
    section.className = "data-proposed";
    identify(section, { paper, object: null });
    const title = htmlElement(document, "div");
    title.className = "data-proposed-title";
    const paperTick = tick(
      document,
      "proposal-paper",
      paperName(snapshot),
      (checked) => {
        choices.set(paper, checked);
        syncTicks();
        drawing.redraw();
      },
    );
    title.append(paperTick.label);
    if (from === "add-papers" || now !== "in")
      title.append(htmlElement(document, "small", words(`proposal-${now}`)));
    section.append(title);
    const note = htmlElement(
      document,
      "small",
      words(
        pdfs.some(({ md5, otherFile }) => !md5 || otherFile)
          ? "grants-stay-file"
          : "grants-stay",
      ),
    );
    note.className = "data-secondary";
    if (now === "in") section.append(note);
    if (duplicateOf?.length)
      section.append(htmlElement(document, "p", words("duplicate-grant")));
    const files = pdfs.map((pdf) => {
      const row = htmlElement(document, "div");
      row.className = "data-proposed-pdf";
      const fileTick = tick(document, pdf.key, pdf.name, (checked) => {
        choices.set(pdfChoice(paper, pdf), checked);
        drawing.redraw();
      });
      row.append(fileTick.label);
      const changedPdf = pdf.otherFile ? htmlElement(document, "small") : null;
      if (changedPdf) row.append(changedPdf);
      const unreadableGrant =
        !pdf.md5 && now === "in"
          ? htmlElement(document, "small", words("unreadable-grant"))
          : null;
      if (!pdf.md5)
        row.append(htmlElement(document, "small", words("unreadable-pdf")));
      if (unreadableGrant) row.append(unreadableGrant);
      section.append(row);
      return { input: fileTick.input, changedPdf, unreadableGrant };
    });
    function syncTicks() {
      const drawn = paperWithTicks(entry, choices);
      paperTick.input.checked = drawn.ticked;
      paperTick.input.disabled = pending || !snapshot;
      note.hidden = drawn.ticked;
      for (const [
        index,
        { input, changedPdf, unreadableGrant },
      ] of files.entries()) {
        const pdf = drawn.pdfs[index];
        input.checked = pdf.ticked;
        input.disabled = pending || !drawn.ticked || !pdf.md5;
        if (changedPdf)
          changedPdf.textContent = words(
            input.disabled ? "changed-pdf-disabled" : "changed-pdf",
          );
        if (unreadableGrant) unreadableGrant.hidden = !drawn.ticked;
      }
    }
    syncTicks();
    group.append(section);
  }
  return group;
}

const pdfChoice = (paper: string, pdf: ProposedPaper["pdfs"][number]) =>
  JSON.stringify([paper, pdf.key, pdf.md5]);

export function keepProposalChoices(
  proposal: Proposal,
  choices: Map<string, boolean>,
) {
  const keys = new Set(
    proposal.papers.flatMap(({ paper, snapshot, pdfs }) =>
      snapshot
        ? [
            paper,
            ...pdfs
              .filter(({ md5 }) => md5 !== null)
              .map((pdf) => pdfChoice(paper, pdf)),
          ]
        : [],
    ),
  );
  for (const key of choices.keys()) if (!keys.has(key)) choices.delete(key);
}

export function proposalWithTicks(
  proposal: Proposal,
  choices: Map<string, boolean>,
): Proposal {
  return {
    ...proposal,
    papers: proposal.papers.map((paper) => paperWithTicks(paper, choices)),
  };
}

function paperWithTicks(
  entry: ProposedPaper,
  choices: Map<string, boolean>,
): ProposedPaper {
  const { snapshot, paper, now, pdfs } = entry;
  const ticked = !!snapshot && (choices.get(paper) ?? entry.ticked);
  return {
    ...entry,
    ticked,
    pdfs: pdfs.map((pdf) => ({
      ...pdf,
      ticked: ticked
        ? !!pdf.md5 && (choices.get(pdfChoice(paper, pdf)) ?? pdf.ticked)
        : now === "in" && pdf.ticked,
    })),
  };
}

function tick(
  document: Document,
  key: string,
  name: string,
  change: (checked: boolean) => void,
) {
  const label = htmlElement(document, "label");
  const input = htmlElement(document, "input");
  input.type = "checkbox";
  input.dataset.input = key;
  input.addEventListener("change", () => {
    if (!input.disabled) change(input.checked);
  });
  label.append(input, " ", name);
  return { label, input };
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

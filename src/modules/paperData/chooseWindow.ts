import { config } from "../../../package.json";
import { CenterLayout } from "../centerLayout";
import { registerNativeTypography } from "../nativeTypography";
import { PaneFooter } from "../paneFooter";
import { htmlElement } from "../windowDom";
import { setWindowIdentity } from "../windowIdentity";
import { holdWindowMaterial, releaseWindowMaterial } from "../windowMaterial";
import { followChosenTheme } from "../windowTheme";
import { buildWindowTitleBar } from "../windowTitleBar";
import { readBy, type PaperMember } from "./contract";
import { words } from "./dataViewDom";
import {
  countTicks,
  directory,
  setTick,
  ticksOf,
  type PaperTicks,
} from "./ticks";
import { checkbox, chooseGrid, fullName, sign } from "./chooseGrid";
import {
  closeSelector,
  selectorButton,
  labelSelector,
  selectorMenu,
  type Selection,
} from "./chooseMenus";
import type {
  DataDesk,
  DatasetView,
  DeskAnswer,
  LibraryTree,
  ListedPaper,
  PaperSources,
  Proposal,
  ProposedPaper,
} from "./viewContract";

type Answer = DeskAnswer | null;
const windows = new WeakMap<Window, { win: Window; answer: Promise<Answer> }>();
export function closeChooseWindow(owner: Window) {
  windows.get(owner)?.win.close();
}

export async function openChooseWindow(
  owner: Window,
  desk: DataDesk,
  dataset: DatasetView,
  sources: PaperSources,
): Promise<Answer> {
  const prior = windows.get(owner);
  if (prior && !prior.win.closed) {
    prior.win.focus();
    return prior.answer;
  }
  const url = "chrome://" + config.addonRef + "/content/choosePapers.xhtml";
  const win = owner.openDialog(url, "", "chrome,dialog=no,resizable") as Window;
  const material = holdWindowMaterial(win);
  let finish: (answer: Answer | Promise<Answer>) => void;
  const answer = new Promise<Answer>((resolve) => {
    finish = resolve;
  });
  windows.set(owner, { win, answer });
  let dispose: (() => Promise<Answer> | null) | undefined;
  const close = () => win.close();
  owner.addEventListener("unload", close);
  win.addEventListener("unload", () => {
    if (win.document.documentURI !== url) return;
    owner.removeEventListener("unload", close);
    if (windows.get(owner)?.win === win) windows.delete(owner);
    releaseWindowMaterial(win);
    try {
      finish(dispose?.() ?? null);
    } catch (error) {
      Zotero.logError(error as Error);
      finish(null);
    }
    if (!owner.closed) {
      owner.focus();
      owner.document
        .querySelector<HTMLElement>(
          '.data-view:not([hidden]) [data-act="add-papers"]',
        )
        ?.focus();
    }
  });
  followChosenTheme(win, url);
  function load() {
    const document = win.document;
    if (document.documentURI !== url) return;
    win.removeEventListener("load", load);
    try {
      if (material)
        document.documentElement!.setAttribute("windowsmica", "true");
      void setWindowIdentity(win).catch((error) =>
        Zotero.logError(error as Error),
      );
      document.title = words("choose-title", { name: dataset.body.name });
      buildWindowTitleBar(win, document.title);
      win.focus();
      dispose = build(win, desk, dataset, sources);
    } catch (error) {
      Zotero.logError(error as Error);
      win.close();
    }
  }
  win.addEventListener("load", load);
  return answer;
}

/** Carry only edits over a new opening. Never replay an old positive list. */
function rebase(before: string[], edited: string[], fresh: string[]) {
  const was = new Set(before),
    now = new Set(edited);
  return [
    ...new Set([
      ...fresh.filter((x) => !was.has(x) || now.has(x)),
      ...edited.filter((x) => !was.has(x)),
    ]),
  ];
}

function build(
  win: Window,
  desk: DataDesk,
  base: DatasetView,
  sources: PaperSources,
) {
  const doc = win.document;
  const host = doc.getElementById("citation-center-host")!;
  registerNativeTypography(host);
  registerNativeTypography(doc.querySelector("popupset")!);
  const div = (cls: string) => {
    const d = htmlElement(doc, "div");
    d.className = cls;
    return d;
  };
  const layout = div("choose");
  layout.id = "citation-center-layout";
  const tools = div("choose-tools");
  const search = htmlElement(doc, "input");
  search.dataset.input = "search";
  search.type = "search";
  search.placeholder = words("search");
  search.setAttribute("aria-label", search.placeholder);
  const tree = div("choose-tree");
  tree.setAttribute("role", "tree");
  tree.setAttribute("aria-label", words("libraries"));
  const split = div("");
  split.id = "citation-center-splitter";
  split.tabIndex = 0;
  split.setAttribute("role", "separator");
  split.setAttribute("aria-orientation", "vertical");
  split.setAttribute("aria-label", words("libraries"));
  const line = div("");
  line.id = "citation-center-splitter-line";
  split.append(line);
  const footer = new PaneFooter(doc);
  /** The strip below stands only while it has something to say. */
  const tell = (text: string) =>
    footer.setStatus("notice", text || null, undefined, true);
  const button = (act: string, run: () => void) => {
    const b = htmlElement(doc, "button");
    b.dataset.act = act;
    b.addEventListener("click", run);
    return b;
  };
  const cancel = button("cancel", () => win.close());
  cancel.textContent = words("cancel");
  const add = button("add", () => void save());
  add.setAttribute("data-center-refresh", "");
  add.disabled = true;
  let libraries: LibraryTree[] = [];
  let index = directory(libraries);
  let inventory: ListedPaper[] = [];
  let paths = new Map<string, string>();
  let proposal: Proposal | null = null;
  let entries = new Map<string, ProposedPaper>();
  let duplicates = new Set<string>();
  let members: PaperMember[] = [];
  let known = new Set<string>();
  let ticks: PaperTicks = { links: new Set(), own: new Set(), out: new Set() };
  /** The papers that can have a tick here: what the AI reads, and what is in. */
  let able = new Set<string>();
  /** The type is chosen; a paper of another one does not stand in the list. */
  const chosen = (p: ListedPaper) => readBy(choice.reads, p, false);
  const collapsed = new Set<string>();
  const changed = new Set<string>();
  let choice: Selection = {
    reads: { ...base.reads, withDoi: false },
    extract: base.extract,
  };
  let links = base.collections ?? [];
  const fields = desk.shown().fields;
  let selected = "",
    only = false,
    disposed = false;
  let turn = 0,
    writing: Promise<DeskAnswer> | null = null;
  let batch: number | undefined;
  let refreshNeeded = false;
  let loading = false;
  const locked = (path: string) => {
    const p = entries.get(path);
    return (
      !p ||
      !able.has(path) ||
      // In the dataset, but not to be read now: taking it out by mistake would
      // keep it out also when it has its PDF.
      (known.has(path) && !!p.snapshot && (!p.pdfs || duplicates.has(path))) ||
      p.by === "itself" ||
      (!p.snapshot && p.by !== "link")
    );
  };
  const state = {
    ticked: new Set<string>(),
    locked,
    status(p: ListedPaper) {
      if (known.has(p.paper)) return "in-dataset" as const;
      if (duplicates.has(p.paper)) return "duplicate" as const;
      return p.pdfs.length ? ("read" as const) : ("no-pdf" as const);
    },
    detail(p: ListedPaper) {
      const entry = entries.get(p.paper);
      return [
        changed.has(p.paper) && words("row-changed"),
        entry?.now === "out" && words("proposal-out"),
        !entry?.snapshot && words("unknown-paper"),
      ]
        .filter(Boolean)
        .join(" · ");
    },
    tick(paths: string[], on: boolean) {
      if (writing) return;
      ticks = setTick(
        ticks,
        { papers: paths.filter((p) => !locked(p)) },
        on,
        index,
      );
      paint();
    },
    whole() {
      selected = String(index.get(selected)?.library.libraryID ?? selected);
      paint(true);
      search.focus();
    },
  };
  const list = chooseGrid(doc, state);
  const selectors = (["rule", "data"] as const).map((which) => {
    const b = selectorButton(doc, which, choice, fields);
    b.addEventListener("click", () => {
      if (writing) return;
      selectorMenu(
        b,
        which,
        choice,
        fields,
        inventory.filter((p) => state.ticked.has(p.paper)).map((p) => p.kind),
        (next) => {
          if (writing) return;
          choice = next;
          paint();
        },
      );
    });
    return b;
  });
  const toggle = div("cc-switch");
  const switches = ["show-all", "show-ticked"].map((act, i) => {
    const set = () => {
      only = !!i;
      paint(true);
    };
    const b = button(act, set);
    const part = htmlElement(doc, "span", words(act));
    part.className = "cc-part";
    part.dataset.label = words(act);
    b.append(part);
    b.addEventListener("keydown", (event) => {
      if (["ArrowLeft", "ArrowRight"].includes((event as KeyboardEvent).key)) {
        event.preventDefault();
        switches[1 - i].click();
        switches[1 - i].focus();
      }
    });
    return b;
  });
  const number = htmlElement(doc, "span");
  number.className = "cc-part-count";
  switches[1].append(number);
  toggle.append(...switches);
  const find = div("choose-search");
  find.append(search);
  const actions = div("choose-actions");
  actions.append(cancel, add);
  tools.append(find, ...selectors, toggle, actions);
  layout.append(tools, tree, list.grid, footer.element, split);
  host.append(layout);
  const picker = { floor: 220, ratio: 0.26 };
  const panes = CenterLayout.attach(
    {
      window: win,
      document: doc,
      picker,
      isMapFullscreen: () => false,
      updateDetailGround: () => {},
    },
    { sidebarWidth: picker.floor, preferredRatio: picker.ratio },
  );
  search.focus();
  search.addEventListener("input", () => paint(true));
  doc.addEventListener("keydown", (event) => {
    const e = event as KeyboardEvent;
    if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
    e.preventDefault();
    if (closeSelector(doc)) return;
    if (search.value) {
      search.value = "";
      search.focus();
      paint(true);
    } else win.close();
  });
  const tone = win.matchMedia("(prefers-color-scheme: dark)")!;
  tone.addEventListener("change", () => paint());
  function link(id: string, on: boolean) {
    const r = index.get(id)!;
    if (writing) return;
    if (!r.depth || id.endsWith("/unfiled")) {
      ticks = setTick(
        ticks,
        { papers: r.library.unfiled.filter((p) => !locked(p)) },
        on,
        index,
      );
      if (r.depth) {
        paint();
        return;
      }
    }
    const keys = new Set(links);
    const ids = r.depth
      ? [id]
      : r.library.collections
          .filter((c) => !on || !c.depth)
          .map((c) => id + "/" + c.key);
    for (const key of ids) {
      const path = paths.get(key)!;
      if (on) keys.add(path);
      else keys.delete(path);
    }
    links = [...keys];
    syncLinks();
    if (!loading) void project();
    paint();
  }
  function syncLinks() {
    const all = new Set(links);
    ticks = {
      ...ticks,
      links: new Set(
        [...paths].filter(([, path]) => all.has(path)).map(([id]) => id),
      ),
    };
  }
  function drawTree(rows: ReturnType<typeof ticksOf>["rows"]) {
    const current = (
      doc.activeElement?.closest("[data-node]") as HTMLElement | null
    )?.dataset.node;
    const visible = new Map<string, HTMLElement>();
    const inherited = new Map<string, string>();
    const fragment = doc.createDocumentFragment();
    for (const [id, r] of index) {
      if (r.depth && (!visible.has(r.parent) || collapsed.has(r.parent)))
        continue;
      const row = div("choose-node");
      visible.set(id, row);
      const name = r.name || words("unfiled");
      row.setAttribute("role", "treeitem");
      row.setAttribute("aria-level", String(r.depth + 1));
      row.setAttribute("aria-selected", String(selected === id));
      row.tabIndex = selected === id ? 0 : -1;
      row.dataset.node = id;
      if (!r.depth) row.dataset.library = id;
      else if (id.endsWith("/unfiled"))
        row.dataset.unfiled = String(r.library.libraryID);
      else row.dataset.collection = id;
      row.style.setProperty("--depth", String(r.depth));
      const { tick, ticked, all } = rows.get(id)!;
      row.setAttribute("aria-checked", tick);
      const through = inherited.get(r.parent);
      if (through || ticks.links.has(id)) inherited.set(id, through ?? name);
      const arrow = htmlElement(doc, "span");
      arrow.className = "choose-arrow";
      const fold = () => {
        if (collapsed.has(id)) collapsed.delete(id);
        else collapsed.add(id);
        for (let key = selected; key; key = index.get(key)?.parent ?? "")
          if (key === id) {
            selected = id;
            break;
          }
        paint(true);
        focusNode(id);
      };
      if (r.children.length) {
        row.setAttribute("aria-expanded", String(!collapsed.has(id)));
        arrow.addEventListener("click", (e) => {
          e.stopPropagation();
          fold();
        });
      }
      const change = () => {
        if (!through) link(id, tick !== "true");
      };
      const title = htmlElement(doc, "span", name);
      title.className = "choose-title";
      const note = through
        ? words("through", { name: through })
        : changed.has(id)
          ? words("row-changed")
          : "";
      if (note) {
        title.append(" · " + note);
        row.setAttribute("aria-label", name + " · " + note);
      }
      fullName(row, title, title.textContent!);
      const count = htmlElement(doc, "small");
      if (ticked) count.append(htmlElement(doc, "b", String(ticked)), " / ");
      count.append(String(all));
      row.append(
        arrow,
        checkbox(doc, name, tick, !!through, change),
        sign(
          doc,
          true,
          !r.depth
            ? r.library.libraryID === Zotero.Libraries.userLibraryID
              ? "library"
              : "library-group"
            : id.endsWith("/unfiled")
              ? "unfiled"
              : "collection",
        ),
        title,
        count,
      );
      const open = (key: string) => {
        if (!visible.has(key)) return;
        selected = key;
        paint(true);
        focusNode(key);
      };
      row.addEventListener("click", () => open(id));
      row.addEventListener("keydown", (event) => {
        const e = event as KeyboardEvent;
        if (e.target !== row) return;
        const keys = [...visible.keys()];
        if (e.key === "Enter") open(id);
        else if (e.key === " ") change();
        else if (e.key === "ArrowDown" || e.key === "ArrowUp")
          open(keys[keys.indexOf(id) + (e.key === "ArrowDown" ? 1 : -1)]);
        else if (e.key === "ArrowLeft") {
          if (r.children.length && !collapsed.has(id)) fold();
          else open(r.parent);
        } else if (e.key === "ArrowRight") {
          if (collapsed.has(id)) fold();
          else open(r.children[0]);
        } else return;
        e.preventDefault();
      });
      fragment.append(row);
    }
    if (current) doc.querySelector(".choose-tip")?.remove();
    tree.replaceChildren(fragment);
    if (current) focusNode(current);
  }
  function focusNode(id: string) {
    const row = [...tree.children].find(
      (row) => (row as HTMLElement).dataset.node === id,
    ) as HTMLElement | undefined;
    row?.scrollIntoView({ block: "nearest" });
    row?.focus({ preventScroll: true });
  }
  function paint(reset = false) {
    if (disposed) return;
    const out = new Set(ticks.out);
    for (const entry of entries.values())
      if (entry.now === "out" && !ticks.own.has(entry.paper))
        out.add(entry.paper);
    able = new Set(
      inventory
        .filter(
          (p) =>
            chosen(p) &&
            (known.has(p.paper) || (p.pdfs.length && !duplicates.has(p.paper))),
        )
        .map((p) => p.paper),
    );
    const projected = ticksOf(
      libraries,
      { ...ticks, out },
      members,
      index,
      able,
    );
    state.ticked = projected.papers;
    drawTree(projected.rows);
    const current = index.get(selected);
    const query = search.value.trim().toLocaleLowerCase();
    const here = (current?.library.papers ?? []).filter((p) =>
      current!.paths.has(p.paper),
    );
    const papers = here.filter(
      (p) =>
        chosen(p) &&
        (!only || state.ticked.has(p.paper)) &&
        (!query ||
          [p.title, p.creator, p.year, p.doi]
            .join(" ")
            .toLocaleLowerCase()
            .includes(query)),
    );
    list.update(papers, query, reset, here.length > 0 && !here.some(chosen));
    for (const b of selectors) labelSelector(b, choice, fields);
    switches.forEach((b, i) => {
      b.tabIndex = only === !!i ? 0 : -1;
      b.setAttribute("aria-pressed", String(only === !!i));
    });
    const counts = countTicks(
      inventory.filter(chosen),
      state.ticked,
      base,
      choice,
      members,
      { papers: base.papers, rows: base.rows.map((r) => r.row) },
      duplicates,
    );
    number.textContent = String(counts.ticked);
    const added = counts.ticked - counts.known;
    add.textContent = words(added === 1 ? "add-one" : added ? "add" : "apply", {
      count: added,
    });
    add.disabled =
      !!writing || !proposal || loading || !choice.reads.kinds.length;
    const numbers = [
      ["ticked", counts.ticked],
      ["known", counts.known],
      ["opened", counts.opened],
    ] as const;
    add.title = [
      numbers
        .filter(([, n]) => n) // What is none is not worth a word.
        .map(([name, n]) => words(name, { n: String(n) }))
        .join(" · "),
      counts.data.more ? words("more-data", counts.data) : "",
      words("grant"),
      words("link-note"),
    ]
      .filter(Boolean)
      .join("\n");
  }

  function fail() {
    loading = false;
    proposal = null;
    add.disabled = true;
    footer.setProgress(null);
    tell("");
    footer.setStatus("retry", words("choose-unavailable"), {
      label: words("open-again"),
      run: () => void project(true),
    });
  }
  async function project(reload = false, stale = false) {
    const request = ++turn;
    add.disabled = true;
    proposal = null;
    const live = () => !disposed && turn === request;
    if (reload) {
      loading = true;
      // A later look leaves the list as it stands and takes no space from it.
      if (!inventory.length)
        footer.setProgress({ text: words("choose-loading") });
    }
    try {
      if (reload) {
        const fresh = await sources.tree();
        if (!live()) return;
        const previousInventory = inventory;
        libraries = fresh;
        index = directory(fresh);
        inventory = fresh.flatMap((l) => l.papers);
        if (previousInventory.length) {
          const old = new Map(previousInventory.map((p) => [p.paper, p]));
          for (const p of inventory) {
            const earlier = old.get(p.paper);
            if (
              !earlier ||
              earlier.title !== p.title ||
              earlier.pdfs.length !== p.pdfs.length
            )
              changed.add(p.paper);
          }
        }
        paths = new Map(
          fresh.flatMap((l) =>
            l.collections.map(
              (c) =>
                [
                  l.libraryID + "/" + c.key,
                  Zotero.URI.getLibraryPath(l.libraryID) +
                    "/collections/" +
                    c.key,
                ] as const,
            ),
          ),
        );
        if (!index.has(selected)) selected = String(fresh[0]?.libraryID ?? "");
        syncLinks();
      }
      if (stale) {
        await desk.settled();
        if (!live()) return;
        const fresh = desk.shown().open;
        if (!fresh || fresh.object !== base.object) {
          fail();
          return;
        }
        const previous = new Map(base.papers.map((p) => [p.paper, p]));
        for (const p of fresh.papers)
          if (
            previous.get(p.paper)?.read !== p.read ||
            previous.get(p.paper)?.by !== p.by
          )
            changed.add(p.paper);
        const present = new Set(fresh.papers.map((p) => p.paper));
        for (const p of previous.keys()) if (!present.has(p)) changed.add(p);
        for (const [id, path] of paths)
          if (
            !!base.collections?.includes(path) !==
            !!fresh.collections?.includes(path)
          )
            changed.add(id);
        links = rebase(base.collections ?? [], links, fresh.collections ?? []);
        choice = {
          reads: {
            kinds: rebase(
              base.reads.kinds,
              choice.reads.kinds,
              fresh.reads.kinds,
            ),
            withDoi: false,
          },
          extract: rebase(base.extract, choice.extract, fresh.extract),
        };
        base = fresh;
        syncLinks();
      }
      const projectedLinks = links;
      const result = await desk.propose(base, {
        papers: inventory.map((p) => p.paper),
        collections: links,
        inventory,
      });
      if (!live()) return;
      if (projectedLinks !== links) {
        loading = false;
        return project(false, stale);
      }
      if (!result) {
        fail();
        return;
      }
      if (result === "changed") {
        if (stale) {
          fail();
          return;
        }
        return project(true, true);
      }
      proposal = result;
      entries = new Map(result.papers.map((p) => [p.paper, p]));
      duplicates = new Set(
        result.papers.filter((p) => p.duplicateOf?.length).map((p) => p.paper),
      );
      known = new Set(base.papers.map((p) => p.paper));
      members = base.papers.map((p) => ({
        paper: p.paper,
        shown: p.shown,
        by: p.by ?? "itself",
        always: p.read === "always",
      }));
      loading = false;
      footer.setProgress(null);
      footer.setStatus("retry", null);
      tell(stale ? words("choose-changed") : "");
      paint();
    } catch {
      if (live()) fail();
    }
  }
  async function save() {
    if (!proposal || writing || loading || add.disabled) return;
    const before = proposal;
    // Only what the user ticked or cleared is written. What a linked collection
    // brings is a member also while it has no tick here: it is read as soon as
    // its type is chosen or it has a PDF.
    const out = new Set(ticks.out);
    const own = (p: ProposedPaper) =>
      able.has(p.paper) && ticks.own.has(p.paper);
    const brought = (p: ProposedPaper) =>
      p.by === "itself"
        ? !!p.snapshot
        : p.by === "link" && p.now !== "out" && !out.has(p.paper);
    const given: Proposal = {
      ...before,
      ...choice,
      papers: before.papers.map((p) => ({
        ...p,
        ticked: own(p) || brought(p),
        ...(own(p) && p.by !== "itself" && { own: true as const }),
      })),
    };
    const busy = (on: boolean) => {
      for (const region of [tree, list.grid, find, ...selectors, toggle])
        region.toggleAttribute("inert", on);
      add.disabled = on;
    };
    busy(true);
    try {
      writing = desk.add(given);
      const result = await writing;
      if (disposed) return;
      if (result.kind === "saved" || result.kind === "failed") {
        win.close();
        return;
      }
      writing = null;
      busy(false);
      if (result.kind === "changed" || refreshNeeded) {
        refreshNeeded = false;
        await project(true, true);
      } else {
        tell(words("answer-" + result.kind));
        paint();
      }
    } catch {
      writing = null;
      if (!disposed) {
        busy(false);
        fail();
      }
    }
  }
  const stop = sources.watch(() => {
    if (disposed) return;
    if (writing) {
      refreshNeeded = true;
      return;
    }
    if (batch !== undefined) return;
    batch = win.setTimeout(() => {
      batch = undefined;
      if (writing) refreshNeeded = true;
      else void project(true);
    }, 200);
  });
  void project(true);
  return () => {
    disposed = true;
    list.stop();
    panes?.dispose();
    stop();
    if (batch !== undefined) win.clearTimeout(batch);
    return writing;
  };
}

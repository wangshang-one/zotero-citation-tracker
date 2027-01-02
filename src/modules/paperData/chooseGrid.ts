import { htmlElement } from "../windowDom";
import { words } from "./dataViewDom";
import { kindName } from "./chooseMenus";
import type { ListedPaper } from "./viewContract";
import type { Tick } from "./ticks";

export function checkbox(
  document: Document,
  name: string,
  tick: Tick,
  disabled: boolean,
  run: () => void,
) {
  const box = htmlElement(document, "input");
  box.type = "checkbox";
  box.tabIndex = -1;
  box.className = "choose-tick";
  box.checked = tick === "true";
  box.indeterminate = tick === "mixed";
  box.disabled = disabled;
  box.setAttribute("aria-label", name);
  box.setAttribute("aria-checked", tick);
  box.addEventListener("click", (event) => {
    event.stopPropagation();
    if (!box.disabled) run();
  });
  return box;
}

export function sign(document: Document, folder: boolean, name: string) {
  const img = htmlElement(document, "img");
  img.alt = "";
  const dark = document.defaultView!.matchMedia(
    "(prefers-color-scheme: dark)",
  )!.matches;
  if (name)
    img.src =
      "chrome://zotero/skin/" +
      (folder ? "collection-tree" : "item-type") +
      "/16/" +
      (dark ? "dark" : "light") +
      "/" +
      name.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()) +
      ".svg";
  return img;
}

export function fullName(row: HTMLElement, title: HTMLElement, text: string) {
  title.title = text;
  const document = row.ownerDocument!;
  row.addEventListener("focus", () => {
    document.querySelector(".choose-tip")?.remove();
    if (
      !row.matches(":focus-visible") ||
      title.scrollWidth <= title.clientWidth
    )
      return;
    const tip = htmlElement(document, "div", text);
    tip.className = "choose-tip";
    tip.setAttribute("role", "tooltip");
    document.getElementById("citation-center-host")!.append(tip);
    const at = row.getBoundingClientRect();
    const window = document.defaultView!;
    tip.style.left =
      Math.max(0, Math.min(at.left, window.innerWidth - tip.offsetWidth)) +
      "px";
    const below = window.innerHeight - at.bottom;
    if (tip.getBoundingClientRect().height > below && at.top > below)
      tip.style.bottom = Math.ceil(window.innerHeight - at.top) + "px";
    else tip.style.top = Math.ceil(at.bottom) + "px";
    row.addEventListener("blur", () => tip.remove(), { once: true });
  });
}

interface GridState {
  ticked: Set<string>;
  locked: (path: string) => boolean;
  status: (p: ListedPaper) => "read" | "no-pdf" | "in-dataset" | "duplicate";
  detail: (p: ListedPaper) => string;
  tick: (paths: string[], on: boolean) => void;
  whole: () => void;
}

export function chooseGrid(document: Document, state: GridState) {
  const win = document.defaultView!;
  const grid = htmlElement(document, "div");
  grid.className = "choose-grid";
  grid.setAttribute("role", "grid");
  grid.setAttribute("aria-label", words("paper"));
  const head = htmlElement(document, "div");
  head.className = "choose-row choose-head";
  head.setAttribute("role", "row");
  const scroll = htmlElement(document, "div");
  scroll.className = "choose-scroll";
  scroll.tabIndex = -1;
  const space = htmlElement(document, "div");
  scroll.append(space);
  grid.append(head, scroll);
  let list: ListedPaper[] = [];
  let order = "title",
    direction = 1,
    active = 0;
  let query = "";
  let otherTypes = false;
  const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: "base",
  });
  const titles = new Map<string, string>();
  function kind(p: ListedPaper) {
    if (!titles.has(p.kind)) titles.set(p.kind, kindName(p.kind));
    return titles.get(p.kind)!;
  }
  const year = (p: ListedPaper) => String(p.year ?? "");
  const label = (p: ListedPaper) =>
    order === "year"
      ? year(p)
      : order === "kind"
        ? kind(p)
        : order === "row-status"
          ? state.status(p)
          : p.title;
  const shown = () =>
    list.filter((p) => !state.locked(p.paper)).map((p) => p.paper);
  /** A narrow grid keeps the two column names for a screen reader alone. */
  const seen = (control: HTMLElement) =>
    (control.parentElement as HTMLElement).offsetWidth > 1;
  function focusSort() {
    const sorted = head.querySelector<HTMLElement>("[aria-sort] button");
    // A narrow grid hides the year and kind columns but keeps their ordering.
    (sorted && seen(sorted) ? sorted : head.querySelector("button"))?.focus();
  }
  function drawHead() {
    const at = [...head.children].findIndex((cell) =>
      cell.contains(document.activeElement),
    );
    head.replaceChildren();
    const paths = shown();
    const n = paths.reduce((n, path) => n + Number(state.ticked.has(path)), 0);
    const tick = checkbox(
      document,
      words("tick-shown"),
      !n ? "false" : n === paths.length ? "true" : "mixed",
      !paths.length,
      () => state.tick(paths, n !== paths.length),
    );
    tick.title = words("tick-shown");
    tick.dataset.act = "tick-shown";
    const first = htmlElement(document, "div");
    first.setAttribute("role", "columnheader");
    first.append(tick);
    head.append(first);
    for (const key of ["title", "kind", "year", "row-status"]) {
      const th = htmlElement(document, "div");
      th.setAttribute("role", "columnheader");
      if (order === key)
        th.setAttribute(
          "aria-sort",
          direction === 1 ? "ascending" : "descending",
        );
      const b = htmlElement(document, "button", words(key));
      b.tabIndex = -1;
      b.addEventListener("click", () => {
        direction = order === key ? -direction : 1;
        order = key;
        update(list, query, true);
        focusSort();
      });
      th.append(b);
      head.append(th);
    }
    if (at >= 0)
      head.children[at].querySelector<HTMLElement>("button,input")?.focus();
  }
  const height = () => head.getBoundingClientRect().height || 1;
  function draw(focus = false) {
    const h = height();
    space.style.height = list.length * h + "px";
    if (focus && list.length) {
      if (active * h < scroll.scrollTop) scroll.scrollTop = active * h;
      if ((active + 1) * h > scroll.scrollTop + scroll.clientHeight)
        scroll.scrollTop = (active + 1) * h - scroll.clientHeight;
    }
    const start = Math.max(0, Math.floor(scroll.scrollTop / h) - 2);
    const end = Math.min(
      list.length,
      Math.ceil((scroll.scrollTop + scroll.clientHeight) / h) + 2,
    );
    const had = space.contains(document.activeElement);
    if (had) document.querySelector(".choose-tip")?.remove();
    const fragment = document.createDocumentFragment();

    grid.tabIndex = list.length ? -1 : 0;
    grid.setAttribute("aria-rowcount", String(list.length + 1));
    if (!list.length) {
      const empty = htmlElement(
        document,
        "div",
        words(
          query ? "no-match" : otherTypes ? "no-chosen-type" : "choose-empty",
        ),
      );
      empty.className = "choose-empty";
      if (query) {
        const whole = htmlElement(document, "button", words("whole"));
        whole.addEventListener("click", state.whole);
        empty.append(whole);
      }
      fragment.append(empty);
    }
    if (!focus && list.length)
      active = Math.max(start, Math.min(active, end - 1));
    for (let i = start; i < end; i++) {
      const p = list[i],
        path = p.paper;
      const row = htmlElement(document, "div");
      row.className = "choose-row";
      row.dataset.paper = path;
      row.dataset.read = state.status(p);
      row.setAttribute("role", "row");
      row.setAttribute("aria-rowindex", String(i + 2));
      row.style.top = i * h + "px";
      row.tabIndex = i === active ? 0 : -1;
      const tick = state.ticked.has(path);
      const title = p.title || words("unknown-paper");
      const toggle = () => state.tick([path], !tick);
      const cell = () => {
        const el = htmlElement(document, "div");
        el.setAttribute("role", "gridcell");
        row.append(el);
        return el;
      };
      cell().append(
        checkbox(
          document,
          title,
          tick ? "true" : "false",
          state.locked(path),
          toggle,
        ),
      );
      const name = cell();
      name.className = "choose-name";
      const text = htmlElement(document, "span", title);
      text.className = "choose-title";
      name.append(sign(document, false, p.kind), text);
      fullName(row, text, title);
      const type = cell();
      type.className = "choose-kind";
      type.textContent = kind(p);
      type.title = kind(p);
      const date = cell();
      date.className = "choose-year";
      date.textContent = year(p);
      const read = cell();
      read.className = "choose-read";
      const status = state.status(p);
      const info = state.detail(p);
      // The tick says whether the paper is read; here stands why it has none.
      const reason = {
        read: "",
        "no-pdf": words("no-pdf"),
        duplicate: words("doi-short"),
        "in-dataset": words("in-dataset"),
      }[status];
      if (reason) read.append(htmlElement(document, "span", reason));
      if (info) {
        const note = htmlElement(document, "small", info);
        name.append(note);
        name.title = info;
      }
      read.title = status === "duplicate" ? words("doi-known") : reason;
      // A tick or button takes focus before its click rebuilds the rows.
      row.addEventListener("focusin", () => {
        space
          .querySelector<HTMLElement>('[tabindex="0"]')
          ?.setAttribute("tabindex", "-1");
        active = i;
        row.tabIndex = 0;
      });
      row.addEventListener("click", (event) => {
        if (
          event.target === row ||
          !(event.target as Element).closest("button,input")
        )
          row.focus();
      });
      row.addEventListener("keydown", (event) => {
        const e = event as KeyboardEvent;
        if (e.target !== row) return;
        if (e.key === " ") {
          e.preventDefault();
          toggle();
        } else if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
          e.preventDefault();
          active = Math.min(
            list.length - 1,
            Math.max(
              0,
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? list.length - 1
                  : i + (e.key === "ArrowUp" ? -1 : 1),
            ),
          );
          draw(true);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          focusSort();
        }
      });
      fragment.append(row);
    }
    space.replaceChildren(fragment);
    if (focus || had)
      (space.querySelector<HTMLElement>('[tabindex="0"]') ?? grid).focus({
        preventScroll: true,
      });
  }
  head.addEventListener("keydown", (event) => {
    const e = event as KeyboardEvent;
    const buttons = [
      ...head.querySelectorAll<HTMLElement>("button,input"),
    ].filter(seen);
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      draw(true);
    }
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      buttons[at + (e.key === "ArrowRight" ? 1 : -1)]?.focus();
    }
  });
  grid.addEventListener("keydown", (event) => {
    const e = event as KeyboardEvent;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      e.preventDefault();
      state.tick(shown(), true);
    }
  });
  function update(
    papers: ListedPaper[],
    filter: string,
    reset: boolean,
    /** There are papers, but none of a chosen type. */
    others = otherTypes,
  ) {
    query = filter;
    otherTypes = others;
    const path = list[active]?.paper;
    list = papers
      .slice()
      .sort((a, b) => direction * collator.compare(label(a), label(b)));
    if (!reset && path) {
      const retained = list.findIndex((p) => p.paper === path);
      if (retained >= 0) active = retained;
    }
    if (reset) {
      scroll.scrollTop = 0;
      active = 0;
    }
    drawHead();
    // Changing the reading status can move the focused paper out of view.
    draw(
      !reset &&
        list[active]?.paper === path &&
        space.contains(document.activeElement),
    );
  }
  scroll.addEventListener("scroll", () => draw());
  const observer = new (win as Window & typeof globalThis).ResizeObserver(() =>
    draw(),
  );
  observer.observe(scroll);
  observer.observe(head);
  return { grid, update, stop: () => observer.disconnect() };
}

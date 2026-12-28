import type { TagElementProps } from "zotero-plugin-toolkit";
import type { CitationTemporalStatus } from "./citationClassification";
import type { CitationLibraryStatusKind } from "./citationLibrary";
import { getString } from "../utils/locale";
import {
  publicationTicket,
  publishIf,
  type PublicationTicket,
} from "../utils/publication";
import { renderTitlesIn } from "./richTitle";
import {
  type CitationReadingPosition,
  captureCitationReadingPosition,
  focusReader,
  restoreCitationReadingPosition,
} from "./citationReadingPosition";

export const CITATION_RESULT_BATCH_SIZE = 50;

export type CitationResultFilter =
  "all" | "new" | "in-library" | "not-in-library" | "no-doi";

export interface CitationResultListEntry<T> {
  id: string;
  value: T;
  temporalStatus: CitationTemporalStatus;
  libraryStatus: CitationLibraryStatusKind;
}

export interface CitationResultListSnapshot<T> {
  visible: CitationResultListEntry<T>[];
  filteredCount: number;
  totalCount: number;
  hasMore: boolean;
  filter: CitationResultFilter;
  filterCounts: Record<CitationResultFilter, number>;
}

function matchesFilter<T>(
  entry: CitationResultListEntry<T>,
  filter: CitationResultFilter,
): boolean {
  if (filter === "new") {
    return entry.temporalStatus === "new" || entry.temporalStatus === "unread";
  }
  if (filter === "in-library") {
    return (
      entry.libraryStatus === "in-target-library" ||
      entry.libraryStatus === "in-other-library"
    );
  }
  if (filter === "not-in-library") {
    return entry.libraryStatus === "not-in-library";
  }
  // A citing work without a usable DOI cannot be matched either way. It has
  // its own filter so it is reachable and so the library counts add up.
  if (filter === "no-doi") {
    return entry.libraryStatus === "unmatchable";
  }
  return true;
}

export class CitationResultListModel<T> {
  private filter: CitationResultFilter;
  private visibleLimit: number;
  /** Entries kept under the Unread choice after their status changed to
   * read (user decision 2026-09-24: the user's own Mark as Read does not
   * remove the card being looked at; re-choosing a filter does). */
  private readonly retained = new Set<string>();

  constructor(
    private readonly entries: CitationResultListEntry<T>[],
    private readonly batchSize = CITATION_RESULT_BATCH_SIZE,
    initialFilter: CitationResultFilter = "all",
  ) {
    if (!Number.isSafeInteger(batchSize) || batchSize < 1) {
      throw new Error("Citation result batch size must be a positive integer.");
    }
    this.filter = initialFilter;
    this.visibleLimit = batchSize;
  }

  setFilter(filter: CitationResultFilter): void {
    this.filter = filter;
    this.visibleLimit = this.batchSize;
    this.retained.clear();
  }

  loadNext(): void {
    this.visibleLimit += this.batchSize;
  }

  viewState(): { filter: CitationResultFilter; visibleLimit: number } {
    return { filter: this.filter, visibleLimit: this.visibleLimit };
  }
  restoreView(state: {
    filter: CitationResultFilter;
    visibleLimit: number;
  }): void {
    this.filter = state.filter;
    this.visibleLimit = Math.max(this.batchSize, state.visibleLimit);
  }
  /** Carry only this paper's on-screen Unread cards across a detail rebuild. */
  readRetention(): string[] {
    if (this.filter !== "new") return [];
    return [
      ...new Set([
        ...this.retained,
        ...this.entries
          .filter((entry) => matchesFilter(entry, "new"))
          .map((entry) => entry.id),
      ]),
    ];
  }
  restoreReadRetention(ids: readonly string[]): void {
    if (this.filter !== "new") return;
    const available = new Set(this.entries.map((entry) => entry.id));
    for (const id of ids) if (available.has(id)) this.retained.add(id);
  }
  isRetainedRead(id: string): boolean {
    return this.filter === "new" && this.retained.has(id);
  }
  replaceEntries(entries: CitationResultListEntry<T>[]): void {
    // Under Unread the cards on screen stay on screen through a status
    // change; the retention lasts until the filter is chosen again.
    if (this.filter === "new")
      for (const entry of this.entries)
        if (matchesFilter(entry, "new")) this.retained.add(entry.id);
    // A work the new entries do not have leaves the list, and is not taken
    // for a retained one if it comes back.
    const present = new Set(entries.map((entry) => entry.id));
    for (const id of this.retained)
      if (!present.has(id)) this.retained.delete(id);
    this.entries.splice(0, this.entries.length, ...entries);
  }

  updateLibraryStatus(
    id: string,
    libraryStatus: CitationLibraryStatusKind,
  ): void {
    const entry = this.entries.find((candidate) => candidate.id === id);
    if (entry) entry.libraryStatus = libraryStatus;
  }

  updateTemporalStatus(
    id: string,
    temporalStatus: CitationTemporalStatus,
  ): void {
    const entry = this.entries.find((candidate) => candidate.id === id);
    if (entry) entry.temporalStatus = temporalStatus;
  }

  snapshot(): CitationResultListSnapshot<T> {
    const filterCounts: Record<CitationResultFilter, number> = {
      all: 0,
      new: 0,
      "in-library": 0,
      "not-in-library": 0,
      "no-doi": 0,
    };
    const filtered: CitationResultListEntry<T>[] = [];
    for (const entry of this.entries) {
      filterCounts.all += 1;
      if (matchesFilter(entry, "new")) filterCounts.new += 1;
      if (matchesFilter(entry, "in-library")) filterCounts["in-library"] += 1;
      if (matchesFilter(entry, "not-in-library")) {
        filterCounts["not-in-library"] += 1;
      }
      if (matchesFilter(entry, "no-doi")) filterCounts["no-doi"] += 1;
      if (matchesFilter(entry, this.filter) || this.retained.has(entry.id))
        filtered.push(entry);
    }
    return {
      visible: filtered.slice(0, this.visibleLimit),
      filteredCount: filtered.length,
      totalCount: this.entries.length,
      hasMore: filtered.length > this.visibleLimit,
      filter: this.filter,
      filterCounts,
    };
  }
}

export function applyCitationResultLibraryStatusChange<T>(
  model: CitationResultListModel<T>,
  id: string,
  libraryStatus: CitationLibraryStatusKind,
  render: () => void,
): void {
  model.updateLibraryStatus(id, libraryStatus);
  render();
}

/** The filter choices offered in the Citations View, in menu order. No-DOI
 * works stay reachable under All with their No DOI badge (2026-09-22). */
export const CITATION_RESULT_FILTER_CHOICES: readonly CitationResultFilter[] = [
  "all",
  "new",
  "in-library",
  "not-in-library",
];

export function citationResultFilterLabel(
  filter: CitationResultFilter,
): string {
  switch (filter) {
    // "Unread Citations" (user decision 2026-09-24): the sidebar's Unread
    // counts papers, this choice counts the selected paper's citations.
    case "new":
      return getString("result-filter-new-citations");
    case "in-library":
      return getString("result-filter-in-library");
    case "not-in-library":
      return getString("result-filter-not-in-library");
    case "no-doi":
      return getString("citation-status-no-doi");
    default:
      return getString("result-filter-all-citations");
  }
}

/** The pane's filter dropdown as the list sees it: the list keeps its value
 * and per-choice counts current; the controller commits the choices. */
export interface CitationResultFilterControl {
  value: string;
  setOptionLabel(value: string, label: string): void;
}

export interface CitationResultListElementOptions {
  loadMore?: string;
}

/** The list's own elements: the truncation status
 * line, the card container and Load More. The filter lives in the pane's
 * toolbar (doc/archive/CENTER_MERGE_PLAN.md, "Right pane"). */
export function citationResultListElements(
  listID: string,
  options: CitationResultListElementOptions = {},
): TagElementProps[] {
  return [
    {
      tag: "div",
      namespace: "html",
      classList: ["cc-list-status"],
      attributes: { id: `${listID}-status`, "aria-live": "polite" },
    },
    {
      tag: "section",
      namespace: "html",
      attributes: { id: `${listID}-items`, "aria-live": "polite" },
    },
    {
      tag: "button",
      namespace: "html",
      classList: ["cc-load-more"],
      attributes: { id: `${listID}-more`, type: "button" },
      properties: {
        textContent: options.loadMore ?? getString("result-load-more"),
      },
    },
  ];
}

/** How a long list paints in batches (design G-1, in the store): rows per batch, what each render depends on, the yield between
 * batches, whether the read the list shows is still current, and where the
 * batched work is reported. */
export interface CitationResultBatching {
  size: number;
  ticket(): PublicationTicket;
  yield(remaining: number, ticket: PublicationTicket): Promise<void>;
  publishable(): boolean;
  track(work: Promise<void>): void;
  /** Called once every row of a render is painted. */
  painted?(): void;
}

/** How a row follows a mark in its place: nothing but what the mark says changes. */
export interface CitationResultMarking<T> {
  /** What an entry has besides its read state; if that changes, or anything
   * else of the entry, the row is built anew. */
  rest(value: T): unknown;
  mark(row: HTMLElement, entry: CitationResultListEntry<T>): void;
}

/** The place that a new list is to show. It holds until all rows stand: the first
 * ones can be too few for it. */
export interface CitationResultPlace {
  wanted?: CitationReadingPosition;
}

export function bindCitationResultList<T>(
  document: Document,
  listID: string,
  model: CitationResultListModel<T>,
  renderEntry: (entry: CitationResultListEntry<T>) => TagElementProps,
  filterControl?: CitationResultFilterControl,
  batch?: CitationResultBatching,
  marking?: CitationResultMarking<T>,
  reading: CitationResultPlace = {},
): (options?: { resetReadingPosition?: boolean }) => void {
  const container = document.getElementById(`${listID}-items`);
  const status = document.getElementById(`${listID}-status`);
  const more = document.getElementById(
    `${listID}-more`,
  ) as HTMLButtonElement | null;
  if (!container || !status || !more) return () => {};

  /** All that a row was painted from, and that without the read state. */
  const signatures = new WeakMap<Element, { all: string; rest?: string }>();
  let renders = 0;
  /** A new list stays at its top, also when a line comes above its first row, until
   * all rows stand or the reader scrolls. */
  let atTop = !reading.wanted;
  const render = (options?: { resetReadingPosition?: boolean }) => {
    renders++;
    const scroller = container.closest(
      "#citation-center-detail",
    ) as HTMLElement | null;
    // Explicit filter choices start a new result list; passive updates keep
    // the current reading anchor. Every part that is painted keeps it for
    // itself, so that the reader can scroll or leave between two parts.
    let toTop = options?.resetReadingPosition;
    if (toTop) {
      reading.wanted = undefined;
      atTop = true;
    }
    const part = (rows: CitationResultListEntry<T>[], last: boolean) => {
      const position =
        toTop || (atTop && !scroller?.scrollTop)
          ? { scrollTop: 0, anchors: [] }
          : (reading.wanted ??
            (scroller && captureCitationReadingPosition(scroller)));
      toTop = false;
      for (const entry of rows) paint(entry);
      if (last) finish();
      if (scroller && position)
        restoreCitationReadingPosition(scroller, position);
      if (!last) return;
      reading.wanted = undefined;
      atTop = false;
      if (scroller) focusReader(scroller, true);
      batch?.painted?.();
    };
    const snapshot = model.snapshot();
    if (filterControl) {
      // The dropdown shows the current choice with its count.
      for (const filter of CITATION_RESULT_FILTER_CHOICES)
        filterControl.setOptionLabel(
          filter,
          getString("result-filter-count", {
            args: {
              label: citationResultFilterLabel(filter),
              count: snapshot.filterCounts[filter],
            },
          }),
        );
      if (filterControl.value !== snapshot.filter)
        filterControl.value = snapshot.filter;
    }
    const previous = new Map(
      [
        ...container.querySelectorAll<HTMLElement>(
          "[data-citation-result-entry-id]",
        ),
      ].map((card) => [card.dataset.citationResultEntryId!, card]),
    );
    const retained = new Set<Element>();
    let cursor: Element | null = container.firstElementChild;
    const place = (card: Element) => {
      if (card !== cursor) container.insertBefore(card, cursor);
      cursor = card.nextElementSibling;
      retained.add(card);
    };
    const paint = (entry: CitationResultListEntry<T>) => {
      const signature = {
        all: JSON.stringify([
          entry.value,
          entry.temporalStatus,
          entry.libraryStatus,
        ]),
        rest:
          marking &&
          JSON.stringify([marking.rest(entry.value), entry.libraryStatus]),
      };
      const old = previous.get(entry.id);
      const painted = old && signatures.get(old);
      if (old && painted?.all === signature.all) {
        place(old);
        return;
      }
      if (old && marking && painted?.rest === signature.rest) {
        marking.mark(old, entry);
        signatures.set(old, signature);
        place(old);
        return;
      }
      const properties = renderEntry(entry);
      properties.attributes = {
        ...properties.attributes,
        "data-citation-result-entry-id": entry.id,
      };
      const card = ztoolkit.UI.appendElement(properties, container);
      // A title's markup is rendered once the card exists; the props tree
      // that built it can only carry data.
      renderTitlesIn(card as Element);
      signatures.set(card as Element, signature);
      // The old card goes in the same step, not at the end of the paint: no
      // moment between two batches shows both.
      if (old) {
        if (cursor === old) cursor = card as Element;
        old.replaceWith(card as Element);
      }
      place(card as Element);
    };
    if (!batch || snapshot.visible.length <= batch.size) {
      part(snapshot.visible, true);
      return;
    }
    // A long list is painted in batches that yield. Each batch carries the
    // ticket of its render: once anything that render depends on changed, or
    // a later render began, the rest paints nothing.
    const ticket = [...batch.ticket(), ...publicationTicket(() => renders)];
    batch.track(
      (async () => {
        for (let start = 0; ; start += batch.size) {
          const next = start + batch.size;
          const remaining = snapshot.visible.length - next;
          const painted = publishIf(ticket, () =>
            part(snapshot.visible.slice(start, next), remaining <= 0),
          );
          if (!painted || remaining <= 0) return;
          await batch.yield(remaining, ticket);
        }
      })(),
    );
    function finish() {
      if (!container || !status || !more) return;
      for (const child of [...container.children])
        if (!retained.has(child)) child.remove();
      if (!snapshot.filteredCount) {
        ztoolkit.UI.appendElement(
          {
            tag: "p",
            namespace: "html",
            classList: ["cc-empty"],
            properties: {
              textContent: getString(
                snapshot.totalCount ? "result-no-matches" : "result-none",
              ),
            },
          },
          container,
        );
      }
      status.textContent = snapshot.hasMore
        ? getString("result-showing-count", {
            args: {
              visible: snapshot.visible.length,
              filtered: snapshot.filteredCount,
              total: snapshot.totalCount,
            },
          })
        : "";
      more.style.display = snapshot.hasMore ? "inline-flex" : "none";
    }
  };

  more.addEventListener("click", () => {
    // A list whose read is no longer current shows no further page of it.
    if (batch && !batch.publishable()) return;
    model.loadNext();
    render();
  });
  container.addEventListener(
    "citation-library-status-change",
    (event: Event) => {
      const customEvent = event as CustomEvent<{
        kind?: CitationLibraryStatusKind;
      }>;
      const card = (event.target as Element | null)?.closest(
        "[data-citation-result-entry-id]",
      ) as HTMLElement | null;
      if (card?.dataset.citationResultEntryId && customEvent.detail?.kind) {
        applyCitationResultLibraryStatusChange(
          model,
          card.dataset.citationResultEntryId,
          customEvent.detail.kind,
          render,
        );
      }
    },
  );
  container.addEventListener(
    "citation-temporal-status-change",
    (event: Event) => {
      const customEvent = event as CustomEvent<{
        kind?: CitationTemporalStatus;
      }>;
      const card = (event.target as Element | null)?.closest(
        "[data-citation-result-entry-id]",
      ) as HTMLElement | null;
      if (card?.dataset.citationResultEntryId && customEvent.detail?.kind) {
        model.updateTemporalStatus(
          card.dataset.citationResultEntryId,
          customEvent.detail.kind,
        );
        render();
      }
    },
  );
  render();
  return render;
}

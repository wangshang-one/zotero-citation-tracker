import { getString } from "../utils/locale";
import {
  citationCenterSidebarPaperOpacity,
  type CenterViewChoice,
} from "./citationCenterView";
import {
  filterCitationCenterCandidates,
  type CitationCenterSidebarFilter,
} from "./citationCenterModel";
import type { PaperMonitored } from "./effectiveMonitoring";
import { zoteroItemLibraryLocationDetails } from "./citationLibrary";
import {
  zoteroNavigationDestinationsForItems,
  zoteroNavigationMenuKind,
  type ZoteroNavigationDestination,
} from "./citationNavigation";
import {
  openNativePopupMenuAtScreen,
  removeNativePopupMenu,
  type NativePopupMenuEntry,
} from "./nativePopupMenu";
import type { PaneFooterNotice } from "./paneFooter";
import { RICH_TITLE_ATTRIBUTE, renderTitlesIn, titleText } from "./richTitle";
import {
  trackerRuntimeEpoch,
  trackerStoreEnabled,
  trackerStoreRevision,
  trackUnreadViewWork,
  unreadPublicationBatch,
} from "./trackerStoreAccess";
import { htmlElement, markUnreadAvailability } from "./windowDom";
import {
  publicationTicket,
  publishIf,
  ticketCurrent,
  type PublicationTicket,
} from "../utils/publication";

/** Rows painted between two yields of a batched publication. */
const SIDEBAR_PUBLICATION_BATCH = 50;

/** What the sidebar needs of a paper to list it. */
export interface SidebarPaper {
  readonly key: string;
  readonly title: string;
  readonly item?: Zotero.Item;
  readonly remote?: { id: string; doi: string };
  readonly monitored: PaperMonitored;
  readonly unreadCount: number;
}

/** What a row shows: the paper as painted last, and the values that need a
 * row of its own when they change. */
interface SidebarRow<P> {
  paper?: P;
  readonly signature: string;
}

/** What the sidebar needs from the window around it. */
export interface CenterSidebarHost<P extends SidebarPaper> {
  readonly document: Document;
  readonly closed: boolean;
  /** Every paper this window can list, monitored or retained. */
  papers(): P[];
  /** The window's selected paper. */
  selectedKey(): string;
  /** The papers viewed recently, newest first. */
  recentKeys(): readonly string[];
  /** How many papers are monitored, for the Monitoring count. */
  /** Undefined while the monitored set is not known. */
  monitoredCount(): number | undefined;
  /** The window's view, which a new window opens on. */
  currentView(): CenterViewChoice;
  /** A row was chosen. */
  select(paper: P): void;
  /** A row's More… asked for its own window. */
  openInNewWindow(paper: P, filter: CitationCenterSidebarFilter): void;
  /** Show an item where Zotero keeps it. */
  openDestination(destination: ZoteroNavigationDestination): void;
  /** The list's own notices, under the papers. */
  announce(key: string, notice: PaneFooterNotice | null): void;
  /** Refresh All follows what the list holds. */
  refreshActionsChanged(): void;
  /** A longer header row may need a wider pane. */
  ensureFits(): void;
  /** Under the tracker store switch: whether the papers' unread counts come
   * from a current read of the summaries (design R1). */
  unreadAvailability?(): "current" | "updating" | "unavailable";
}

/**
 * The Citation Tracker window's left pane: the three filters, the list of
 * papers, the marks on each row and the menu a row opens.
 *
 * Extracted from `openCitationCenterDialog` as step 4 of
 * doc/plans/CENTER_DECOMPOSITION_PLAN.md. The filter, the row a scroll should
 * reveal and the paper Unread keeps after its count reaches zero are this
 * pane's own state; the papers themselves, the viewing history and the
 * selection stay the window's, which is why they arrive through the host.
 */
export class CenterSidebar<P extends SidebarPaper> {
  private filterChoice: CitationCenterSidebarFilter;
  /**
   * Where the next render scrolls the selected row: "start" after a switch
   * to Monitoring or Unread (the row comes to the top of the list by
   * scrolling, never by reordering, so its neighbours stay reachable), else
   * the nearest edge.
   */
  private reveal: ScrollLogicalPosition | undefined;
  /**
   * The selected paper the Unread list keeps after its unread count reached
   * zero (its row was listed when selected; user decision 2026-09-24).
   * Cleared by a filter choice or another selection.
   */
  private retainedUnreadKey = "";
  /** The just-left read row stays for one short collapse so the next selected
   * row can take focus before the Unread list closes the gap. */
  private departingUnreadKey = "";
  private departingRow?: HTMLElement;
  private departingWrapper?: HTMLElement;
  private departingTimer?: number;
  private departingTicket?: PublicationTicket;
  private disposed = false;
  /** Each render's number; a batched render stops once a later one began. */
  private renderToken = 0;
  /** Reused rows dispatch with the current paper, never an earlier snapshot. */
  private readonly rows = new WeakMap<Element, SidebarRow<P>>();

  constructor(
    private readonly host: CenterSidebarHost<P>,
    initialFilter: CitationCenterSidebarFilter,
  ) {
    this.filterChoice = initialFilter;
  }

  get filter(): CitationCenterSidebarFilter {
    return this.filterChoice;
  }

  /**
   * The user chose a filter. The switch is never blocked: a selected paper
   * the list cannot hold (not monitored) gets a brief notice under the full
   * list (user decision 2026-09-23).
   */
  chooseFilter(filter: CitationCenterSidebarFilter): void {
    if (this.disposed || this.host.closed) return;
    this.clearDeparture();
    this.filterChoice = filter;
    this.retainedUnreadKey = "";
    this.reveal = filter === "recent" ? "nearest" : "start";
    this.render();
    const selected = this.host
      .papers()
      .find((paper) => paper.key === this.host.selectedKey());
    this.host.announce(
      "not-monitored",
      filter !== "recent" && selected?.monitored === false
        ? { text: getString("citation-center-not-monitored"), role: "status" }
        : null,
    );
  }

  /** A request opened the window on a filter of its own. */
  useFilter(filter: CitationCenterSidebarFilter): void {
    if (this.disposed || this.host.closed) return;
    this.clearDeparture();
    this.filterChoice = filter;
  }

  /** The next render brings the selected row to the top of the list. */
  revealSelectedAtTop(): void {
    if (this.disposed || this.host.closed) return;
    this.reveal = "start";
  }

  /** Another paper was selected: let the read row close after the new
   * selection is visible, then remove it from Unread. */
  releaseRetained(): void {
    if (this.disposed || this.host.closed) return;
    const key = this.retainedUnreadKey;
    this.retainedUnreadKey = "";
    if (
      this.filterChoice !== "unread" ||
      !key ||
      this.host.papers().find((paper) => paper.key === key)?.unreadCount
    )
      return;
    this.clearDeparture();
    this.departingUnreadKey = key;
  }

  /**
   * The References views and the Map of both relations have no monitoring of
   * their own, so the pane shows the viewing history alone while one of them
   * is open.
   */
  applyView(next: CenterViewChoice): void {
    if (this.disposed || this.host.closed) return;
    const references =
      next === "references" || next === "references-map" || next === "both-map";
    for (const id of [
      "citation-center-filter-all",
      "citation-center-filter-unread",
      "citation-center-refresh-all",
    ]) {
      const element = this.host.document.getElementById(
        id,
      ) as HTMLElement | null;
      if (element) element.hidden = references;
    }
    if (references && this.filterChoice !== "recent") {
      this.clearDeparture();
      this.filterChoice = "recent";
      this.render();
    }
  }

  /** The selection marks and the read-state de-emphasis, without a redraw. */
  updateSelection(): void {
    if (this.disposed || this.host.closed) return;
    const list = this.host.document.getElementById(
      "citation-center-paper-list",
    );
    if (!list) return;
    this.endObsoleteDeparture();
    const selectedKey = this.host.selectedKey();
    for (const row of list.querySelectorAll<HTMLElement>(
      "[data-citation-center-paper-key]",
    )) {
      const selected =
        row.getAttribute("data-citation-center-paper-key") === selectedKey;
      const unread =
        row.getAttribute("data-citation-center-read-state") === "unread";
      row.setAttribute("aria-current", selected ? "true" : "false");
      row.setAttribute(
        "data-citation-center-selected",
        selected ? "true" : "false",
      );
      // Selection colors are a stylesheet contract on aria-current; the
      // read-state de-emphasis stays controller-owned.
      row.style.opacity = selected || unread ? "1" : ".68";
    }
  }

  /**
   * Under the tracker store switch: a write made the summaries behind. The
   * rows keep their values, so only the list's marker changes; a batched
   * paint that began before the write stops at its next batch (design R2,
   * G-1).
   */
  paintAvailability(): void {
    if (this.disposed || this.host.closed) return;
    const list = this.host.document.getElementById(
      "citation-center-paper-list",
    );
    const unreadButton = this.host.document.getElementById(
      "citation-center-filter-unread",
    ) as HTMLButtonElement | null;
    if (list && unreadButton) this.paintUnreadAvailability(list, unreadButton);
  }

  /**
   * What holds the rows: the list itself, or with an unread marker to show a
   * scroller of their own inside it, so that the marker beside it neither
   * moves a row nor scrolls away.
   */
  private rowContainer(list: Element): Element {
    if (!trackerStoreEnabled()) return list;
    let rows = list.querySelector(":scope > .cc-paper-rows");
    if (!rows) {
      rows = this.host.document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "div",
      ) as Element;
      rows.classList.add("cc-paper-rows");
      list.append(rows);
    }
    return rows;
  }

  render(): void {
    if (this.disposed || this.host.closed) return;
    const { document } = this.host;
    const list = document.getElementById("citation-center-paper-list");
    // Without a known unread state the shown rows are not repainted, under
    // the list's marker. While it is updating they are painted from the
    // values kept, so that a filter chosen meanwhile acts at once (design R1).
    const availability = this.host.unreadAvailability?.();
    const keepsRows =
      availability === "unavailable" &&
      Boolean(list?.querySelector("[data-citation-center-paper-key]"));
    if (!keepsRows) this.endObsoleteDeparture();
    const selectedKey = this.host.selectedKey();
    const recentKeys = this.host.recentKeys();
    const papers = this.host.papers();
    // The notice of `chooseFilter` ends with the knowledge it rests on.
    if (
      papers.find((paper) => paper.key === selectedKey)?.monitored === "unknown"
    )
      this.host.announce("not-monitored", null);
    if (
      this.departingUnreadKey &&
      !papers.some(
        (paper) =>
          paper.key === this.departingUnreadKey &&
          paper.monitored === true &&
          paper.unreadCount === 0,
      )
    )
      this.clearDeparture();
    const identity = (paper: P) => paper.key;
    const visiblePapers = filterCitationCenterCandidates(
      papers,
      this.filterChoice,
      { keys: recentKeys, keyOf: identity },
      (paper) =>
        (paper.key === selectedKey && paper.key === this.retainedUnreadKey) ||
        paper.key === this.departingUnreadKey,
    );
    // A selected paper the Unread list holds stays held once its unread
    // count drops to zero, until the user navigates.
    if (
      this.filterChoice === "unread" &&
      visiblePapers.some(
        (paper) => paper.key === selectedKey && paper.unreadCount > 0,
      )
    )
      this.retainedUnreadKey = selectedKey;
    const recentButton = document.getElementById(
      "citation-center-filter-recent",
    ) as HTMLButtonElement | null;
    const allButton = document.getElementById(
      "citation-center-filter-all",
    ) as HTMLButtonElement | null;
    const unreadButton = document.getElementById(
      "citation-center-filter-unread",
    ) as HTMLButtonElement | null;
    if (!list || !recentButton || !allButton || !unreadButton) return;
    const rows = this.rowContainer(list);
    recentButton.textContent = getString("result-filter-count", {
      args: {
        label: getString("result-filter-recent"),
        count: papers.filter((paper) => recentKeys.includes(identity(paper)))
          .length,
      },
    });
    const monitoredCount = this.host.monitoredCount();
    allButton.textContent =
      monitoredCount === undefined
        ? getString("center-filter-monitored")
        : getString("result-filter-count", {
            args: {
              label: getString("center-filter-monitored"),
              count: monitoredCount,
            },
          });
    unreadButton.textContent = getString("result-filter-count", {
      args: {
        label: getString("result-filter-new"),
        count: papers.filter(
          (paper) => paper.monitored === true && paper.unreadCount > 0,
        ).length,
      },
    });
    for (const [button, active] of [
      [recentButton, this.filterChoice === "recent"],
      [allButton, this.filterChoice === "monitored"],
      [unreadButton, this.filterChoice === "unread"],
    ] as const) {
      // The pressed appearance is a stylesheet contract on aria-pressed.
      button.setAttribute("aria-pressed", String(active));
    }
    this.host.refreshActionsChanged();
    this.renderToken++;
    if (keepsRows) {
      this.paintUnreadAvailability(list, unreadButton);
      return;
    }
    if (!visiblePapers.length) {
      this.reveal = undefined;
      rows.replaceChildren();
      // While the monitored set is not known only the history can be said to
      // be empty; the list's marker says why it shows no paper.
      if (monitoredCount === undefined && this.filterChoice !== "recent") {
        this.paintUnreadAvailability(list, unreadButton);
        this.host.ensureFits();
        return;
      }
      ztoolkit.UI.appendElement(
        {
          tag: "p",
          namespace: "html",
          classList: ["cc-dim"],
          properties: {
            textContent: getString(
              !papers.length && monitoredCount !== undefined
                ? "citation-center-empty"
                : this.filterChoice === "recent"
                  ? "citation-center-no-recent-papers"
                  : this.filterChoice === "unread"
                    ? "citation-center-no-unread-papers"
                    : "citation-center-empty",
            ),
          },
        },
        rows,
      );
      this.paintUnreadAvailability(list, unreadButton);
      this.host.ensureFits();
      return;
    }
    const previous = new Map(
      [
        ...list.querySelectorAll<HTMLElement>(
          "[data-citation-center-paper-key]",
        ),
      ].map((row) => [
        row.getAttribute("data-citation-center-paper-key")!,
        row,
      ]),
    );
    const retained = new Set<Element>();
    // The rows of papers no longer listed; they go when the list is complete.
    const listedKeys = new Set(visiblePapers.map((paper) => paper.key));
    const outgoing = new Set<Element>();
    for (const [key, row] of previous)
      if (!listedKeys.has(key)) outgoing.add(row);
    let cursor = rows.firstElementChild;
    const place = (row: Element) => {
      const placed =
        row === this.departingRow ? (this.departingWrapper ?? row) : row;
      // A row already in its place stays there: every moved row is laid out
      // again, and an outgoing row in front of the others would otherwise move
      // all rows after it.
      while (cursor && cursor !== placed && outgoing.has(cursor))
        cursor = cursor.nextElementSibling;
      if (placed !== cursor) rows.insertBefore(placed, cursor);
      cursor = placed.nextElementSibling;
      retained.add(placed);
    };
    const paint = (paper: P) => {
      const selected = paper.key === selectedKey;
      // A remote work has no library location; its row says so and the
      // tooltip carries its identity.
      const libraryLocation = paper.item
        ? zoteroItemLibraryLocationDetails(paper.item)
        : undefined;
      const locationText =
        libraryLocation?.displayText ??
        getString("citation-center-remote-paper");
      const representativeLocation = libraryLocation?.representative;
      const otherLocations = (libraryLocation?.collections ?? []).filter(
        (collection) =>
          collection.collectionID !== representativeLocation?.collectionID,
      );
      const libraryLocationTooltip =
        libraryLocation && representativeLocation
          ? [
              libraryLocation.libraryName,
              getString("citation-center-location-displayed", {
                args: { path: representativeLocation.path },
              }),
              ...otherLocations.map((collection) =>
                getString("citation-center-location-other", {
                  args: { path: collection.path },
                }),
              ),
            ].join("\n")
          : (libraryLocation?.libraryName ??
            paper.remote?.doi ??
            paper.remote?.id ??
            "");
      const signature = JSON.stringify([
        paper.title,
        locationText,
        libraryLocationTooltip,
      ]);
      const old = previous.get(paper.key);
      const state = old && this.rows.get(old);
      if (
        old &&
        (old === this.departingRow || state?.signature === signature)
      ) {
        this.paintPaper(old, state, paper);
        place(old);
        return;
      }
      // The new row replaces this one now, not when the list is complete: a
      // superseded repaint would leave both, with every later row moved past
      // the extra one.
      if (old) {
        if (cursor === old) cursor = old.nextElementSibling;
        old.remove();
      }
      const current: SidebarRow<P> = { signature };
      const row = ztoolkit.UI.appendElement(
        {
          tag: "button",
          namespace: "html",
          attributes: {
            type: "button",
            "aria-current": selected ? "true" : "false",
            "data-citation-center-selected": selected ? "true" : "false",
            "data-citation-center-paper-key": paper.key,
          },
          classList: ["cc-paper-row"],
          children: [
            {
              tag: "span",
              namespace: "html",
              classList: ["cc-paper-content"],
              children: [
                {
                  tag: "span",
                  namespace: "html",
                  classList: ["cc-paper-title"],
                  attributes: { "data-citation-center-paper-title": "true" },
                },
                {
                  tag: "span",
                  namespace: "html",
                  classList: ["cc-paper-loc"],
                  properties: {
                    textContent: locationText,
                    title: libraryLocationTooltip,
                  },
                },
              ],
            },
          ],
          // Selection colors are a stylesheet contract on aria-current; the
          // read-state de-emphasis stays controller-owned.
          styles: {
            opacity: citationCenterSidebarPaperOpacity(
              paper.unreadCount,
              selected,
            ),
          },
          listeners: [
            {
              type: "click",
              listener: () => {
                if (current.paper && !this.disposed && !this.host.closed)
                  this.host.select(current.paper);
              },
            },
            {
              type: "contextmenu",
              listener: (event: Event) => {
                if (current.paper)
                  this.openContextMenu(event as MouseEvent, current.paper);
              },
            },
          ],
        },
        rows,
      ) as Element;
      this.rows.set(row, current);
      this.paintPaper(row, current, paper);
      place(row);
    };
    const finish = () => {
      for (const row of [...rows.children])
        if (!retained.has(row)) row.remove();
      this.updateSelection();
      // Full-title tooltips are assigned with each row, independent of
      // clipping or pane width. Reused rows need no per-title geometry reads
      // here. Only explicit navigation may reveal selection. Background data
      // updates must not pull a manually scrolled list back to the selected
      // paper.
      if (this.reveal)
        list
          .querySelector('[data-citation-center-selected="true"]')
          ?.scrollIntoView({ block: this.reveal });
      this.reveal = undefined;
      this.startDeparture(list);
      this.paintUnreadAvailability(list, unreadButton);
      this.host.ensureFits();
    };
    // Under the tracker store switch a long list is painted in batches that
    // yield; each batch stops once the summaries it shows are behind
    // (design G-1). The rows not yet repainted carry the list's marker. What
    // is painted from kept values is behind already: it is painted to its end,
    // unless they are withdrawn or a later render begins.
    if (availability === "updating")
      this.paintUnreadAvailability(list, unreadButton);
    if (
      !trackerStoreEnabled() ||
      visiblePapers.length <= SIDEBAR_PUBLICATION_BATCH
    ) {
      for (const paper of visiblePapers) paint(paper);
      finish();
      return;
    }
    const ticket = publicationTicket(
      () => this.renderToken,
      availability === "updating"
        ? () => this.host.unreadAvailability?.() === "unavailable"
        : trackerStoreRevision,
      () => this.disposed || this.host.closed,
    );
    const work = (async () => {
      for (let start = 0; ; start += SIDEBAR_PUBLICATION_BATCH) {
        const next = start + SIDEBAR_PUBLICATION_BATCH;
        const remaining = visiblePapers.length - next;
        const painted = publishIf(ticket, () => {
          for (const paper of visiblePapers.slice(start, next)) paint(paper);
          // Lays out this batch's rows now; the window would otherwise lay
          // out all batches in one step, which is what the batches avoid.
          void rows.scrollHeight;
          if (remaining <= 0) finish();
        });
        if (!painted || remaining <= 0) return;
        await unreadPublicationBatch(
          { view: "center-sidebar", remaining },
          ticket,
        );
      }
    })();
    trackUnreadViewWork(
      document.defaultView ?? undefined,
      "center-sidebar",
      work,
    );
  }

  /** Shows the paper on its row, with what rests on whether it is monitored
   * and on its unread count: the title with its tooltip, the label and the
   * attributes. The row stays the same one: a new one would first be laid out
   * with a guessed height, which moves the rows below it. */
  private paintPaper(row: Element, shown: SidebarRow<P>, paper: P): void {
    const before = shown.paper;
    shown.paper = paper;
    if (
      before?.monitored === paper.monitored &&
      before.unreadCount === paper.unreadCount
    )
      return;
    const title =
      paper.monitored === false
        ? `${paper.title} — ${getString("citation-center-retained-paper")}`
        : paper.title;
    const heading = row.querySelector<HTMLElement>(
      "[data-citation-center-paper-title]",
    )!;
    // A title that stays the same is not rendered again: a long list becomes
    // unknown in one step.
    if (heading.getAttribute(RICH_TITLE_ATTRIBUTE) !== title) {
      heading.setAttribute(RICH_TITLE_ATTRIBUTE, title);
      heading.title = titleText(title);
      renderTitlesIn(row);
    }
    const label = [
      heading.title,
      row.querySelector(".cc-paper-loc")?.textContent ?? "",
    ];
    if (paper.unreadCount)
      label.push(
        getString("result-unread", { args: { count: paper.unreadCount } }),
      );
    row.setAttribute("aria-label", label.join(", "));
    row.setAttribute(
      "data-citation-center-read-state",
      paper.unreadCount ? "unread" : "read",
    );
    // Without the attribute it is not known whether it is monitored.
    if (paper.monitored === "unknown")
      row.removeAttribute("data-citation-center-monitored");
    else
      row.setAttribute(
        "data-citation-center-monitored",
        String(paper.monitored),
      );
  }

  /** The rows that stay while it is not known which papers are monitored say
   * nothing of it (design S1); the next render of a known set says it again. */
  private withdrawMembership(list: Element): void {
    if (this.host.monitoredCount() !== undefined) return;
    for (const row of list.querySelectorAll(
      "[data-citation-center-paper-key]",
    )) {
      const shown = this.rows.get(row);
      // A remote work is in no library: that it is not monitored is known.
      if (shown?.paper?.item)
        this.paintPaper(row, shown, {
          ...shown.paper,
          monitored: "unknown",
        });
    }
  }

  /**
   * Under the tracker store switch (design R1): without a current read of
   * the summaries the rows lose their read-state emphasis, and the Unread
   * filter its count and is off; while the summaries are updating the rows and
   * the filter keep their values and work. Either way one marker, in its own
   * place above the rows, says so.
   */
  private paintUnreadAvailability(
    list: Element,
    unreadButton: HTMLButtonElement,
  ): void {
    this.withdrawMembership(list);
    const availability = this.host.unreadAvailability?.();
    if (!availability) return;
    markUnreadAvailability(
      list,
      availability,
      list.querySelector<HTMLElement>(":scope > [data-unread-marker]"),
      () => {
        const marker = htmlElement(this.host.document, "p");
        marker.classList.add("cc-dim");
        list.prepend(marker);
        return marker;
      },
    );
    unreadButton.querySelector("[data-unread-marker]")?.remove();
    unreadButton.removeAttribute("data-unread-marker");
    unreadButton.disabled = availability === "unavailable";
    if (availability === "unavailable") {
      unreadButton.setAttribute("data-unread-marker", "");
      unreadButton.textContent = getString("map-unread-unavailable", {
        args: { label: getString("result-filter-new") },
      }).trim();
      for (const row of list.querySelectorAll<HTMLElement>(
        "[data-citation-center-paper-key]",
      ))
        if (row.getAttribute("data-citation-center-selected") !== "true")
          row.style.opacity = "";
    }
  }

  private startDeparture(list: Element): void {
    if (!this.departingUnreadKey || this.departingRow) return;
    const row = [...list.querySelectorAll<HTMLElement>(".cc-paper-row")].find(
      (candidate) =>
        candidate.getAttribute("data-citation-center-paper-key") ===
        this.departingUnreadKey,
    );
    if (!row) {
      this.clearDeparture();
      return;
    }
    this.departingRow = row;
    list.setAttribute("data-citation-center-collapsing", "true");
    const window = this.host.document.defaultView;
    if (!window) {
      this.clearDeparture();
      row.remove();
      return;
    }
    // Zotero has no native animation primitive for this custom HTML list.
    // Clip a fixed-size card inside one shrinking wrapper: its text does not
    // relayout on each frame, while normal flow moves only the rows below it.
    const wrapper = this.host.document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "div",
    ) as HTMLElement;
    wrapper.className = "cc-paper-departure";
    const margin =
      Number.parseFloat(window.getComputedStyle(row)?.marginBottom || "0") || 0;
    wrapper.style.height = `${row.getBoundingClientRect().height + margin}px`;
    row.before(wrapper);
    wrapper.append(row);
    this.departingWrapper = wrapper;
    row.setAttribute("aria-hidden", "true");
    row.tabIndex = -1;
    row.setAttribute("data-citation-center-leaving", "true");
    // The initial box must be committed before the height transition begins.
    void wrapper.offsetHeight;
    wrapper.style.height = "0px";
    if (window.matchMedia("(prefers-reduced-motion: reduce)")?.matches) {
      this.clearDeparture();
      row.remove();
      return;
    }
    // Under the store switch another selection, a write or a stop of the store
    // ends what the row was leaving for: the render that follows it takes the
    // row away.
    this.departingTicket = publicationTicket(
      trackerStoreRevision,
      trackerRuntimeEpoch,
      () => (trackerStoreEnabled() ? this.host.selectedKey() : undefined),
    );
    const ticket = this.departingTicket;
    const finish = () =>
      publishIf(ticket, () => {
        if (this.departingRow !== row) return;
        this.clearDeparture();
        row.remove();
      });
    wrapper.addEventListener("transitionend", (event) => {
      if (
        event.target === wrapper &&
        (event as TransitionEvent).propertyName === "height"
      )
        finish();
    });
    // An occluded Zotero window may suppress transitionend. The fallback
    // removes an already-closed wrapper without shortening the 300 ms fold.
    this.departingTimer = window.setTimeout(finish, 500);
  }

  private endObsoleteDeparture(): void {
    const row = this.departingRow;
    if (!row || !this.departingTicket || ticketCurrent(this.departingTicket))
      return;
    this.clearDeparture();
    row.remove();
  }

  private clearDeparture(): void {
    if (this.departingTimer !== undefined)
      this.host.document.defaultView?.clearTimeout(this.departingTimer);
    this.departingTimer = undefined;
    const row = this.departingRow;
    if (row) {
      row.removeAttribute("data-citation-center-leaving");
      row.removeAttribute("aria-hidden");
      row.removeAttribute("tabindex");
      const wrapper = this.departingWrapper;
      if (wrapper?.parentElement) {
        wrapper.parentElement.insertBefore(row, wrapper);
        wrapper.remove();
      }
    }
    this.departingRow = undefined;
    this.departingWrapper = undefined;
    this.departingTicket = undefined;
    this.departingUnreadKey = "";
    this.host.document
      .getElementById("citation-center-paper-list")
      ?.removeAttribute("data-citation-center-collapsing");
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearDeparture();
    removeNativePopupMenu(this.host.document);
  }

  private openContextMenu(event: MouseEvent, paper: P): void {
    if (this.disposed || this.host.closed) return;
    event.preventDefault();
    event.stopPropagation();
    const { document } = this.host;
    // A remote work has no local location; a new window is its only context
    // action.
    const item = paper.item;
    if (!item) {
      openNativePopupMenuAtScreen(document, event, [
        {
          label: getString("citation-action-open-new-window"),
          command: this.command(() =>
            this.host.openInNewWindow(paper, this.filterChoice),
          ),
        },
      ]);
      return;
    }
    const destinations = zoteroNavigationDestinationsForItems(
      [item],
      item.libraryID,
    );
    const kind = zoteroNavigationMenuKind(destinations);
    const entries: NativePopupMenuEntry[] =
      kind === "direct-library"
        ? [
            {
              label: getString("citation-action-show-in-library"),
              command: this.command(() =>
                this.host.openDestination(destinations[0]),
              ),
            },
          ]
        : [
            {
              label: getString(
                kind === "collections" || kind === "direct-collection"
                  ? "citation-action-show-in-collections-heading"
                  : "citation-action-show-in-locations-heading",
              ),
            },
            ...destinations.map((destination) => ({
              label: destination.label,
              command: this.command(() =>
                this.host.openDestination(destination),
              ),
            })),
          ];
    entries.unshift({
      label: getString("citation-action-open-new-window"),
      command: this.command(() =>
        this.host.openInNewWindow(paper, this.filterChoice),
      ),
    });
    openNativePopupMenuAtScreen(document, event, entries);
  }

  private command(action: () => void): () => void {
    return () => {
      if (!this.disposed && !this.host.closed) action();
    };
  }
}

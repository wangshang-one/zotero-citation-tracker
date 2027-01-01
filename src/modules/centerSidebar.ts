import { getString } from "../utils/locale";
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
import { stateElement } from "./resultRow";
import { RICH_TITLE_ATTRIBUTE, renderTitlesIn, titleText } from "./richTitle";
import {
  trackerRuntimeEpoch,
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
import { citationOtherWorkShortMessage } from "./citationCoverageState";

/** Rows painted between two yields of a batched publication. */
const SIDEBAR_PUBLICATION_BATCH = 50;
/** The least height of a row (citationCenter.css). */
const ROW_LEAST = 64;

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
  /** Whether the unread state was known when the row was painted. */
  known?: boolean;
  /** The length of the longest number it has shown. */
  digits?: number;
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
  /** The open work, also when no part of the list can hold it: a monitored one
   * is then without confirmed citations, for this reason. */
  openWork():
    | { paper: P; unconfirmed?: "doi-changed" | "other-work" | "other" }
    | undefined;
  /** How many papers are monitored, those without confirmed citations
   * included; undefined while that is not known. */
  monitoredCount(): number | undefined;
  /** A row was chosen. */
  select(paper: P): void;
  /** A row's More… asked for its own window. */
  openInNewWindow(paper: P, filter: CitationCenterSidebarFilter): void;
  /** Show an item where Zotero keeps it. */
  openDestination(destination: ZoteroNavigationDestination): void;
  /** What the footer of the list says of an open work without a row. */
  nameOpenWork(content: readonly Node[] | null): void;
  /** Check All follows what the list holds. */
  refreshActionsChanged(): void;
  /** A longer header row may need a wider pane. */
  ensureFits(): void;
  /** Whether the papers' unread counts come
   * from a current read of the summaries (design R1). */
  unreadAvailability?(): "current" | "updating" | "unavailable";
}

/**
 * The Zotero Craft window's left pane: its two parts, the papers with their
 * number of unread citations, the menu a row opens, and the footer that names
 * an open work without a row.
 *
 * Extracted from `openCitationCenterDialog` as step 4 of
 * doc/plans/CENTER_DECOMPOSITION_PLAN.md. The filter, the row a scroll should
 * reveal and the paper Unread keeps after its count reaches zero are this
 * pane's own state; the papers themselves and the selection stay the window's,
 * which is why they arrive through the host.
 */
export class CenterSidebar<P extends SidebarPaper> {
  private filterChoice: CitationCenterSidebarFilter | undefined;
  /** An unread command needs only monitoring. Other openings also need the count. */
  private opening?: { key: string; unread: boolean };
  /**
   * Where the next render scrolls the selected row: "start" after a switch
   * to another part (the row comes to the top of the list by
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
  /** What the footer says of the open work, so that it is said once. */
  private namedWork = "";
  /** Reused rows dispatch with the current paper, never an earlier snapshot. */
  private readonly rows = new WeakMap<Element, SidebarRow<P>>();
  /** The box that scrolls the rows, and those of its rows that are laid out
   * without waiting for the style sheet's content-visibility. */
  private scroller?: Element;
  private laidOut = new Set<HTMLElement>();
  /** The most figures that the number of each part has had. */
  private readonly countRoom = new WeakMap<Element, number>();

  constructor(
    private readonly host: CenterSidebarHost<P>,
    initialFilter: CitationCenterSidebarFilter,
  ) {
    this.filterChoice = initialFilter;
  }

  get filter(): CitationCenterSidebarFilter | undefined {
    return this.filterChoice;
  }

  /** The user chose a part: other rows, the same open work. */
  chooseFilter(filter: CitationCenterSidebarFilter): void {
    if (this.disposed || this.host.closed) return;
    this.useFilter(filter);
    this.retainedUnreadKey = "";
    this.reveal = "start";
    this.render();
  }

  /** An explicit choice takes precedence over counts still to come. */
  useFilter(filter: CitationCenterSidebarFilter): void {
    if (this.disposed || this.host.closed) return;
    this.cancelOpening();
    this.clearDeparture();
    this.filterChoice = filter;
  }

  cancelOpening(): void {
    this.opening = undefined;
  }

  /** A Zotero entry follows its paper. Inside the window only a list
   * without a chosen part needs to find one for a monitored work. */
  openPaper(paper: P, fromZotero: boolean, unread = false): void {
    this.cancelOpening();
    if (fromZotero || !this.filterChoice) this.follow(paper, unread);
  }

  private follow(paper: P, unread = false): void {
    const waiting =
      paper.monitored === "unknown" ||
      (paper.monitored === true &&
        !unread &&
        (this.host.unreadAvailability?.() ?? "current") !== "current");
    this.opening = waiting ? { key: paper.key, unread } : undefined;
    const part =
      paper.monitored === false
        ? undefined
        : unread || (!waiting && paper.unreadCount > 0)
          ? "unread"
          : "monitored";
    if (part === this.filterChoice) return;
    this.clearDeparture();
    this.retainedUnreadKey = "";
    this.filterChoice = part;
    this.reveal = "start";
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

  /** The selection marks and the name of an open work without a row, without
   * a redraw. */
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
      // Its look is a stylesheet contract on aria-current.
      const selected = String(
        row.getAttribute("data-citation-center-paper-key") === selectedKey,
      );
      row.setAttribute("aria-current", selected);
      row.setAttribute("data-citation-center-selected", selected);
    }
    this.nameOpenWork(list);
  }

  /** When the open work has no row, the list shows its title
   * and why. It is written only when it says something else, because a screen
   * reader hears each writing. */
  private nameOpenWork(list: Element): void {
    const open = this.host.openWork();
    const work = open?.paper;
    const listed =
      !work ||
      [...list.querySelectorAll("[data-citation-center-paper-key]")].some(
        (row) =>
          row.getAttribute("data-citation-center-paper-key") === work.key,
      );
    // A reason that is not known is not said.
    const reason = listed
      ? ""
      : work.monitored === false
        ? getString("citation-center-open-not-monitored")
        : work.monitored !== true || !this.unreadKnown()
          ? ""
          : open?.unconfirmed === "other-work"
            ? citationOtherWorkShortMessage()
            : open?.unconfirmed
              ? getString(
                  open.unconfirmed === "doi-changed"
                    ? "citation-center-open-doi-changed"
                    : "citation-center-open-not-confirmed",
                )
              : this.filterChoice === "unread" && !work.unreadCount
                ? getString("citation-center-open-not-unread")
                : "";
    const atHead = !this.filterChoice && !listed;
    const named = listed ? "" : JSON.stringify([atHead, work.title, reason]);
    if (named === this.namedWork) return;
    this.namedWork = named;
    list.querySelector(".cc-open-work")?.remove();
    if (listed || atHead) this.host.nameOpenWork(null);
    if (listed) return;
    const { document } = this.host;
    const content = htmlElement(document, "span");
    content.className = "cc-open-work";
    const title = htmlElement(document, "span");
    title.className = "cc-open-work-title";
    title.setAttribute(RICH_TITLE_ATTRIBUTE, work.title);
    title.title = titleText(work.title);
    content.append(title);
    renderTitlesIn(content);
    if (reason) content.append(htmlElement(document, "span", reason));
    if (atHead) {
      content.setAttribute("role", "status");
      this.rowContainer(list).prepend(content);
    } else this.host.nameOpenWork([content]);
  }

  private unreadKnown(): boolean {
    return this.host.unreadAvailability?.() !== "unavailable";
  }

  /**
   * A write made the summaries behind. The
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

  /**
   * A row out of view counts as high as the style sheet guesses, and
   * content-visibility gives it its real height only some frames after it came
   * into view: what the reader has jumped to would slide meanwhile. The scroll
   * event comes before the frame is painted, so the rows in view, and as many
   * again below them, are laid out here. The first row in view stays where it is:
   * what the row above it grows or shrinks by is scrolled away.
   */
  private readonly layOutInView = () => {
    const { scroller } = this;
    if (this.disposed || this.host.closed || !scroller) return;
    const rows = scroller.children;
    const { top } = scroller.getBoundingClientRect();
    let first = 0;
    for (let end = rows.length; first < end;) {
      const middle = (first + end) >> 1;
      // Of the row before the edge a fraction of a pixel may be in view.
      if (rows[middle].getBoundingClientRect().bottom > top + 1) end = middle;
      else first = middle + 1;
    }
    const stays = rows[first];
    const place = stays?.getBoundingClientRect().top;
    const last = Math.min(
      rows.length,
      first + Math.ceil((2 * scroller.clientHeight) / ROW_LEAST) + 1,
    );
    const near = new Set<HTMLElement>();
    // The row that only touches the edge counts as in view for the browser.
    for (let index = Math.max(0, first - 1); index < last; index++)
      if (rows[index].matches(".cc-paper-row"))
        near.add(rows[index] as HTMLElement);
    for (const row of this.laidOut)
      if (!near.has(row)) row.style.removeProperty("content-visibility");
    for (const row of near)
      if (!this.laidOut.has(row))
        row.style.setProperty("content-visibility", "visible");
    this.laidOut = near;
    const moved = stays ? stays.getBoundingClientRect().top - place : 0;
    if (moved) scroller.scrollBy(0, moved);
  };

  render(): void {
    if (this.disposed || this.host.closed) return;
    const { document } = this.host;
    const list = document.getElementById("citation-center-paper-list");
    const availability = this.host.unreadAvailability?.();
    const selectedKey = this.host.selectedKey();
    const opening = this.opening;
    if (!this.filterChoice || opening?.key === selectedKey) {
      const open = this.host.openWork();
      if (open) this.follow(open.paper, opening?.unread);
      else this.useFilter("monitored");
    }
    // While unavailable keep the old rows under the marker, except when
    // the opening itself asks for an empty list (design R1).
    const keepsRows =
      this.filterChoice !== undefined &&
      availability === "unavailable" &&
      Boolean(list?.querySelector("[data-citation-center-paper-key]"));
    if (!keepsRows) this.endObsoleteDeparture();
    const papers = this.host.papers();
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
    const visiblePapers = !this.filterChoice
      ? []
      : filterCitationCenterCandidates(
          papers,
          this.filterChoice,
          (paper) =>
            (paper.key === selectedKey &&
              paper.key === this.retainedUnreadKey) ||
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
    const allButton = document.getElementById(
      "citation-center-filter-all",
    ) as HTMLButtonElement | null;
    const unreadButton = document.getElementById(
      "citation-center-filter-unread",
    ) as HTMLButtonElement | null;
    if (!list || !allButton || !unreadButton) return;
    const rows = this.rowContainer(list);
    if (rows !== this.scroller) {
      this.scroller = rows;
      rows.addEventListener("scroll", this.layOutInView);
    }
    const monitoredCount = this.host.monitoredCount();
    // Each part counts the papers that it lists, by the same filter.
    const all = filterCitationCenterCandidates(papers, "monitored").length;
    this.paintPart(
      allButton,
      getString("center-filter-all"),
      monitoredCount === undefined ? undefined : all,
    );
    this.paintPart(
      unreadButton,
      getString("result-filter-new"),
      filterCitationCenterCandidates(papers, "unread").length,
    );
    // The look of the chosen part is a stylesheet contract on aria-pressed.
    allButton.setAttribute(
      "aria-pressed",
      String(this.filterChoice === "monitored"),
    );
    unreadButton.setAttribute(
      "aria-pressed",
      String(this.filterChoice === "unread"),
    );
    this.host.refreshActionsChanged();
    // Now, not after the rows, which a long list paints in many frames.
    this.host.ensureFits();
    this.renderToken++;
    if (keepsRows) {
      this.paintUnreadAvailability(list, unreadButton);
      this.nameOpenWork(list);
      return;
    }
    if (!visiblePapers.length) {
      this.reveal = undefined;
      // Leave a name that has not changed in place for screen readers.
      const heading = !this.filterChoice && rows.querySelector(".cc-open-work");
      if (!heading) rows.replaceChildren();
      else if (rows.childElementCount > 1) {
        // An interrupted batch may have inserted rows before the heading.
        for (const child of [...rows.children])
          if (child !== heading) child.remove();
      }
      this.nameOpenWork(list);
      // While the monitored set is not known the list's marker says why it
      // shows no paper.
      if (!this.filterChoice || monitoredCount === undefined) {
        this.paintUnreadAvailability(list, unreadButton);
        return;
      }
      ztoolkit.UI.appendElement(
        {
          tag: "p",
          namespace: "html",
          classList: ["cc-dim"],
          properties: {
            textContent: getString(
              !monitoredCount
                ? "citation-center-empty"
                : !all
                  ? "citation-center-open-not-confirmed"
                  : "citation-center-no-unread-papers",
            ),
          },
        },
        rows,
      );
      this.paintUnreadAvailability(list, unreadButton);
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
    let moved = false;
    const place = (row: Element) => {
      const placed =
        row === this.departingRow ? (this.departingWrapper ?? row) : row;
      // A row already in its place stays there: every moved row is laid out
      // again, and an outgoing row in front of the others would otherwise move
      // all rows after it.
      while (cursor && cursor !== placed && outgoing.has(cursor))
        cursor = cursor.nextElementSibling;
      if (placed !== cursor) {
        rows.insertBefore(placed, cursor);
        moved = true;
      }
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
              classList: ["cc-paper-title"],
              attributes: { "data-citation-center-paper-title": "true" },
            },
            // Room for the heavier title, so that a mark moves no row.
            {
              tag: "span",
              namespace: "html",
              classList: ["cc-title-room"],
              attributes: { "aria-hidden": "true" },
            },
            // The name of the row says it to a screen reader.
            {
              tag: "span",
              namespace: "html",
              classList: ["cc-paper-unread"],
              attributes: { "aria-hidden": "true" },
            },
            {
              ...stateElement(paper.item ? "local" : "absent", locationText),
              classList: ["cc-paper-loc"],
              properties: { title: libraryLocationTooltip },
            },
          ],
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
        if (!retained.has(row)) {
          row.remove();
          moved = true;
        }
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
      // A redraw that moves no row leaves the scroll position alone.
      if (this.reveal || moved) this.layOutInView();
      this.reveal = undefined;
      this.startDeparture(list);
      this.paintUnreadAvailability(list, unreadButton);
    };
    // A long list is painted in batches that
    // yield; each batch stops once the summaries it shows are behind
    // (design G-1). The rows not yet repainted carry the list's marker. What
    // is painted from kept values is behind already: it is painted to its end,
    // unless they are withdrawn or a later render begins.
    if (availability === "updating")
      this.paintUnreadAvailability(list, unreadButton);
    if (visiblePapers.length <= SIDEBAR_PUBLICATION_BATCH) {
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
          if (!start && moved) this.layOutInView();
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

  /** The name of a part and its number, which alone changes. */
  private paintPart(
    button: HTMLButtonElement,
    label: string,
    count: number | undefined,
  ): void {
    const text = count === undefined ? label : `${label} ${count}`;
    if (button.textContent === text) return;
    const { document } = this.host;
    const name = htmlElement(document, "span", label);
    name.className = "cc-part";
    // Room for the wider weight, so that a choice moves nothing beside it.
    name.setAttribute("data-label", label);
    button.replaceChildren(name);
    if (count === undefined) return;
    const number = htmlElement(document, "span", String(count));
    number.className = "cc-part-count";
    // It keeps the room of the longest number shown here: a mark that makes it
    // shorter would else take a line from a full head and move every row.
    const room = Math.max(
      number.textContent!.length,
      this.countRoom.get(button) ?? 0,
    );
    this.countRoom.set(button, room);
    number.style.minWidth = `${room}ch`;
    button.append(" ", number);
  }

  /** Shows the paper on its row, with what rests on whether it is monitored
   * and on its unread count: the title with its tooltip, the number, the label
   * and the attributes. The row stays the same one: a new one would first be
   * laid out with a guessed height, which moves the rows below it. */
  private paintPaper(row: Element, shown: SidebarRow<P>, paper: P): void {
    const before = shown.paper;
    const known = this.unreadKnown();
    if (
      before?.monitored === paper.monitored &&
      before.unreadCount === paper.unreadCount &&
      shown.known === known
    ) {
      shown.paper = paper;
      return;
    }
    shown.paper = paper;
    shown.known = known;
    const heading = row.querySelector<HTMLElement>(
      "[data-citation-center-paper-title]",
    )!;
    // A title that stays the same is not rendered again: a long list becomes
    // unknown in one step.
    if (heading.getAttribute(RICH_TITLE_ATTRIBUTE) !== paper.title) {
      heading.setAttribute(RICH_TITLE_ATTRIBUTE, paper.title);
      heading.title = titleText(paper.title);
      row
        .querySelector(".cc-title-room")!
        .setAttribute(RICH_TITLE_ATTRIBUTE, paper.title);
      renderTitlesIn(row);
    }
    const number = row.querySelector<HTMLElement>(".cc-paper-unread")!;
    const count = paper.unreadCount ? String(paper.unreadCount) : "";
    if (number.textContent !== count) number.textContent = count;
    // It keeps the room of the longest number shown here, also as the last one goes.
    if (count.length > (shown.digits ?? 1)) {
      shown.digits = count.length;
      number.style.minWidth = `${count.length}ch`;
    }
    const label = [
      heading.title,
      row.querySelector(".cc-paper-loc")?.textContent ?? "",
    ];
    if (count && known)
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
   * nothing of it (design S1), and without a known unread state they say no
   * number; the next render of a known state says both again. */
  private withdrawUnknown(list: Element): void {
    const unknown = this.host.monitoredCount() === undefined;
    if (!unknown && this.unreadKnown()) return;
    for (const row of list.querySelectorAll(
      "[data-citation-center-paper-key]",
    )) {
      const shown = this.rows.get(row);
      if (shown?.paper)
        this.paintPaper(row, shown, {
          ...shown.paper,
          monitored: unknown ? "unknown" : shown.paper.monitored,
        });
    }
  }

  /**
   * Under the store (design R1): without a current read of
   * the summaries the rows lose their number and weight, and the Unread part
   * its count and is off; while the summaries are updating the rows and
   * the filter keep their values and work. Either way one marker, in its own
   * place above the rows, says so.
   */
  private paintUnreadAvailability(
    list: Element,
    unreadButton: HTMLButtonElement,
  ): void {
    this.withdrawUnknown(list);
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
    wrapper.style.height = `${row.getBoundingClientRect().height}px`;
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
    // Another selection, a write or a stop of the store
    // ends what the row was leaving for: the render that follows it takes the
    // row away.
    this.departingTicket = publicationTicket(
      trackerStoreRevision,
      trackerRuntimeEpoch,
      () => this.host.selectedKey(),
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
    const { item } = paper;
    if (!item) return;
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
        this.host.openInNewWindow(paper, this.filterChoice ?? "monitored"),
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

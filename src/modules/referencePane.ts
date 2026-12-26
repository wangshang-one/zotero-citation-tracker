import { getString } from "../utils/locale";
import { htmlElement } from "./windowDom";
import { runAsyncUiAction } from "./asyncUiAction";
import type { LocalCitationLibraryIndex } from "./citationLibrary";
import {
  zoteroNavigationDestinationsForItems,
  zoteroNavigationDestinationsForMatches,
  type ZoteroNavigationDestination,
} from "./citationNavigation";
import {
  captureCitationReadingPosition,
  focusReader,
  markCardAction,
  restoreCitationReadingPosition,
  returnReader,
  takeReader,
  type CitationReadingPosition,
  type ReaderPlace,
} from "./citationReadingPosition";
import { openAlexErrorMessage } from "./openalex";
import {
  currentReferenceItem,
  referenceRows,
  referenceWorkDoi,
  remoteReferenceSource,
  referenceSourceIdentity,
  visibleReferenceRows,
  type ReferenceCenterModel,
  type ReferenceEntry,
  type ReferenceRow,
  type ReferenceSource,
} from "./referenceCenterModel";
import type {
  ReferenceReadState,
  ReferenceViewState,
} from "./referenceReadSession";
import type { RelationshipWork } from "./relationshipData";
import { RelationshipCapacityError } from "./relationshipQueue";
import { showItemInZotero } from "./zoteroItemNavigator";
import { citationImportOutcomeText } from "./citationImportPresentation";
import {
  type ReferenceImports,
  referenceImportLibraries,
} from "./referenceImports";
import type { PaneFooter } from "./paneFooter";
import { openCitationCenterReferences } from "./resultsDialog";
import { normalizePublicHttpUrl } from "./externalUrl";
import { libraryTitleFor, renderTitle, titleText } from "./richTitle";
import {
  citationCenterPaperBlock,
  centerViewMenuLabel,
  workPublishedLine,
  CENTER_VIEW_CHOICES,
  type CitationCenterPaperBlock,
} from "./citationCenterView";
import {
  openNativePopupMenuAtAnchor,
  openNativePopupMenuAtScreen,
} from "./nativePopupMenu";

/** What the pane needs from the Citations & References Center window that
 * hosts it as the References View (doc/archive/CENTER_MERGE_PLAN.md). */
export interface ReferencePaneHost {
  readonly window: Window;
  /** Names this window so a card's More… entries reuse it. */
  readonly windowKey: string;
  readonly closed: boolean;
  readonly model?: ReferenceCenterModel;
  readonly imports?: ReferenceImports;
  readonly index?: LocalCitationLibraryIndex;
  readonly indexError: boolean;
  refreshLocal(): Promise<void>;
  scheduleRender(): void;
  report(error: unknown): void;
  /** Adds a source to the host's list and selects it. */
  openSource(source: ReferenceSource): void;
  /** The read, filter and Map state for the host's fixed button row, reported
   * on every render. */
  toolbar(state: ReferenceToolbarState): void;
  /** The selected paper's block, the same the Citations View shows. */
  paperBlock(): CitationCenterPaperBlock | undefined;
}

export type ReferenceListFilter = "all" | "local" | "absent" | "unknown";

/** What the host's button row shows for the rendered entry. */
export interface ReferenceToolbarState {
  readonly filter: ReferenceViewState["filter"];
  readonly counts: Record<ReferenceListFilter, number>;
  readonly filterEnabled: boolean;
  readonly read: "refresh" | "continue" | "reload";
  readonly readEnabled: boolean;
  /** The read stopped short (paused, partial, failed) or the identity
   * changed: the read button carries the Unresolved colour as the reminder. */
  readonly attention: boolean;
  /** The source's local locations: its item's, or its matched copies'. */
  readonly locations: ZoteroNavigationDestination[];
}

export interface ReferencePopupEntry {
  label: string;
  action: () => unknown;
}

function isReading({ session }: ReferenceEntry): boolean {
  const phase = session?.state?.phase;
  return phase === "loading" || phase === "refreshing";
}

/**
 * The References View: the highlighted paper block (title, DOI and retrieval
 * time, the paper's location actions), the truncation line
 * and the reference cards. It renders one model entry and owns that entry's
 * reading position; the host owns the list, the model,
 * the imports service, the button row and the footer.
 */
export class ReferencePane {
  readonly scroller: HTMLElement;
  /** Hosts the paper block, rebuilt from the host's block on each render. */
  private readonly info: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly list: HTMLElement;
  private readonly noMatches: HTMLElement;
  private readonly showMore: HTMLButtonElement;
  private readonly cardSignatures = new WeakMap<Element, string>();
  private readonly positions = new Map<
    string,
    CitationReadingPosition & { reader?: ReaderPlace }
  >();
  private renderedKey?: string;
  /** The rendered entry's read action (Refresh / Continue / Reload). */
  private readAction?: () => unknown;

  /**
   * The pane's transient information — the read's progress with its Pause
   * control, the read status, import outcomes and messages — goes to the
   * pane footer the host mounts (doc/archive/CENTER_MERGE_PLAN.md, "Footers").
   */
  constructor(
    private readonly host: ReferencePaneHost,
    scroller: HTMLElement,
    private readonly footer: PaneFooter,
  ) {
    this.scroller = scroller;
    // The paper block leads the scrolling view, highlighted like the selected
    // sidebar row; it is the host's block, identical to the Citations View's.
    // Filters, read, location and navigation live in the host's button row.
    this.info = this.element("div");
    this.info.className = "cc-detail-block";
    this.summary = this.element("p");
    this.summary.className = "reference-muted";
    this.list = this.element("div");
    this.list.setAttribute("role", "region");
    this.list.setAttribute("aria-label", getString("reference-center-results"));
    // Stable trailer elements so an unchanged list keeps identical child
    // identity and skips the DOM rebuild entirely.
    this.noMatches = this.element(
      "p",
      getString("reference-center-no-matches"),
    );
    this.showMore = this.button(getString("reference-center-show-more"), () => {
      const entry = this.host.model?.selected;
      if (!entry) return;
      entry.limit += 100;
      this.host.scheduleRender();
    });
    scroller.append(this.info, this.summary, this.list);
  }

  private updateView(view: Partial<ReferenceViewState>): void {
    const entry = this.host.model?.selected;
    if (!entry?.session) return;
    entry.limit = 100;
    entry.session.setView(view);
    this.positions.delete(entry.source.key);
    this.scroller.scrollTop = 0;
  }

  /** The host's filter choice for the rendered entry. */
  setFilter(filter: ReferenceListFilter): void {
    this.updateView({ filter });
  }

  /** The host's read button: Refresh, Continue / Retry or Reload Source,
   * whichever the last render reported. */
  read(): unknown {
    return this.readAction?.();
  }

  forgetPosition(key: string): void {
    this.positions.delete(key);
  }

  clearPositions(): void {
    this.positions.clear();
  }

  /** Empties the view when the host has no source to show (no selection, or
   * a paper whose item vanished); the next render fills it again. */
  reset(): void {
    this.info.replaceChildren();
    this.summary.textContent = "";
    this.summary.hidden = true;
    this.list.replaceChildren();
    this.renderedKey = undefined;
    takeReader(this.scroller);
    this.readAction = undefined;
    this.footer.setProgress(null);
    this.footer.announce("read", null);
    this.footer.announce("read-error", null);
    this.footer.announce("import-outcome", null);
    this.footer.setStatus("index-error", null);
  }

  private element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    text?: string,
  ): HTMLElementTagNameMap[K] {
    return htmlElement(this.host.window.document, tag, text);
  }

  button(text: string, action: (event: Event) => unknown): HTMLButtonElement {
    const button = this.element("button", text);
    button.type = "button";
    button.addEventListener("click", (event) => {
      void runAsyncUiAction(
        async () => {
          if (!this.host.closed) await action(event);
        },
        (error) => this.host.report(error),
      );
    });
    return button;
  }

  private controls(): HTMLDivElement {
    const element = this.element("div");
    element.className = "reference-controls";
    return element;
  }

  /** A native menu from the window's popupset; each choice runs as a UI
   * action so its failure reaches the host's feedback. */
  popup(
    anchor: HTMLElement,
    entries: readonly ReferencePopupEntry[],
    event?: MouseEvent,
  ): void {
    const document = this.host.window.document;
    const native = entries.map((entry) => ({
      label: entry.label,
      command: () => {
        void runAsyncUiAction(
          async () => {
            if (!this.host.closed) await entry.action();
          },
          (error) => this.host.report(error),
        );
      },
    }));
    if (event) openNativePopupMenuAtScreen(document, event, native);
    else openNativePopupMenuAtAnchor(document, anchor, native);
  }

  render(entry: ReferenceEntry): void {
    const model = this.host.model!;
    // Messages about the previous source paper must not stay under the
    // next one's title.
    if (this.renderedKey && this.renderedKey !== entry.source.key)
      this.footer.clearMessages();
    if (this.renderedKey)
      this.positions.set(this.renderedKey, {
        ...captureCitationReadingPosition(this.scroller),
        // Only the return to another paper has a place of its own.
        reader:
          this.renderedKey === entry.source.key
            ? undefined
            : takeReader(this.scroller),
      });
    const document = this.host.window.document;
    const state = entry.session?.state,
      source = state?.source;
    // The block is the host's (the paper's title, DOI and monitoring dates,
    // the same the Citations View shows); a stale retained snapshot keeps
    // its explanation in the footer status instead of a relabelled title.
    const block: CitationCenterPaperBlock = this.host.paperBlock() ?? {
      title: entry.source.title,
      published: source ? workPublishedLine(source.value) : "",
      doi: referenceWorkDoi(source?.value) || entry.source.doi,
      meta: [],
    };
    this.info.replaceChildren();
    ztoolkit.UI.appendElement(citationCenterPaperBlock(block), this.info);
    const local = currentReferenceItem(entry.source);
    const sourceWork = source?.value;
    const phase = state?.phase;
    const busy = isReading(entry);
    const available = entry.source.kind === "remote" || Boolean(local);
    // The read state (disabled while a read runs and the footer's progress
    // row carries Pause; Continue / Retry after an interrupted, budget-limited
    // or failed read; Reload Source after an identity change; otherwise
    // Refresh References) and the source's locations go to the host's button
    // row.
    const sourceMatches = sourceWork
      ? this.host.index?.get(referenceWorkDoi(sourceWork))
      : undefined;
    const locations = local
      ? zoteroNavigationDestinationsForItems([local])
      : sourceMatches?.length
        ? zoteroNavigationDestinationsForMatches(sourceMatches)
        : [];
    const resumable =
      !entry.stale &&
      (phase === "paused" || phase === "partial" || phase === "error");
    const readState = entry.stale
      ? "reload"
      : resumable
        ? "continue"
        : "refresh";
    const readEnabled =
      !busy && Boolean(referenceSourceIdentity(entry.source)) && available;
    this.readAction = () => (resumable ? model.resume() : model.refresh());
    // A failed library check is a persistent condition with its remedy.
    this.footer.setStatus(
      "index-error",
      this.host.indexError
        ? [
            document.createTextNode(
              getString("reference-center-index-failed") + " ",
            ),
            this.button(getString("reference-center-retry-local"), () =>
              this.host.refreshLocal(),
            ),
          ]
        : null,
    );
    // Routine phases stay silent: the action buttons already say what is
    // possible. The exceptional conditions (removed source, changed
    // identity, missing DOI, a source without a reference list, a stopped
    // read) pass through the footer as a brief notice when they appear; the
    // lasting reminder is the read button's Unresolved colour and the
    // Unresolved filter choice (user decision 2026-09-23). Errors stay until
    // the condition clears.
    const error = entry.error ?? state?.error;
    const stopped =
      !error && state && !entry.stale
        ? phase === "paused"
          ? state.pendingIds.length
            ? getString("reference-center-state-paused", {
                args: { pending: state.pendingIds.length },
              })
            : getString("reference-center-state-interrupted")
          : phase === "partial"
            ? getString("reference-center-state-partial", {
                args: { missing: state.missingIds.length },
              })
            : ""
        : "";
    const condition = !available
      ? getString("reference-center-source-removed")
      : entry.stale || phase === "stale"
        ? getString("reference-center-stale")
        : !referenceSourceIdentity(entry.source)
          ? getString("reference-center-no-doi")
          : phase === "unavailable"
            ? getString("reference-center-state-unavailable")
            : stopped;
    this.footer.announce(
      "read",
      condition ? { text: condition, role: "status" } : null,
    );
    this.footer.announce(
      "read-error",
      error
        ? {
            text:
              error instanceof RelationshipCapacityError
                ? getString("reference-center-capacity")
                : openAlexErrorMessage(error),
            sticky: true,
          }
        : null,
    );
    this.renderReadProgress(state, busy, model);
    const view = state?.view;
    const rows = referenceRows(entry, this.host.index);
    const visible = view ? visibleReferenceRows(rows, view) : [];
    this.host.toolbar({
      filter: view?.filter ?? "all",
      counts: {
        all: rows.length,
        local: rows.filter((row) => row.membership === "local").length,
        absent: rows.filter((row) => row.membership === "absent").length,
        unknown: rows.filter((row) => row.membership === "unknown").length,
      },
      filterEnabled: Boolean(state),
      read: readState,
      readEnabled,
      attention: readEnabled && (resumable || entry.stale),
      locations,
    });
    this.renderList(entry, rows, visible, busy);
  }

  private renderList(
    entry: ReferenceEntry,
    rows: ReferenceRow[],
    visible: ReferenceRow[],
    busy: boolean,
  ): void {
    // While a load is running, unresolved IDs stay hidden and cards stream in
    // as their metadata resolves. ID placeholders appear only once loading
    // stops, where Continue / Retry can act on them; rendering the whole raw
    // ID list first flashed a page of identifiers on every warm open.
    const shownRows = busy ? visible.filter((row) => row.work) : visible;
    // The chip counts already summarize the list; this line appears only when
    // the render limit truncates it, like the Citation Center's status line.
    this.summary.textContent =
      shownRows.length > entry.limit
        ? getString("reference-center-counts", {
            args: {
              shown: Math.min(entry.limit, shownRows.length),
              matching: shownRows.length,
              total: rows.length,
              resolved: rows.filter((row) => row.work).length,
            },
          })
        : "";
    this.summary.hidden = !this.summary.textContent;
    // Reuse unchanged card DOM like the Citation Center result list. Opening a
    // window renders several times in quick succession (index arrival, source
    // resolution, each hydration batch); rebuilding every card each time
    // repainted the whole pane as a visible flash.
    const previousCards = new Map(
      [
        ...this.list.querySelectorAll<HTMLElement>(
          "[data-citation-result-entry-id]",
        ),
      ].map((card) => [card.dataset.citationResultEntryId!, card]),
    );
    const children: Element[] = shownRows.slice(0, entry.limit).map((row) => {
      const signature = this.cardSignature(entry.source.key, row);
      const previous = previousCards.get(row.id);
      if (previous && this.cardSignatures.get(previous) === signature)
        return previous;
      const card = this.card(row, entry);
      this.cardSignatures.set(card, signature);
      return card;
    });
    if (!busy && !shownRows.length && rows.length)
      children.push(this.noMatches);
    if (shownRows.length > entry.limit) children.push(this.showMore);
    const existing = [...this.list.children];
    if (
      children.length !== existing.length ||
      children.some((child, index) => child !== existing[index])
    )
      this.list.replaceChildren(...children);
    this.renderedKey = entry.source.key;
    const position = this.positions.get(this.renderedKey);
    if (position) restoreCitationReadingPosition(this.scroller, position);
    else this.scroller.scrollTop = 0;
    returnReader(position?.reader);
    delete position?.reader;
    this.focusReader();
    this.renderImportOutcome();
  }

  /** Gives the focus back to where the reader is in the shown list. While it
   * is still read, the work may yet come. */
  focusReader(): void {
    const entry = this.host.model?.selected;
    if (entry && entry.source.key === this.renderedKey)
      focusReader(this.scroller, !isReading(entry));
  }

  /** The pane's footer: indeterminate while the reference list itself is
   * being read or refreshed, then resolved/total once metadata hydration
   * runs through the retained ID list. Hidden whenever no read is running. */
  private renderReadProgress(
    state: ReferenceReadState | undefined,
    busy: boolean,
    model: ReferenceCenterModel,
  ): void {
    if (!busy || !state) {
      this.footer.setProgress(null);
      return;
    }
    const control = {
      label: getString("reference-center-pause"),
      action: () => model.pause(),
    };
    const resolved = state.works.length;
    const total = resolved + state.pendingIds.length + state.missingIds.length;
    if (state.phase === "loading" && state.source && total) {
      this.footer.setProgress({
        text: getString("reference-center-progress-metadata", {
          args: { resolved, total },
        }),
        value: Math.min(resolved, total),
        max: total,
        control,
      });
      return;
    }
    this.footer.setProgress({
      text: getString(
        state.phase === "refreshing"
          ? "reference-center-progress-refresh"
          : "reference-center-progress-list",
      ),
      control,
    });
  }

  /** Everything a card displays, plus per-render values its click handlers
   * capture (parent key, known locations, import phase, writable libraries),
   * must appear here so a reused card can never act on stale state. */
  private cardSignature(parentKey: string, row: ReferenceRow): string {
    const doi = referenceWorkDoi(row.work);
    const matches = doi ? this.host.index?.get(doi) : undefined;
    const destinations = matches?.length
      ? zoteroNavigationDestinationsForMatches(matches)
      : [];
    return JSON.stringify([
      parentKey,
      row.id,
      row.membership,
      // The shown title is part of what a reused card must not get wrong.
      this.shownTitle(row),
      row.work
        ? [
            row.work.title,
            row.work.publicationDate,
            row.work.venue,
            row.work.doi,
            row.work.landingPageUrl,
          ]
        : null,
      destinations.map((destination) => [
        destination.label,
        destination.libraryID,
        destination.collectionID ?? null,
        destination.itemIDs,
      ]),
      this.host.imports?.phase(row.id) ?? null,
      this.writableLibraries(),
    ]);
  }

  /** The title a row shows: your own copy's when you hold one. */
  private shownTitle(row: ReferenceRow): string {
    const doi = row.work ? referenceWorkDoi(row.work) : "";
    const matches = doi ? this.host.index?.get(doi) : undefined;
    return (
      (matches?.length ? libraryTitleFor(matches) : undefined) ||
      row.work?.title ||
      row.id
    );
  }

  private card(row: ReferenceRow, parent: ReferenceEntry): HTMLElement {
    const card = this.element("article"),
      work = row.work;
    card.className = "cc-card";
    card.dataset.citationResultEntryId = row.id;
    const heading = this.element("h3");
    // The title carries Zotero's markup, and your own copy's title keeps
    // markup that OpenAlex has already flattened (user decisions
    // 2026-09-24).
    renderTitle(heading, this.shownTitle(row));
    card.append(heading);
    if (work) {
      const meta = [work.publicationDate, work.venue]
        .filter(Boolean)
        .join(" · ");
      if (meta) {
        // A div, not a p: the window's `p { margin: 0 }` rule would
        // out-specify the shared meta margin.
        const line = this.element("div", meta);
        line.className = "cc-card-meta";
        card.append(line);
      }
    }
    const doi = referenceWorkDoi(work);
    const matches = doi ? this.host.index?.get(doi) : undefined;
    const destinations = matches?.length
      ? zoteroNavigationDestinationsForMatches(matches)
      : [];
    if (work) {
      const status = this.element("div");
      status.className = "cc-card-status";
      const badge = this.element(
        "span",
        getString(`reference-center-filter-${row.membership}`),
      );
      badge.className = "cc-badge";
      badge.dataset.referenceMembership = row.membership;
      status.append(badge);
      if (destinations.length) {
        const location = this.element(
          "span",
          destinations.map((destination) => destination.label).join("; "),
        );
        location.className = "cc-location";
        location.setAttribute("data-location-layout", "row");
        location.title = destinations
          .map((destination) => destination.label)
          .join("\n");
        status.append(location);
      }
      card.append(status);
    } else {
      // Unresolved placeholders keep the resolved cards' structure: an
      // explanation in the meta position and an Unresolved badge row.
      const pending = this.element(
        "div",
        getString("reference-center-metadata-pending"),
      );
      pending.className = "cc-card-meta";
      card.append(pending);
      const status = this.element("div");
      status.className = "cc-card-status";
      const badge = this.element(
        "span",
        getString("reference-center-filter-unknown"),
      );
      badge.className = "cc-badge";
      badge.dataset.referenceMembership = "unknown";
      status.append(badge);
      card.append(status);
    }
    const controls = this.controls();
    // The card's one main action (its location, or the import below) carries
    // the shared Highlight emphasis, matching Citation Center cards.
    if (destinations.length) this.appendLocations(controls, destinations, true);
    if (work && !doi) {
      const note = this.element(
        "p",
        getString("reference-center-no-import-doi"),
      );
      note.className = "reference-muted";
      card.append(note);
    } else if (
      work &&
      row.membership === "absent" &&
      !this.writableLibraries().length
    ) {
      const note = this.element(
        "p",
        getString("citation-destination-no-editable-library"),
      );
      note.className = "reference-muted";
      card.append(note);
    }
    const phase = this.host.imports?.phase(row.id);
    if (
      phase ||
      (work &&
        row.membership === "absent" &&
        referenceImportLibraries(
          work,
          this.host.index,
          this.writableLibraries(),
        ).length)
    ) {
      const add = this.button(
        getString(
          phase === "finding-pdf"
            ? "add-to-zotero-finding-pdf"
            : phase
              ? "add-to-zotero-adding"
              : "citation-action-add-to-library",
        ),
        () => this.beginImport(row, parent.source.key),
      );
      markCardAction(add, "add");
      add.disabled = Boolean(phase);
      if (!destinations.length) add.classList.add("cc-primary");
      controls.append(add);
    }
    const url = work?.landingPageUrl || (doi ? `https://doi.org/${doi}` : "");
    const safeURL = normalizePublicHttpUrl(url);
    if (safeURL) {
      const official = this.button(getString("action-official-page"), () =>
        Zotero.launchURL(safeURL),
      );
      markCardAction(official, "official-page");
      controls.append(official);
    }
    const openAlexId = work?.id || row.id;
    if (openAlexId) {
      const openAlex = this.button("OpenAlex", () =>
        Zotero.launchURL(`https://openalex.org/${openAlexId}`),
      );
      markCardAction(openAlex, "openalex");
      openAlex.className = "cc-quiet";
      controls.append(openAlex);
    }
    this.appendMore(controls, work, row);
    card.append(controls);
    return card;
  }

  appendLocations(
    parent: HTMLElement,
    destinations: ZoteroNavigationDestination[],
    primary = false,
  ): void {
    if (!destinations.length) return;
    const label =
      destinations.length > 1
        ? getString(
            destinations.every(
              (destination) => destination.collectionID !== undefined,
            )
              ? "citation-action-show-in-collections"
              : "citation-action-show-in-locations",
          )
        : getString(
            destinations[0].collectionID
              ? "citation-action-show-in-collection"
              : "citation-action-show-in-library",
          );
    const go = async (destination: ZoteroNavigationDestination) => {
      if (!(await showItemInZotero(destination)))
        throw new Error(getString("reference-center-location-unavailable"));
    };
    const button = this.button(label, () =>
      destinations.length === 1
        ? go(destinations[0])
        : this.popup(
            button,
            destinations.map((destination) => ({
              label: destination.label,
              action: () => go(destination),
            })),
          ),
    );
    button.title = destinations
      .map((destination) => destination.label)
      .join("\n");
    markCardAction(button, "show");
    if (primary) button.classList.add("cc-primary");
    parent.append(button);
  }

  writableLibraries(): number[] {
    return Zotero.Libraries.getAll()
      .filter((library) => library.libraryType !== "feed" && library.editable)
      .map((library) => library.libraryID);
  }

  /** A card's More… menu (user decision 2026-09-23): this work's own
   * Citations and References Views in this window, then its own two Maps. */
  private appendMore(
    parent: HTMLElement,
    work: RelationshipWork | undefined,
    row?: ReferenceRow,
  ): void {
    const id = work?.id || row?.id;
    const button = this.button(getString("reference-center-more"), () => {
      if (!id) return;
      const target = { id, title: work?.title, doi: work?.doi };
      // The four views in the order the View dropdown offers them, from
      // one list (user decision 2026-09-24): this menu, the Citations
      // pane's and the dropdown had drifted into different orders.
      this.popup(
        button,
        CENTER_VIEW_CHOICES.map((choice) => ({
          label: centerViewMenuLabel(choice),
          action: () => {
            // The References View of a work is its own source, which the
            // host opens; the other three route into the merged window.
            if (choice === "references") {
              const source = remoteReferenceSource(target);
              if (source) this.host.openSource(source);
              return;
            }
            openCitationCenterReferences({
              remote: target,
              windowKey: this.host.windowKey,
              view: choice,
            });
          },
        })),
      );
    });
    markCardAction(button, "more");
    button.disabled = !id;
    parent.append(button);
  }

  private async beginImport(
    row: ReferenceRow,
    parentKey: string,
  ): Promise<void> {
    const entry = this.host.model?.selected;
    const imports = this.host.imports;
    if (!entry || entry.source.key !== parentKey || !row.work || !imports)
      return;
    const current = referenceRows(entry, this.host.index).find(
      (candidate) => candidate.id === row.id,
    );
    if (!current?.work || current.membership === "unknown") return;
    if (
      !referenceImportLibraries(
        current.work,
        this.host.index,
        this.writableLibraries(),
      ).length
    )
      return;
    await imports.start(
      current.work,
      parentKey,
      entry.source.kind === "remote" ? undefined : entry.source.libraryID,
    );
  }

  /** The latest import outcome is a footer status row until dismissed. */
  private renderImportOutcome(): void {
    // A brief notice with the saved item's locations; the footer's own
    // dismiss and delay retire it.
    const outcome = this.host.imports?.outcome;
    if (!outcome) {
      this.footer.announce("import-outcome", null);
      return;
    }
    const locations = this.controls();
    const item = outcome.result?.item;
    if (item && !item.deleted)
      this.appendLocations(
        locations,
        zoteroNavigationDestinationsForItems([item]),
      );
    this.footer.announce("import-outcome", {
      text: citationImportOutcomeText(outcome),
      content: locations.childElementCount ? [locations] : undefined,
      role: outcome.phase === "failed" ? "alert" : "status",
    });
  }

  /** The imports adapter's "already in the library" notice. */
  showExistingImport(work: RelationshipWork, ids: readonly number[]): void {
    const locations = this.controls();
    this.appendLocations(
      locations,
      zoteroNavigationDestinationsForItems(
        ids
          .map((id) => Zotero.Items.get(id))
          .filter((item): item is Zotero.Item =>
            Boolean(item && !item.deleted),
          ),
      ),
    );
    this.footer.addMessage({
      text: getString("reference-center-already-local", {
        args: { title: titleText(work.title || work.id) },
      }),
      content: [locations],
      role: "status",
    });
  }

  /** A failure or notice about this pane, in its footer. */
  showFeedback(text: string, role: "alert" | "status" = "alert"): void {
    this.footer.addMessage({ text, role });
  }
}

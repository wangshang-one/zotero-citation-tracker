import { getString } from "../utils/locale";
import { htmlElement } from "./windowDom";
import { runAsyncUiAction } from "./asyncUiAction";
import type { LocalCitationLibraryIndex } from "./citationLibrary";
import {
  zoteroNavigationDestinationsForItems,
  zoteroNavigationDestinationsForMatches,
  zoteroNavigationMenuKind,
  type ZoteroNavigationDestination,
} from "./citationNavigation";
import {
  captureCitationReadingPosition,
  focusReader,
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
import { showActionLabel } from "./citationWorkActions";
import {
  type ReferenceImports,
  referenceImportLibraries,
  writableLibraries,
} from "./referenceImports";
import type { PaneFooter } from "./paneFooter";
import { openCitationCenterReferences } from "./resultsDialog";
import { normalizePublicHttpUrl } from "./externalUrl";
import { libraryTitleFor, renderTitlesIn, titleText } from "./richTitle";
import { openRowButton, resultRow, rowButton } from "./resultRow";
import { centerViewMenuLabel, CENTER_VIEW_CHOICES } from "./citationCenterView";
import {
  openNativePopupMenuAtAnchor,
  openNativePopupMenuAtScreen,
} from "./nativePopupMenu";

/** What the pane needs from the Citations & References Center window that
 * hosts it as the References View (doc/archive/CENTER_MERGE_PLAN.md). */
export interface ReferencePaneHost {
  readonly window: Window;
  /** Names this window so a row's menu Open reuses it. */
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
  /** The read, filter and Map state for the host's toolbar, reported
   * on every render. */
  toolbar(state: ReferenceToolbarState): void;
}

export type ReferenceListFilter = "all" | "local" | "absent" | "unknown";

/** What the host's toolbar shows for the rendered entry. */
export interface ReferenceToolbarState {
  readonly filter: ReferenceViewState["filter"];
  readonly counts: Record<ReferenceListFilter, number>;
  readonly filterEnabled: boolean;
  readonly read: "refresh" | "continue" | "reload";
  readonly readEnabled: boolean;
  /** The read stopped short (paused, partial, failed) or the identity
   * changed: the read button carries the Unresolved colour as the reminder. */
  readonly attention: boolean;
}

export interface ReferencePopupEntry {
  label: string;
  action: () => unknown;
}

function isReading({ session }: ReferenceEntry): boolean {
  const phase = session?.state?.phase;
  return phase === "loading" || phase === "refreshing";
}

/** Whether a reference list was read and is still kept. */
function holdsReferenceList(state: ReferenceReadState | undefined): boolean {
  return state?.source?.value.references.status === "complete";
}

/**
 * The Reference List: the truncation line and the references as rows. It renders one model entry and owns that entry's
 * reading position; the host owns the list, the model,
 * the imports service, the toolbar and the footer.
 */
export class ReferencePane {
  readonly scroller: HTMLElement;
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
    scroller.append(this.summary, this.list);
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

  /** The host's main button: Refresh, Continue or Read Again, whichever the
   * last render reported. */
  read(): unknown {
    return this.readAction?.();
  }

  /** Refresh beside Continue: the whole list is read anew. */
  refresh(): unknown {
    return this.readAction && this.host.model?.refresh();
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
    const state = entry.session?.state;
    const local = currentReferenceItem(entry.source);
    const phase = state?.phase;
    const busy = isReading(entry);
    const available = entry.source.kind === "remote" || Boolean(local);
    // The read state (disabled while a read runs and the footer's progress
    // row carries Pause; Continue after an interrupted, budget-limited or
    // failed read; Read Again after an identity change; otherwise
    // Refresh References) goes to the host's toolbar.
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
      this.host.indexError ? getString("reference-center-index-failed") : null,
      this.host.indexError
        ? {
            label: getString("reference-center-retry-local"),
            run: () => this.run(() => this.host.refreshLocal()),
          }
        : undefined,
    );
    // Routine phases stay silent: the action buttons already say what is
    // possible. The exceptional conditions (removed source, changed
    // identity, missing DOI, a source without a reference list, a stopped
    // read) pass through the footer as a brief notice when they appear; the
    // lasting reminder is the read button's Unresolved colour and the
    // Unresolved filter choice (user decision 2026-09-23). Errors stay until
    // the condition clears.
    const error = entry.error ?? state?.error;
    // Only a list that is there can be called the earlier one.
    const listed = holdsReferenceList(state);
    const stopped =
      !error && state && !entry.stale
        ? phase === "paused"
          ? state.pendingIds.length
            ? getString("reference-center-state-paused", {
                args: { pending: state.pendingIds.length },
              })
            : getString(
                listed
                  ? "reference-center-state-interrupted"
                  : "reference-center-state-stopped",
              )
          : phase === "partial"
            ? getString("reference-center-state-partial", {
                args: { missing: state.missingIds.length },
              })
            : ""
        : "";
    const condition = !available
      ? getString("reference-center-source-removed")
      : !referenceSourceIdentity(entry.source)
        ? getString("reference-center-no-doi")
        : entry.stale || phase === "stale"
          ? getString(
              listed
                ? "reference-center-stale"
                : "reference-center-stale-unread",
            )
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
    // stops, where Continue can act on them; rendering the whole raw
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
        state.phase === "refreshing" && holdsReferenceList(state)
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
      (row.work ? row.work.title || "" : row.id)
    );
  }

  private card(row: ReferenceRow, parent: ReferenceEntry): HTMLElement {
    const { document } = this.host.window;
    const { work } = row;
    const doi = referenceWorkDoi(work);
    const noDoi = work && !doi;
    const matches = doi ? this.host.index?.get(doi) : undefined;
    const destinations = matches?.length
      ? zoteroNavigationDestinationsForMatches(matches)
      : [];
    const places = destinations.map(({ label }) => label);
    const phase = this.host.imports?.phase(row.id);
    const importable =
      work &&
      row.membership === "absent" &&
      referenceImportLibraries(work, this.host.index, this.writableLibraries())
        .length;
    const note = noDoi
      ? getString("reference-center-no-import-doi")
      : work && row.membership === "absent" && !this.writableLibraries().length
        ? getString("citation-destination-no-editable-library")
        : "";
    const title = this.shownTitle(row);
    const id = work?.id || row.id;
    const url = normalizePublicHttpUrl(
      work?.landingPageUrl || (doi ? `https://doi.org/${doi}` : ""),
    );
    const card = ztoolkit.UI.createElement(
      document,
      "article",
      resultRow(
        {
          title,
          untitledId: title ? undefined : id,
          citedBy: work?.citedByCount,
          authors: work?.authors ?? [],
          details: work
            ? [work.publicationDate ?? "", work.venue ?? "", doi]
            : [getString("reference-center-metadata-pending")],
          notes: note
            ? [
                {
                  tag: "p",
                  namespace: "html",
                  classList: ["reference-muted"],
                  properties: { textContent: note },
                },
              ]
            : [],
          place: {
            kind: noDoi ? "none" : row.membership,
            text: noDoi
              ? getString("citation-status-no-doi")
              : places.join("; ") ||
                getString(`reference-center-filter-${row.membership}`),
            title: places.join("\n"),
            actions: [
              ...(destinations.length
                ? [
                    rowButton(
                      "show",
                      showActionLabel(zoteroNavigationMenuKind(destinations)),
                      "folder",
                      (button) => this.showLocation(button, destinations),
                      { attributes: { title: places.join("\n") } },
                    ),
                  ]
                : []),
              ...(phase || importable
                ? [
                    rowButton(
                      "add",
                      getString(
                        phase === "finding-pdf"
                          ? "add-to-zotero-finding-pdf"
                          : phase
                            ? "add-to-zotero-adding"
                            : "citation-action-add-to-library",
                      ),
                      "plus",
                      () =>
                        this.run(() =>
                          this.beginImport(row, parent.source.key),
                        ),
                      { disabled: Boolean(phase) },
                    ),
                  ]
                : []),
            ],
          },
          open: openRowButton([
            ...(url
              ? [
                  {
                    label: getString("action-official-page"),
                    command: () => this.run(() => Zotero.launchURL(url)),
                  },
                ]
              : []),
            {
              label: "OpenAlex",
              command: () =>
                this.run(() => Zotero.launchURL(`https://openalex.org/${id}`)),
            },
            ...this.viewEntries({ id, title: work?.title, doi: work?.doi }),
          ]),
        },
        { "data-citation-result-entry-id": row.id },
      ),
    ) as HTMLElement;
    // The title carries Zotero's markup, and your own copy's title keeps
    // markup that OpenAlex has already flattened (user decisions
    // 2026-09-24).
    renderTitlesIn(card);
    return card;
  }

  /** Runs an action of the pane; its failure goes to the host's feedback. */
  private run(action: () => unknown): void {
    void runAsyncUiAction(
      async () => {
        if (!this.host.closed) await action();
      },
      (error) => this.host.report(error),
    );
  }

  private showLocation(
    button: HTMLElement,
    destinations: readonly ZoteroNavigationDestination[],
  ): void {
    const go = async (destination: ZoteroNavigationDestination) => {
      if (!(await showItemInZotero(destination)))
        throw new Error(getString("reference-center-location-unavailable"));
    };
    if (destinations.length === 1) this.run(() => go(destinations[0]));
    else
      this.popup(
        button,
        destinations.map((destination) => ({
          label: destination.label,
          action: () => go(destination),
        })),
      );
  }

  /** The button that shows an imported item, in a notice of the footer. */
  private appendLocations(
    parent: HTMLElement,
    destinations: ZoteroNavigationDestination[],
  ): void {
    if (!destinations.length) return;
    const button = this.button(
      showActionLabel(zoteroNavigationMenuKind(destinations)),
      () => this.showLocation(button, destinations),
    );
    button.title = destinations.map(({ label }) => label).join("\n");
    parent.append(button);
  }

  writableLibraries(): number[] {
    return writableLibraries();
  }

  /** The views of a referenced work itself, which the menus of a paper offer
   * too (user decision 2026-09-23), in their one order (user decision
   * 2026-09-24). */
  private viewEntries(target: {
    id: string;
    title?: string | null;
    doi?: string | null;
  }): { label: string; command: () => void }[] {
    return CENTER_VIEW_CHOICES.map((choice) => ({
      label: centerViewMenuLabel(choice),
      command: () =>
        this.run(() => {
          // The Reference List of a work is its own source, which the host
          // opens; the other three route into the window.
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
        }),
    }));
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

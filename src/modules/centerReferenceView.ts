import { getString } from "../utils/locale";
import { chooseCitationDestination } from "./citationDestination";
import {
  citationImportOperations,
  citationImportOwner,
} from "./citationImportOperations";
import type { LocalCitationLibraryIndex } from "./citationLibrary";
import {
  settledTrackerCitationIndex,
  trackerCitationLibraryIndex as getLocalCitationLibraryIndex,
  trackerStoreEnabled,
} from "./trackerStoreAccess";
import type { ReferenceFilterChoice } from "./citationCenterView";
import { PaneFooter } from "./paneFooter";
import {
  ReferenceCenterModel,
  currentReferenceItem,
  localReferenceSource,
  matchingReferenceSource,
  referenceSourceIdentity,
  type ReferenceSource,
} from "./referenceCenterModel";
import { ReferenceImports } from "./referenceImports";
import { ReferencePane, type ReferenceToolbarState } from "./referencePane";

/** What the References view needs from the window around it. */
export interface CenterReferenceViewHost {
  readonly window: Window;
  readonly document: Document;
  /** Names this window so a row's menu Open reuses it. */
  readonly windowKey: string;
  readonly closed: boolean;
  /** Which local items hold a work, and whether the last scan failed. */
  index(): LocalCitationLibraryIndex | undefined;
  indexFailed(): boolean;
  refreshIndex(): Promise<void>;
  /** Whether this view is the one the window is showing. */
  showing(): boolean;
  /** The paper the window has selected; the pane draws only its entry. */
  selectedKey(): string;
  /** A source the user chose becomes the window's paper. */
  openSource(source: ReferenceSource): void;
  /** The toolbar's state changed and the window redraws it. */
  toolbarChanged(): void;
  /** The button of the toolbar that starts the read of the view again. */
  refreshButton?(): HTMLButtonElement;
}

/**
 * The References view of one Citation Tracker window: its section, its
 * footer, the model behind it and the imports it can start.
 *
 * Extracted from `openCitationCenterDialog` as step 2b of
 * doc/plans/CENTER_DECOMPOSITION_PLAN.md. The window reaches it through the
 * methods below and no longer through a host object it also reads state
 * from; the library index it needs became its own owner in step 2a, so
 * nothing here is the Map's route to anything.
 *
 * Without the relationship service there is no model: the view reports
 * itself unavailable and the window hides the entries that would open it.
 */
export class CenterReferenceView {
  /** The section, so the window can order its siblings around it. */
  readonly main: HTMLElement;
  private readonly footer: PaneFooter;
  private readonly pane: ReferencePane;
  private readonly paneHost: {
    model?: ReferenceCenterModel;
    imports?: ReferenceImports;
  };
  private toolbarState: ReferenceToolbarState | undefined;
  private renderQueued = false;
  private disposed = false;

  constructor(
    private readonly host: CenterReferenceViewHost,
    private readonly footerHost: HTMLElement,
    relationships:
      ConstructorParameters<typeof ReferenceCenterModel>[0] | undefined,
  ) {
    const { document } = host;
    this.main = document.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "main",
    ) as HTMLElement;
    this.main.id = "citation-center-references";
    this.main.dataset.feedbackScope = "references";
    this.main.hidden = true;
    document.getElementById("citation-center-detail")?.after(this.main);
    this.footer = new PaneFooter(document, {
      scope: this.main,
      next: () => [host.refreshButton?.()],
    });
    footerHost.append(this.footer.element);
    const closed = () => this.disposed || host.closed;
    const paneHost = {
      window: host.window,
      windowKey: host.windowKey,
      embedded: true,
      get closed() {
        return closed();
      },
      model: undefined as ReferenceCenterModel | undefined,
      imports: undefined as ReferenceImports | undefined,
      get index(): LocalCitationLibraryIndex | undefined {
        return host.index();
      },
      get indexError(): boolean {
        return host.indexFailed();
      },
      refreshLocal: () =>
        this.disposed || host.closed ? Promise.resolve() : host.refreshIndex(),
      scheduleRender: () => this.scheduleRender(),
      report: (error: unknown) => this.report(error),
      openSource: (source: ReferenceSource) => {
        if (!this.disposed && !host.closed) host.openSource(source);
      },
      toolbar: (state: ReferenceToolbarState) => {
        if (this.disposed || host.closed) return;
        this.toolbarState = state;
        host.toolbarChanged();
      },
    };
    this.paneHost = paneHost;
    this.pane = new ReferencePane(paneHost, this.main, this.footer);
    if (relationships) {
      paneHost.model = new ReferenceCenterModel(relationships, () =>
        this.scheduleRender(),
      );
      paneHost.imports = new ReferenceImports(
        citationImportOperations,
        citationImportOwner(document),
        {
          choose: (preferred) =>
            chooseCitationDestination(preferred, undefined, {
              window: host.window,
            }),
          index: trackerStoreEnabled()
            ? settledTrackerCitationIndex
            : getLocalCitationLibraryIndex,
          writable: () => this.pane.writableLibraries(),
          existing: (work, ids) => {
            if (!this.disposed && !host.closed)
              this.pane.showExistingImport(work, ids);
          },
          changed: () => this.scheduleRender(),
        },
      );
    }
  }

  /** Whether the view can be opened at all. */
  get available(): boolean {
    return !this.disposed && Boolean(this.paneHost.model);
  }

  /** What the window's toolbar shows for the rendered entry. */
  get toolbar(): ReferenceToolbarState | undefined {
    return this.toolbarState;
  }

  /** The key of the paper whose references are loaded, if any. */
  get loadedKey(): string | undefined {
    return this.paneHost.model?.selected?.source.key;
  }

  setVisible(on: boolean): void {
    if (this.disposed || this.host.closed) return;
    if (!on) this.paneHost.model?.suspend();
    this.main.hidden = !on;
    this.footerHost.hidden = !on;
  }

  /** Loads a paper's references, replacing whatever was shown. */
  open(source: ReferenceSource): void {
    if (this.disposed || this.host.closed) return;
    this.paneHost.model?.open([source]);
  }

  /** Nothing to show: the view must not keep the previous paper's list. */
  reset(): void {
    if (this.disposed || this.host.closed) return;
    this.paneHost.model?.clearSelection();
    this.toolbarState = undefined;
    this.pane.reset();
  }

  /** The window is in front again. */
  focusReader(): void {
    if (this.disposed || this.host.closed) return;
    this.pane.focusReader();
  }

  read(): void {
    if (this.disposed || this.host.closed) return;
    void this.pane.read();
  }

  /** Reads the list anew where Continue would go on with it. */
  refresh(): void {
    if (this.disposed || this.host.closed) return;
    void this.pane.refresh();
  }

  setFilter(choice: ReferenceFilterChoice): void {
    if (this.disposed || this.host.closed) return;
    this.pane.setFilter(choice);
  }

  /**
   * What a remote work's own read knows about it — its date and venue — for
   * the card of the open work.
   */
  remoteWorkFor(key: string) {
    const entry = this.paneHost.model?.entries.get(key);
    const state = entry?.session?.state;
    if (!entry || !state) return undefined;
    // What was read of the work that an earlier DOI named is not of this one.
    const { source } = entry;
    const item =
      source.kind === "remote" ? undefined : currentReferenceItem(source);
    const identity = referenceSourceIdentity(
      item ? localReferenceSource(item) : source,
    );
    return identity?.value === state.target.identityRevision
      ? state.source?.value
      : undefined;
  }

  /** Resolve a source without exposing the model's mutable registry. */
  matchingSource(source: ReferenceSource): ReferenceSource | undefined {
    if (this.disposed || this.host.closed) return undefined;
    const entries = this.paneHost.model?.entries;
    return entries
      ? matchingReferenceSource([...entries.values()], source)
      : undefined;
  }

  /**
   * A library scan has started: every local source stops advertising a
   * location until the scan says where it is now.
   */
  markLocalAvailabilityStale(): void {
    if (this.disposed || this.host.closed) return;
    const model = this.paneHost.model;
    if (!model) return;
    for (const entry of model.entries.values()) {
      if (entry.source.kind === "remote") continue;
      const item = currentReferenceItem(entry.source);
      model.update(
        item
          ? localReferenceSource(item)
          : { ...entry.source, available: false },
      );
    }
  }

  /** Draws the selected paper's entry, once, after the current task. */
  scheduleRender(): void {
    if (this.disposed || this.host.closed || this.renderQueued) return;
    this.renderQueued = true;
    this.host.window.queueMicrotask(() => {
      this.renderQueued = false;
      if (this.disposed || this.host.closed || !this.host.showing()) return;
      const entry = this.paneHost.model?.selected;
      if (!entry || entry.source.key !== this.host.selectedKey()) return;
      try {
        this.pane.render(entry);
      } catch (error) {
        this.report(error);
      }
    });
  }

  report(error: unknown): void {
    if (this.disposed || this.host.closed) return;
    Zotero.logError(error as Error);
    this.pane.showFeedback(getString("reference-center-action-error"));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.toolbarState = undefined;
    this.main.hidden = true;
    this.footerHost.hidden = true;
    try {
      this.paneHost.model?.close();
    } finally {
      try {
        this.paneHost.imports?.close();
      } finally {
        this.pane.clearPositions();
        this.pane.reset();
      }
    }
  }
}

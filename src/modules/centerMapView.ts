import { getString } from "../utils/locale";
import { MapPane, type MapToolbarState, type MapYears } from "./mapPane";
import { PaneFooter } from "./paneFooter";
import { PaperMapSession, type MapKind } from "./paperMapSession";
import {
  MAP_RUN_REQUESTS,
  MapExploration,
  type MapLevel,
  type MapYearRange,
} from "./mapExploration";
import type { MapLines } from "./citationGraphFlow";
import type { MapLayout } from "./citationGraphLayout";
import type { LocalCitationLibraryIndex } from "./citationLibrary";
import {
  relationshipDoi,
  relationshipWorkId,
  type RelationshipIdentity,
  type RelationshipWork,
} from "./relationshipData";
import type { WorkCardContent } from "./workCard";
import type { RelationshipService } from "./relationshipService";
import {
  isMapView,
  mapKind,
  type CenterViewChoice,
  type MapFilter,
  type MapScope,
} from "./citationCenterView";

/**
 * What a graph needs of the window's selected paper: enough to ask OpenAlex
 * who it is. The window's own paper type satisfies this structurally, which
 * keeps the graph from depending on the rest of what a paper is.
 */
export interface MapCorePaper {
  readonly key: string;
  readonly item?: Zotero.Item;
  readonly remote?: { id: string; doi: string };
}

/** What the Map views need from the window around them. */
export interface CenterMapViewHost {
  readonly window: Window;
  readonly document: Document;
  readonly closed: boolean;
  /** Which local items hold a work. */
  index(): LocalCitationLibraryIndex | undefined;
  /** The same, or while a new scan runs what the last one found. */
  membershipIndex?(): LocalCitationLibraryIndex | undefined;
  /** The view the window is showing, which decides whether a graph draws. */
  currentView(): CenterViewChoice;
  /** The paper a graph is drawn around. */
  selectedPaper(): MapCorePaper | undefined;
  /** A node the user made the core paper becomes the window's paper. */
  setCurrentPaper(node: {
    id: string;
    title?: string | null;
    doi?: string | null;
  }): void;
  /** Remembers In Library or All for all Maps. */
  setScope?(scope: MapScope): void;
  /** Changes how the lines of the Maps show their direction. */
  setLines?(lines: MapLines): void;
  /** Changes how the Maps arrange their works. */
  setLayout?(layout: MapLayout): void;
  /** Shows or hides the years on the rings of the Maps. */
  setYears?(years: MapYears): void;
  /** The toolbar's state changed and the window redraws it. */
  toolbarChanged(): void;
  /** The button of the toolbar that starts the read of the view again. */
  refreshButton?(): HTMLButtonElement;
  /** The title of the open work, with its markup. */
  paperTitle?(): string;
  /** The dates of monitoring of the open work, as its card says them. */
  monitoringDates?(): readonly string[];
  /** How a card adds a work to a library, where that is possible. */
  adding?(work: RelationshipWork, star: boolean): WorkCardContent["add"];
  /** The card of a work in the Map has opened. */
  cardOpened?(): void;
  /** What the card of the star says may have changed. */
  starChanged?(): void;
  /** The window's columns follow the region in and out of fullscreen. */
  relayout(): void;
}

/**
 * The Map views of one Zotero Craft window: the region they draw in,
 * the session behind each paper and kind of Map, and the fullscreen the
 * region can take.
 *
 * Extracted from `openCitationCenterDialog` as step 3 of
 * doc/plans/CENTER_DECOMPOSITION_PLAN.md. The session registry stays behind these
 * methods on purpose: the intended multi-level and multi-core work replaces
 * one visible root with several, and that has to stay a change inside this
 * module.
 */
export class CenterMapView {
  /** The region, so the window can order its siblings around it. */
  readonly main: HTMLElement;
  readonly footer: PaneFooter;
  private readonly footerHost: HTMLElement;
  private readonly pane: MapPane;
  private readonly sessions = new Map<string, PaperMapSession>();
  private readonly explorations = new Map<PaperMapSession, MapExploration>();
  private shown: PaperMapSession | undefined;
  private toolbarState: MapToolbarState | undefined;
  private renderQueued = false;
  private isFullscreen = false;
  private disposed = false;

  constructor(
    private readonly host: CenterMapViewHost,
    private readonly relationships: RelationshipService | undefined,
    placement: { after: HTMLElement; footerAfter: HTMLElement },
  ) {
    const { document } = host;
    const html = <K extends keyof HTMLElementTagNameMap>(tag: K) =>
      document.createElementNS(
        "http://www.w3.org/1999/xhtml",
        tag,
      ) as HTMLElementTagNameMap[K];
    this.main = html("section");
    this.main.id = "citation-center-map";
    this.main.className = "map-host";
    this.main.dataset.feedbackScope = "map";
    this.main.hidden = true;
    placement.after.after(this.main);
    this.footer = new PaneFooter(document, {
      scope: this.main,
      next: () => [
        // In full view, where the toolbar is not in sight, it is at the foot.
        this.toolbarState?.canContinue && !this.isFullscreen
          ? host.refreshButton?.()
          : undefined,
        ...this.pane.focusTargets(),
        host.refreshButton?.(),
      ],
    });
    this.footerHost = html("div");
    this.footerHost.id = "citation-center-map-footer";
    this.footerHost.hidden = true;
    this.footerHost.append(this.footer.element);
    placement.footerAfter.after(this.footerHost);
    const closed = () => this.disposed || host.closed;
    this.pane = new MapPane(
      {
        window: host.window,
        get closed() {
          return closed();
        },
        get index() {
          return host.index();
        },
        get membershipIndex() {
          return host.membershipIndex?.();
        },
        showing: () => Boolean(this.shown) && isMapView(host.currentView()),
        scheduleRender: () => this.scheduleRender(),
        report: (error: unknown) => this.report(error),
        setCurrentPaper: (node) => {
          if (this.disposed || host.closed) return;
          host.setCurrentPaper(node);
        },
        exploration: () => this.shown && this.explorations.get(this.shown),
        setScope: (scope) => {
          if (!this.disposed && !host.closed) host.setScope?.(scope);
        },
        setLines: (lines) => {
          if (!this.disposed && !host.closed) host.setLines?.(lines);
        },
        setLayout: (layout) => {
          if (!this.disposed && !host.closed) host.setLayout?.(layout);
        },
        setYears: (years) => {
          if (!this.disposed && !host.closed) host.setYears?.(years);
        },
        toolbar: (state: MapToolbarState) => {
          if (this.disposed || host.closed) return;
          this.toolbarState = state;
          host.toolbarChanged();
        },
        feedbackAnchor: () => this.main,
        toggleFullscreen: () => this.setFullscreen(!this.isFullscreen),
        starTitle: () => host.paperTitle?.() ?? "",
        monitoringDates: () => host.monitoringDates?.() ?? [],
        adding: (work, star) => host.adding?.(work, star),
        cardOpened: () => host.cardOpened?.(),
        drawn: () => {
          if (!this.disposed && !host.closed) host.starChanged?.();
        },
      },
      this.main,
      this.footer,
    );
    this.pane.setFullscreen(false);
    document.addEventListener("keydown", this.escapeFullscreen);
  }

  get groundLayers() {
    return this.pane.groundLayers;
  }

  private readonly escapeFullscreen = (event: KeyboardEvent): void => {
    if (
      !this.disposed &&
      !this.host.closed &&
      event.key === "Escape" &&
      this.isFullscreen &&
      !event.defaultPrevented &&
      !this.pane.hasOpenCard()
    )
      this.setFullscreen(false);
  };

  /** Whether the region is filling the window. */
  get fullscreen(): boolean {
    return this.isFullscreen;
  }

  /** What the window's toolbar shows, while a graph is on screen. */
  get toolbar(): MapToolbarState | undefined {
    return this.shown ? this.toolbarState : undefined;
  }

  setVisible(on: boolean): void {
    if (this.disposed || this.host.closed) return;
    this.main.hidden = !on;
    this.footerHost.hidden = !on;
  }

  /**
   * In-window fullscreen: the left pane and the toolbar hide behind the stylesheet's `data-map-fullscreen`
   * rules, the layout columns collapse, and the region takes the window;
   * Escape or the corner button restores.
   */
  setFullscreen(on: boolean): void {
    if (this.disposed || this.host.closed) return;
    if (this.isFullscreen === on) return;
    this.isFullscreen = on;
    this.host.document
      .getElementById("citation-center-layout")
      ?.setAttribute("data-map-fullscreen", String(on));
    this.pane.setFullscreen(on);
    this.host.relayout();
  }

  /** Shows the selected paper's graph of the view's kind. */
  show(choice: CenterViewChoice): void {
    if (this.disposed || this.host.closed) return;
    const paper = this.host.selectedPaper();
    const kind = mapKind(choice);
    const session = paper && kind ? this.sessionFor(paper, kind) : undefined;
    if (this.shown && this.shown !== session)
      this.explorations.get(this.shown)?.pause();
    this.shown = session;
    this.updateEviction();
    if (!session) {
      this.toolbarState = undefined;
      this.pane.reset();
      this.footer.announce(
        "map-identity",
        paper ? { text: getString("map-requires-doi"), role: "status" } : null,
      );
      return;
    }
    this.footer.announce("map-identity", null);
    this.pane.show(session);
    void this.explorations.get(session)?.start();
  }

  /** Leaving the Map views pauses the shown read; returning resumes it. */
  hide(): void {
    if (this.disposed || this.host.closed) return;
    this.pane.hide();
    if (!this.shown) return;
    this.explorations.get(this.shown)?.pause();
    this.shown = undefined;
    this.updateEviction();
  }

  /** Reads the shown graph again, from the toolbar. */
  refreshShown(): void {
    if (
      this.disposed ||
      this.host.closed ||
      !isMapView(this.host.currentView())
    )
      return;
    const paper = this.host.selectedPaper();
    const identity = paper && this.identityFor(paper);
    // A changed identity starts its own initial read; never refresh the old one.
    if (
      !identity ||
      !this.shown ||
      !this.sameIdentity(this.shown.identity, identity)
    ) {
      this.show(this.host.currentView());
      return;
    }
    void this.explorations.get(this.shown)?.refresh();
  }

  /** Goes on with the reads of the shown graph that stopped. */
  continueShown(): void {
    if (this.disposed || this.host.closed || !this.shown) return;
    void this.explorations.get(this.shown)?.continueByUser();
  }

  /** What the card of the star shows, while a graph is drawn. */
  starCard(): WorkCardContent | undefined {
    const paper = this.host.selectedPaper();
    const identity = paper && this.identityFor(paper);
    // A Map of the work that an earlier DOI named says nothing of the open one.
    return identity && this.sameIdentity(this.shown?.identity, identity)
      ? this.pane.starCard()
      : undefined;
  }

  closeCard(): void {
    this.pane.closeCard();
  }

  setFilter(filter: MapFilter): void {
    if (this.disposed || this.host.closed) return;
    this.pane.setFilter(filter);
  }

  setYear(year: MapYearRange): void {
    if (this.shown) this.explorations.get(this.shown)?.setYear(year);
  }

  setLevel(level: MapLevel): void {
    if (this.shown) this.explorations.get(this.shown)?.setLevel(level);
  }

  /** How the Maps show the direction of a citation. */
  setLines(lines: MapLines): void {
    if (this.disposed || this.host.closed) return;
    this.pane.setLines(lines);
  }

  /** How the Maps arrange their works. */
  setLayout(layout: MapLayout): void {
    if (this.disposed || this.host.closed) return;
    this.pane.setLayout(layout);
  }

  /** Whether the Maps show the years on their rings. */
  setYears(years: MapYears): void {
    if (this.disposed || this.host.closed) return;
    this.pane.setYears(years);
  }

  /** The remembered choice between In Library and All. */
  setScope(scope: MapScope): void {
    if (this.disposed || this.host.closed) return;
    this.pane.setScope(scope);
  }

  /** Draws the shown graph, once, after the current task. */
  scheduleRender(): void {
    if (this.disposed || this.host.closed || this.renderQueued) return;
    this.renderQueued = true;
    this.host.window.queueMicrotask(() => {
      this.renderQueued = false;
      if (
        this.disposed ||
        this.host.closed ||
        !isMapView(this.host.currentView())
      )
        return;
      try {
        const paper = this.host.selectedPaper();
        const identity = paper && this.identityFor(paper);
        if (!this.shown) {
          if (identity) this.show(this.host.currentView());
          return;
        }
        if (!identity || !this.sameIdentity(this.shown.identity, identity)) {
          this.show(this.host.currentView());
          return;
        }
        this.pane.render();
      } catch (error) {
        this.report(error);
      }
    });
  }

  report(error: unknown): void {
    if (this.disposed || this.host.closed) return;
    Zotero.logError(error as Error);
    this.footer.addMessage({
      text: getString("reference-center-action-error"),
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const restoreFullscreen = this.isFullscreen && !this.host.closed;
    this.isFullscreen = false;
    this.toolbarState = undefined;
    this.main.hidden = true;
    this.footerHost.hidden = true;
    this.cleanup(() =>
      this.host.document.removeEventListener("keydown", this.escapeFullscreen),
    );
    if (restoreFullscreen) {
      this.cleanup(() =>
        this.host.document
          .getElementById("citation-center-layout")
          ?.setAttribute("data-map-fullscreen", "false"),
      );
      this.cleanup(() => this.pane.setFullscreen(false));
      this.cleanup(() => this.host.relayout());
    }
    for (const [key, session] of [...this.sessions]) this.forget(key, session);
    this.cleanup(() => this.pane.dispose());
    this.shown = undefined;
  }

  /** One failed release must not strand the owner's remaining resources. */
  private cleanup(action: () => void): void {
    try {
      action();
    } catch (error) {
      try {
        Zotero.logError(error as Error);
      } catch {
        // Logging failure must not interrupt teardown either.
      }
    }
  }

  /**
   * A paper's OpenAlex identity for a graph: its DOI, or the remote work's
   * id or DOI.
   */
  private identityFor(paper: MapCorePaper): RelationshipIdentity | undefined {
    if (paper.item) {
      try {
        return {
          kind: "doi",
          value: relationshipDoi(String(paper.item.getField("DOI") || "")),
        };
      } catch {
        return undefined;
      }
    }
    try {
      if (paper.remote?.id)
        return { kind: "id", value: relationshipWorkId(paper.remote.id) };
      if (paper.remote?.doi)
        return { kind: "doi", value: relationshipDoi(paper.remote.doi) };
    } catch {
      return undefined;
    }
    return undefined;
  }

  private sameIdentity(
    left: RelationshipIdentity | undefined,
    right: RelationshipIdentity,
  ): boolean {
    return left?.kind === right.kind && left.value === right.value;
  }

  private sessionFor(
    paper: MapCorePaper,
    kind: MapKind,
  ): PaperMapSession | undefined {
    const identity = this.identityFor(paper);
    // Invalidate every Map of the paper immediately, including sessions hidden
    // in the registry. Removing a DOI must release its old graph too.
    for (const other of ["citing", "references", "both"] as const) {
      const key = `${paper.key}:${other}`;
      const old = this.sessions.get(key);
      if (old && (!identity || !this.sameIdentity(old.identity, identity)))
        this.forget(key, old);
    }
    if (!this.relationships || !identity) return undefined;
    const key = `${paper.key}:${kind}`;
    const existing = this.sessions.get(key);
    if (existing && existing.state.phase !== "disposed") return existing;
    const session: PaperMapSession = new PaperMapSession(
      this.relationships,
      identity,
      kind,
      () => {
        this.scheduleRender();
        if (this.shown === session)
          void this.explorations.get(session)?.start();
      },
      MAP_RUN_REQUESTS,
      () => this.pane.retainedView(session),
    );
    this.explorations.set(
      session,
      new MapExploration(
        session,
        () => this.scheduleRender(),
        (error) => this.report(error),
      ),
    );
    this.sessions.set(key, session);
    return session;
  }

  private forget(key: string, session: PaperMapSession): void {
    this.explorations.get(session)?.pause();
    this.explorations.delete(session);
    this.cleanup(() => session.dispose());
    this.cleanup(() => this.pane.forget(session));
    if (this.sessions.get(key) === session) this.sessions.delete(key);
    if (this.shown === session) this.shown = undefined;
  }

  /**
   * Only sessions off screen may be evicted under the capacity budget; an
   * evicted one announces itself and reloads fresh when shown again.
   */
  private updateEviction(): void {
    for (const [key, session] of this.sessions)
      session.setEvictable(
        session === this.shown
          ? undefined
          : () => {
              this.forget(key, session);
              this.footer.announce("map-evicted", {
                text: getString("map-mode-expired"),
                role: "status",
              });
            },
      );
  }
}

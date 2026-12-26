import { clearPref, getPref, setPref } from "../utils/prefs";
import { getString } from "../utils/locale";
import { observeNativeTypography } from "./nativeTypography";
import {
  CITATION_CENTER_COLLAPSED_SIDEBAR_WIDTH,
  CITATION_CENTER_COLLAPSE_PREVIEW_WIDTH,
  CITATION_CENTER_EXPAND_PREVIEW_WIDTH,
  CITATION_CENTER_DETAIL_MIN_WIDTH,
  CITATION_CENTER_SIDEBAR_DEFAULT_MIN_WIDTH,
  CITATION_CENTER_SPLITTER_WIDTH,
  citationCenterRatioFromSidebarWidth,
  citationCenterSidebarWidthFromRatio,
  clampCitationCenterSidebarWidth,
  defaultCitationCenterSidebarWidth,
  maximumCitationCenterSidebarWidth,
} from "./citationCenterModel";

/** What the layout needs from the window around it. */
export interface CenterLayoutHost {
  readonly window: Window;
  readonly document: Document;
  /** While the Map fills the window the columns collapse to it alone. */
  isMapFullscreen(): boolean;
  /** A per-paper window never writes the shared layout preference. */
  readonly persistPreference: boolean;
}

interface SidebarDrag {
  pointerId: number;
  startX: number;
  startWidth: number;
  expandedWidth: number;
  ratio: number | undefined;
  collapsed: boolean;
  preview: boolean;
  pendingWidth?: number;
  moved: boolean;
}

/**
 * The Citation Tracker window's two-pane geometry: the split between the
 * sidebar and the pane beside it, the divider that moves it, and what keeps
 * both readable when the window changes size.
 *
 * The width the user chose is remembered as a ratio of the layout, not as
 * pixels, so a window opened on another screen keeps the proportion rather
 * than a measurement. The pixel preference that came before it is converted
 * once, on the first window that loads with it.
 *
 * Extracted from `openCitationCenterDialog` as step 1 of
 * doc/plans/CENTER_DECOMPOSITION_PLAN.md. It reads no state of the window's other
 * regions except whether the Map is filling it.
 */
export class CenterLayout {
  /**
   * Binds to the window's layout, or returns nothing when the document has
   * no layout and divider to bind to — as the closure did, which left every
   * one of these operations a no-op.
   */
  static attach(
    host: CenterLayoutHost,
    initial: { sidebarWidth: number; preferredRatio: number | undefined },
  ): CenterLayout | undefined {
    const layout = host.document.getElementById(
      "citation-center-layout",
    ) as HTMLElement | null;
    const splitter = host.document.getElementById(
      "citation-center-splitter",
    ) as HTMLElement | null;
    if (!layout || !splitter) return undefined;
    return new CenterLayout(host, layout, splitter, initial);
  }

  private readonly splitterLine: HTMLElement | null;
  private sidebarWidth: number;
  private preferredRatio: number | undefined;
  private collapsed = false;
  private drag?: SidebarDrag;
  private dragFrame?: number;
  private previousUserSelect = "";
  private splitterHovered = false;
  private disposed = false;
  private resizeObserver?: ResizeObserver;
  private readonly stopTypography: () => void;

  private constructor(
    private readonly host: CenterLayoutHost,
    private readonly layout: HTMLElement,
    private readonly splitter: HTMLElement,
    initial: { sidebarWidth: number; preferredRatio: number | undefined },
  ) {
    this.sidebarWidth = initial.sidebarWidth;
    this.stopTypography = observeNativeTypography(host.document, this.relayout);
    this.preferredRatio = initial.preferredRatio;
    this.splitterLine = host.document.getElementById(
      "citation-center-splitter-line",
    ) as HTMLElement | null;
    splitter.addEventListener("pointerdown", this.pointerDown);
    splitter.addEventListener("pointermove", this.pointerMove);
    splitter.addEventListener("pointerup", this.finishResize);
    splitter.addEventListener("pointercancel", this.finishResize);
    splitter.addEventListener("lostpointercapture", this.finishResize);
    splitter.addEventListener("pointerenter", this.pointerEnter);
    splitter.addEventListener("pointerleave", this.pointerLeave);
    splitter.addEventListener("keydown", this.keyDown);
    splitter.addEventListener("dblclick", this.resetWidth);
    host.window.addEventListener("resize", this.relayout);
    host.window.addEventListener("keydown", this.cancelResize, true);
    // Maximize and Restore change the size without a reliable resize
    // event in every host, and a size-mode change arrives before the
    // layout has its new width: the layout's own size is observed.
    const Observer = (
      host.window as unknown as { ResizeObserver?: typeof ResizeObserver }
    ).ResizeObserver;
    if (Observer) {
      this.resizeObserver = new Observer(() => {
        if (!this.disposed) this.relayout();
      });
      this.resizeObserver.observe(layout);
    }
    // Convert the old pixel preference once, using the loaded content
    // width rather than the outer window width (which includes its frame).
    const legacyWidth = getPref("citationCenterSidebarWidth");
    if (
      this.preferredRatio === undefined &&
      Number.isFinite(legacyWidth) &&
      legacyWidth > 0
    )
      this.applySidebarWidth(legacyWidth, true);
    this.relayout();
  }

  /** Lays the panes out again at the current window size. */
  readonly relayout = (): void => {
    if (this.disposed) return;
    if (this.drag) {
      if (!this.host.isMapFullscreen()) return;
      this.endResize(false);
    }
    // No window minimum (2026-09-23): a window narrower than the layout
    // scrolls sideways, owned by the stylesheet's #citation-center-host
    // overflow-x rule.
    // Reveal default controls before measuring them after a collapsed state.
    this.presentSidebar(this.collapsed);
    const minimum =
      this.preferredRatio === undefined ? this.sidebarMinimum() : 0;
    this.applySidebarWidth(
      this.preferredRatio === undefined
        ? defaultCitationCenterSidebarWidth(this.layout.clientWidth, minimum)
        : citationCenterSidebarWidthFromRatio(
            this.preferredRatio,
            this.layout.clientWidth,
          ),
      false,
      minimum,
    );
  };

  /**
   * Widens the left pane to its header row when a render made the row longer
   * than the pane (counts, a view's filters returning).
   */
  ensureSidebarFits(): void {
    if (
      this.disposed ||
      this.collapsed ||
      this.host.isMapFullscreen() ||
      this.drag !== undefined ||
      this.preferredRatio !== undefined
    )
      return;
    // Fit the header only while using the adaptive default. A user split,
    // including one being dragged, may deliberately clip the filter row.
    const minimum = this.sidebarMinimum();
    if (this.sidebarWidth < minimum)
      this.applySidebarWidth(this.sidebarWidth, false, minimum);
  }

  /**
   * Collapses the sidebar to its toggle strip, or restores it. The state is
   * this window's session only (user decision 2026-09-23); the split ratio
   * stays the one remembered layout preference.
   */
  toggleSidebar(): void {
    if (this.disposed) return;
    this.endResize(false);
    this.collapsed = !this.collapsed;
    this.relayout();
  }

  private presentSidebar(collapsed: boolean): void {
    this.layout.setAttribute("data-sidebar-collapsed", String(collapsed));
    this.layout.setAttribute(
      "data-sidebar-collapse-preview",
      String(Boolean(this.drag?.preview)),
    );
    const toggle = this.host.document.getElementById(
      "citation-center-sidebar-toggle",
    ) as HTMLButtonElement | null;
    if (toggle) {
      toggle.textContent = collapsed ? "»" : "«";
      toggle.setAttribute("aria-expanded", String(!collapsed));
      toggle.setAttribute(
        "aria-label",
        getString(
          collapsed ? "window-expand-sidebar" : "window-collapse-sidebar",
        ),
      );
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopTypography();
    this.endResize(false);
    this.resizeObserver?.disconnect();
    this.splitter.removeEventListener("pointerdown", this.pointerDown);
    this.splitter.removeEventListener("pointermove", this.pointerMove);
    this.splitter.removeEventListener("pointerup", this.finishResize);
    this.splitter.removeEventListener("pointercancel", this.finishResize);
    this.splitter.removeEventListener("lostpointercapture", this.finishResize);
    this.splitter.removeEventListener("pointerenter", this.pointerEnter);
    this.splitter.removeEventListener("pointerleave", this.pointerLeave);
    this.splitter.removeEventListener("keydown", this.keyDown);
    this.splitter.removeEventListener("dblclick", this.resetWidth);
    this.host.window.removeEventListener("resize", this.relayout);
    this.host.window.removeEventListener("keydown", this.cancelResize, true);
  }

  private maximumWidth(): number {
    return maximumCitationCenterSidebarWidth(this.layout.clientWidth);
  }

  /**
   * The adaptive default fits the header's natural width. User splits may
   * clip it, so fitting the default never imposes a dragging floor.
   */
  private sidebarMinimum(): number {
    const header =
      this.host.document.querySelector<HTMLElement>(".cc-sidebar-header");
    const filters = header?.querySelector<HTMLElement>(".cc-sidebar-filters");
    const toggle = this.host.document.getElementById(
      "citation-center-sidebar-toggle",
    ) as HTMLElement | null;
    if (!header || !filters || !toggle || this.collapsed)
      return CITATION_CENTER_SIDEBAR_DEFAULT_MIN_WIDTH;
    const style = this.host.window.getComputedStyle(header)!;
    const own = this.host.window.getComputedStyle(filters)!;
    const natural =
      filters.scrollWidth +
      // The room of the focus rings overlaps the header's own spacing.
      (parseFloat(own.marginLeft) || 0) +
      (parseFloat(own.marginRight) || 0) +
      toggle.offsetWidth +
      (parseFloat(style.columnGap) || 0) +
      (parseFloat(style.paddingLeft) || 0) +
      (parseFloat(style.paddingRight) || 0) +
      // Fixed controls reserve the same native gutters as the paper list.
      // Include both gutters in the opening/reset fit, never a manual floor.
      (header.offsetWidth - header.clientWidth);
    return Math.max(
      CITATION_CENTER_SIDEBAR_DEFAULT_MIN_WIDTH,
      Math.ceil(natural),
    );
  }

  private applySidebarWidth(width: number, persist = false, minimum = 0): void {
    const fullscreen = this.host.isMapFullscreen();
    // Finish geometry reads before writing the grid. Reading the header
    // again after each write forces layout during every divider movement.
    const layoutWidth = this.layout.clientWidth;
    this.sidebarWidth = clampCitationCenterSidebarWidth(
      width,
      layoutWidth,
      minimum,
    );
    const collapsed = this.drag ? this.drag.preview : this.collapsed;
    this.presentSidebar(collapsed);
    // A collapsed sidebar keeps its remembered width for re-expansion but
    // lays out as the toggle strip; the layout minimum shrinks with it so
    // the host's horizontal scroll starts later.
    this.layout.style.gridTemplateColumns = fullscreen
      ? "0px 0px minmax(0, 1fr)"
      : collapsed
        ? `${CITATION_CENTER_COLLAPSED_SIDEBAR_WIDTH}px ${CITATION_CENTER_SPLITTER_WIDTH}px minmax(0, 1fr)`
        : `${this.sidebarWidth}px ${CITATION_CENTER_SPLITTER_WIDTH}px minmax(0, 1fr)`;
    this.layout.style.minWidth = `${
      (fullscreen
        ? 0
        : collapsed
          ? CITATION_CENTER_COLLAPSED_SIDEBAR_WIDTH +
            CITATION_CENTER_SPLITTER_WIDTH
          : minimum + CITATION_CENTER_SPLITTER_WIDTH) +
      CITATION_CENTER_DETAIL_MIN_WIDTH
    }px`;
    this.splitter.setAttribute("aria-valuemin", "0");
    this.splitter.setAttribute(
      "aria-valuenow",
      String(
        collapsed ? CITATION_CENTER_COLLAPSED_SIDEBAR_WIDTH : this.sidebarWidth,
      ),
    );
    this.splitter.setAttribute(
      "aria-valuemax",
      String(maximumCitationCenterSidebarWidth(layoutWidth)),
    );
    if (persist) {
      this.preferredRatio = citationCenterRatioFromSidebarWidth(
        this.sidebarWidth,
        layoutWidth,
      );
      try {
        if (this.host.persistPreference) {
          setPref("citationCenterSidebarRatio", String(this.preferredRatio));
          clearPref("citationCenterSidebarWidth");
        }
      } catch (error) {
        Zotero.logError(error as Error);
      }
    }
  }

  private updateSplitterAppearance(): void {
    if (!this.splitterLine) return;
    const emphasized = this.drag !== undefined || this.splitterHovered;
    // The emphasized appearance is a stylesheet contract.
    this.splitterLine.setAttribute("data-emphasized", String(emphasized));
  }

  private readonly pointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.drag || this.disposed) return;
    try {
      this.splitter.setPointerCapture(event.pointerId);
    } catch (error) {
      Zotero.logError(error as Error);
      return;
    }
    this.drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: this.collapsed
        ? CITATION_CENTER_COLLAPSED_SIDEBAR_WIDTH
        : this.sidebarWidth,
      expandedWidth: this.sidebarWidth,
      ratio: this.preferredRatio,
      collapsed: this.collapsed,
      preview: this.collapsed,
      moved: false,
    };
    this.previousUserSelect = this.layout.style.userSelect;
    this.layout.style.userSelect = "none";
    this.updateSplitterAppearance();
    event.preventDefault();
  };

  private readonly pointerMove = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!(event.buttons & 1)) {
      this.endResize(true);
      return;
    }
    if (event.clientX === drag.startX && !drag.moved) return;
    drag.moved = true;
    drag.pendingWidth = drag.startWidth + event.clientX - drag.startX;
    if (this.dragFrame === undefined)
      this.dragFrame = this.host.window.requestAnimationFrame(() => {
        this.dragFrame = undefined;
        this.flushResize();
      });
  };

  private readonly finishResize = (event: PointerEvent): void => {
    if (this.drag?.pointerId !== event.pointerId) return;
    this.endResize(event.type !== "pointercancel");
  };

  private endResize(persist: boolean): void {
    const drag = this.drag;
    if (!drag) return;
    if (this.dragFrame !== undefined) {
      this.host.window.cancelAnimationFrame(this.dragFrame);
      this.dragFrame = undefined;
    }
    if (persist) this.flushResize();
    this.drag = undefined;
    this.layout.style.userSelect = this.previousUserSelect;
    this.updateSplitterAppearance();
    try {
      if (this.splitter.hasPointerCapture(drag.pointerId))
        this.splitter.releasePointerCapture(drag.pointerId);
    } catch (error) {
      Zotero.logError(error as Error);
    }
    if (persist && drag.moved && !drag.preview) {
      this.collapsed = false;
      this.applySidebarWidth(this.sidebarWidth, true);
    } else {
      this.sidebarWidth = drag.expandedWidth;
      this.preferredRatio = drag.ratio;
      this.collapsed = persist && drag.moved ? drag.preview : drag.collapsed;
      if (!this.disposed) this.relayout();
      else this.presentSidebar(this.collapsed);
    }
  }

  private flushResize(): void {
    const drag = this.drag;
    if (!drag || drag.pendingWidth === undefined) return;
    const width = drag.pendingWidth;
    drag.pendingWidth = undefined;
    drag.preview = drag.preview
      ? width < CITATION_CENTER_EXPAND_PREVIEW_WIDTH
      : width <= CITATION_CENTER_COLLAPSE_PREVIEW_WIDTH;
    this.applySidebarWidth(width);
  }

  private readonly cancelResize = (event: KeyboardEvent): void => {
    if (!this.drag || event.key !== "Escape") return;
    this.endResize(false);
    event.preventDefault();
    event.stopPropagation();
  };

  private keyboardResize(width: number): void {
    if (width <= CITATION_CENTER_COLLAPSE_PREVIEW_WIDTH) {
      this.collapsed = true;
      this.relayout();
    } else {
      this.collapsed = false;
      this.applySidebarWidth(width, true);
    }
  }

  private readonly keyDown = (event: KeyboardEvent): void => {
    if (this.drag) return;
    if (this.collapsed && event.key === "ArrowLeft") {
      event.preventDefault();
      return;
    }
    if (this.collapsed && event.key === "ArrowRight") {
      this.toggleSidebar();
      event.preventDefault();
      return;
    }
    const step = event.shiftKey ? 48 : 16;
    if (event.key === "ArrowLeft")
      this.keyboardResize(this.sidebarWidth - step);
    else if (event.key === "ArrowRight")
      this.keyboardResize(this.sidebarWidth + step);
    else if (event.key === "Home") this.keyboardResize(0);
    else if (event.key === "End") this.keyboardResize(this.maximumWidth());
    else return;
    event.preventDefault();
  };

  private readonly resetWidth = (): void => {
    this.endResize(false);
    this.collapsed = false;
    this.preferredRatio = undefined;
    try {
      if (this.host.persistPreference) {
        clearPref("citationCenterSidebarWidth");
        clearPref("citationCenterSidebarRatio");
      }
    } catch (error) {
      Zotero.logError(error as Error);
    }
    this.relayout();
  };

  private readonly pointerEnter = (): void => {
    this.splitterHovered = true;
    this.updateSplitterAppearance();
  };

  private readonly pointerLeave = (): void => {
    this.splitterHovered = false;
    this.updateSplitterAppearance();
  };
}

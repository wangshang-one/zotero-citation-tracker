import { clearPref, getPref, setPref } from "../utils/prefs";
import { observeNativeTypography } from "./nativeTypography";
import {
  CITATION_CENTER_MIN_WIDTH,
  CITATION_CENTER_DETAIL_MIN_WIDTH,
  CITATION_CENTER_SIDEBAR_MIN_WIDTH,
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
  /** A separate split with its own floor and no Center preference. */
  readonly picker?: { floor: number; ratio: number };
  readonly document: Document;
  /** While the Map fills the window the columns give way to it. */
  isMapFullscreen(): boolean;
  /** A layout observer can move a layer after its size was measured. */
  updateDetailGround(): void;
}

interface SidebarDrag {
  pointerId: number;
  startX: number;
  startWidth: number;
  ratio: number | undefined;
  pendingWidth?: number;
  moved: boolean;
}

/**
 * The Zotero Craft window's two-pane geometry: the split between the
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
  /** What the head of the list needs to show every word, measured last. */
  private headWidth = 0;
  private drag?: SidebarDrag;
  private dragFrame?: number;
  private previousUserSelect = "";
  private splitterHovered = false;
  private disposed = false;
  private resizeObserver?: ResizeObserver;
  private footObserver?: ResizeObserver;
  private headObserver?: ResizeObserver;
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
      // The stylesheet lifts the legend of the Map above its footer.
      const foot = layout.querySelector<HTMLElement>(
        "#citation-center-map-footer",
      );
      if (foot) {
        this.footObserver = new Observer(() => {
          layout.style.setProperty(
            "--cc-map-foot",
            `${foot.getBoundingClientRect().height}px`,
          );
          host.updateDetailGround();
        });
        this.footObserver.observe(foot);
      }
      // Enlarged type can give the head of the list more lines; the toolbar
      // beside it is as high, so that the rules under both stay one line.
      const head = layout.querySelector<HTMLElement>(".cc-sidebar-header");
      if (head) {
        this.headObserver = new Observer(() => {
          if (host.isMapFullscreen()) return;
          layout.style.setProperty(
            "--cc-head-height",
            `${head.getBoundingClientRect().height}px`,
          );
          host.updateDetailGround();
        });
        this.headObserver.observe(head);
      }
    }
    // Convert the old pixel preference once, using the loaded content
    // width rather than the outer window width (which includes its frame).
    const legacyWidth = getPref("citationCenterSidebarWidth");
    if (
      !host.picker &&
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
    this.headWidth = this.measureHead();
    if (this.host.picker) {
      this.applySidebarWidth(
        this.layout.clientWidth *
          (this.preferredRatio ?? this.host.picker.ratio),
      );
      return;
    }
    this.applySidebarWidth(
      this.preferredRatio === undefined
        ? defaultCitationCenterSidebarWidth(
            this.layout.clientWidth,
            this.headWidth,
          )
        : citationCenterSidebarWidthFromRatio(
            this.preferredRatio,
            this.layout.clientWidth,
          ),
    );
  };

  /**
   * Fits the pane to its head again when a render changed a count there: the
   * adaptive width grows with it, a width of the user stays and the head
   * shows what has room.
   */
  ensureSidebarFits(): void {
    if (this.disposed || this.host.isMapFullscreen() || this.drag) return;
    const headWidth = this.measureHead();
    if (headWidth === this.headWidth) return;
    this.headWidth = headWidth;
    this.applySidebarWidth(
      this.preferredRatio === undefined
        ? Math.max(this.sidebarWidth, headWidth)
        : this.sidebarWidth,
    );
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopTypography();
    this.endResize(false);
    this.resizeObserver?.disconnect();
    this.footObserver?.disconnect();
    this.headObserver?.disconnect();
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
    const picker = this.host.picker;
    return picker
      ? Math.max(
          picker.floor,
          this.layout.clientWidth -
            CITATION_CENTER_DETAIL_MIN_WIDTH -
            CITATION_CENTER_SPLITTER_WIDTH,
        )
      : maximumCitationCenterSidebarWidth(this.layout.clientWidth);
  }

  /** The natural width of the head with every word in it. It is not measured
   * while the divider moves, where each reading would force a layout. */
  private measureHead(): number {
    const header =
      this.host.document.querySelector<HTMLElement>(".cc-sidebar-header");
    if (!header || this.host.isMapFullscreen()) return this.headWidth;
    const narrow = header.hasAttribute("data-narrow");
    header.removeAttribute("data-narrow");
    const style = this.host.window.getComputedStyle(header)!;
    const parts = [...header.children];
    const natural = parts.reduce(
      (width, part) => width + part.getBoundingClientRect().width,
      (parseFloat(style.columnGap) || 0) * (parts.length - 1) +
        (parseFloat(style.paddingLeft) || 0) +
        (parseFloat(style.paddingRight) || 0),
    );
    header.toggleAttribute("data-narrow", narrow);
    return Math.ceil(natural);
  }

  private applySidebarWidth(width: number, persist = false): void {
    const fullscreen = this.host.isMapFullscreen();
    // Finish geometry reads before writing the grid. Reading the header
    // again after each write forces layout during every divider movement.
    const layoutWidth = this.layout.clientWidth;
    const picker = this.host.picker;
    this.sidebarWidth = picker
      ? Math.max(picker.floor, Math.min(this.maximumWidth(), Math.round(width)))
      : clampCitationCenterSidebarWidth(width, layoutWidth);
    this.layout.style.gridTemplateColumns = fullscreen
      ? "0px 0px minmax(0, 1fr)"
      : `${this.sidebarWidth}px ${CITATION_CENTER_SPLITTER_WIDTH}px minmax(0, 1fr)`;
    this.layout.style.minWidth = `${
      picker
        ? picker.floor +
          CITATION_CENTER_DETAIL_MIN_WIDTH +
          CITATION_CENTER_SPLITTER_WIDTH
        : fullscreen
          ? CITATION_CENTER_DETAIL_MIN_WIDTH
          : CITATION_CENTER_MIN_WIDTH
    }px`;
    this.host.document
      .querySelector(".cc-sidebar-header")
      ?.toggleAttribute("data-narrow", this.sidebarWidth < this.headWidth);
    this.splitter.setAttribute(
      "aria-valuemin",
      String(picker?.floor ?? CITATION_CENTER_SIDEBAR_MIN_WIDTH),
    );
    this.splitter.setAttribute("aria-valuenow", String(this.sidebarWidth));
    this.splitter.setAttribute("aria-valuemax", String(this.maximumWidth()));
    if (persist && picker) {
      this.preferredRatio = this.sidebarWidth / layoutWidth;
      return;
    }
    if (persist) {
      this.preferredRatio = citationCenterRatioFromSidebarWidth(
        this.sidebarWidth,
        layoutWidth,
      );
      try {
        setPref("citationCenterSidebarRatio", String(this.preferredRatio));
        clearPref("citationCenterSidebarWidth");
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
      startWidth: this.sidebarWidth,
      ratio: this.preferredRatio,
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
    if (persist && drag.moved) {
      this.headWidth = this.measureHead();
      this.applySidebarWidth(this.sidebarWidth, true);
    } else {
      this.sidebarWidth = drag.startWidth;
      this.preferredRatio = drag.ratio;
      if (!this.disposed) this.relayout();
    }
  }

  private flushResize(): void {
    const drag = this.drag;
    if (!drag || drag.pendingWidth === undefined) return;
    const width = drag.pendingWidth;
    drag.pendingWidth = undefined;
    this.applySidebarWidth(width);
  }

  private readonly cancelResize = (event: KeyboardEvent): void => {
    if (!this.drag || event.key !== "Escape") return;
    this.endResize(false);
    event.preventDefault();
    event.stopPropagation();
  };

  private readonly keyDown = (event: KeyboardEvent): void => {
    if (this.drag) return;
    const step = event.shiftKey ? 48 : 16;
    if (event.key === "ArrowLeft")
      this.applySidebarWidth(this.sidebarWidth - step, true);
    else if (event.key === "ArrowRight")
      this.applySidebarWidth(this.sidebarWidth + step, true);
    else if (event.key === "Home")
      this.applySidebarWidth(
        this.host.picker?.floor ?? CITATION_CENTER_SIDEBAR_MIN_WIDTH,
        true,
      );
    else if (event.key === "End")
      this.applySidebarWidth(this.maximumWidth(), true);
    else return;
    event.preventDefault();
  };

  private readonly resetWidth = (): void => {
    this.endResize(false);
    this.preferredRatio = undefined;
    if (this.host.picker) {
      this.relayout();
      return;
    }
    try {
      clearPref("citationCenterSidebarWidth");
      clearPref("citationCenterSidebarRatio");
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

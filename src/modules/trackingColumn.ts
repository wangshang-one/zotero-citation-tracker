import { config } from "../../package.json";
import { getCitationCheckDiagnostic } from "./citationCheckDiagnostics";
import { getCitationStatusForItem } from "./citationState";
import {
  trackerPaperMonitored as isPaperEffectivelyMonitored,
  trackerSummaryState,
  registerUnreadView,
} from "./trackerStoreAccess";
import { getString, shownTime } from "../utils/locale";
import type { CitationUiChangeTarget } from "./citationUiInvalidation";
import {
  refreshMonitoringIndicators,
  refreshMonitoringItemIDs,
} from "./monitoringRefresh";
import {
  citationCoverageDoiChanged,
  citationCoverageUnavailableMessage,
  citationOtherWorkShortMessage,
  getCitationAvailability,
} from "./citationCoverageState";
import {
  CITATION_UNAVAILABLE_SLASH,
  citationStatusColors,
  formatCitationStatusTooltip,
} from "./citationPresentation";

const DATA_KEY = "citation-status-v2";
const VALUE_SEPARATOR = "\u001f";
const TRACKING_COLUMN_STYLE_ID = "zotero-craft-status-column-style";
/** One turn of the arrows of a paper that is being checked. */
export const CHECKING_TURN_MS = 1400;

/** The head of the column: the eye of Zotero, for what is monitored. */
export const COLUMN_SIGN = "chrome://zotero/skin/16/universal/view.svg";

/** In the first column Zotero puts what a cell holds into an element of its own. */
export const TRACKING_COLUMN_STYLE = `
${citationStatusColors('[data-zotero-craft-column="true"]')}

/* As the paper clip at the head of the attachments. */
.virtualized-table-header .icon-bg[style*="${COLUMN_SIGN}"] {
  -moz-context-properties: fill;
  fill: var(--fill-secondary);
}

.row.selected [data-zotero-craft-column="true"],
.row[aria-selected="true"] [data-zotero-craft-column="true"] {
  color: inherit !important;
  opacity: 1 !important;
}

@media (forced-colors: active) {
  [data-zotero-craft-column="true"] {
    color: CanvasText !important;
    opacity: 1 !important;
  }
  .row.selected [data-zotero-craft-column="true"],
  .row[aria-selected="true"] [data-zotero-craft-column="true"] {
    color: inherit !important;
  }
}

[data-zotero-craft-column="true"][data-citation-status="unavailable"] svg {
  opacity: 0;
  transition: opacity 100ms ease-out;
}

[data-zotero-craft-column="true"][data-citation-status="unavailable"]:hover svg {
  opacity: 0.72;
}

@keyframes zotero-craft-status-spin {
  to { transform: rotate(360deg); }
}

[data-citation-status="checking"] svg > g {
  transform-box: view-box;
  transform-origin: 50% 50%;
  animation: zotero-craft-status-spin ${CHECKING_TURN_MS}ms linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  [data-citation-status="checking"] svg > g {
    animation: none;
  }
  [data-zotero-craft-column="true"][data-citation-status="unavailable"] svg {
    transition: none;
  }
}
`;

export interface CitationStatusCellData {
  kind:
    | "hidden"
    | "unread"
    | "current"
    | "checking"
    | "failed"
    | "unavailable"
    | "not-checked"
    /** Tracker store: the unread state cannot be read now (design R1). */
    | "store-unavailable";
  label: string;
  tooltip: string;
  sortKey: string;
}

/** The column's unread view (design R1): one count per paper, from its
 * summary. */
export const trackingColumnUnreadView = registerUnreadView({
  id: "column",
  fields: [{ id: "unread-count", kind: "count", inputs: ["summary"] }],
  filters: [],
});

let registeredDataKey: string | undefined;

function paddedInverse(value: number): string {
  return String(Math.max(0, 999_999 - value)).padStart(6, "0");
}

/** The status of a paper without texts, which is what Zotero sorts by. */
interface RawCitationStatus {
  kind: CitationStatusCellData["kind"];
  sortKey: string;
  /** Unread: the count. Unavailable: the reason. Failed: the kind of error.
   * Not checked: why the stored citations do not count, if there are any.
   * Current: the time of the last check. */
  detail?: string;
}

export function citationStatusData(item: Zotero.Item): CitationStatusCellData {
  return localizedStatus(rawStatus(item));
}

function rawStatus(item: Zotero.Item): RawCitationStatus {
  if (!item.isRegularItem()) return { kind: "hidden", sortKey: "9" };
  const monitored = isPaperEffectivelyMonitored(item);
  if (!monitored) return { kind: "hidden", sortKey: "9" };
  const diagnostic = getCitationCheckDiagnostic({
    libraryID: item.libraryID,
    key: item.key,
  });
  // A running check is known whatever the store can say.
  if (diagnostic?.lastStatus === "running")
    return { kind: "checking", sortKey: "1" };
  // Which papers are monitored is not known yet: no paper has a value.
  if (monitored === "unknown")
    return { kind: "store-unavailable", sortKey: "8" };
  // Monitoring and counts both come from the summaries. While the store writes,
  // each paper keeps its value without a mark: the only arrow in the column is
  // that of a paper being checked. Without a read there is no value to keep.
  if (trackerSummaryState(item).availability === "unavailable")
    return { kind: "store-unavailable", sortKey: "8" };
  return projectedStatus(item, diagnostic);
}

/** Whether the column shows a paper as failed once no check of it runs. */
export function showsFailedCheck(
  item: Zotero.Item,
  diagnostic: ReturnType<typeof getCitationCheckDiagnostic>,
): boolean {
  return projectedStatus(item, diagnostic).kind === "failed";
}

function projectedStatus(
  item: Zotero.Item,
  diagnostic: ReturnType<typeof getCitationCheckDiagnostic>,
): RawCitationStatus {
  const status = getCitationStatusForItem(item);
  const availability = getCitationAvailability(item);

  if (availability.kind === "other-work")
    return { kind: "not-checked", sortKey: "4", detail: "other-work" };
  if (
    availability.kind === "unsupported" ||
    availability.kind === "missing-doi" ||
    availability.kind === "invalid-doi" ||
    availability.kind === "not-found"
  ) {
    return {
      kind: "unavailable",
      sortKey: "3",
      detail:
        availability.kind === "not-found"
          ? "openalex-not-found"
          : availability.reason,
    };
  }
  if (diagnostic?.lastStatus === "failed")
    return { kind: "failed", sortKey: "2", detail: diagnostic.lastErrorKind };
  if (!status) return { kind: "not-checked", sortKey: "4" };
  // As in the window: what is stored belongs to the work of the former DOI.
  if (availability.kind !== "available")
    return {
      kind: "not-checked",
      sortKey: "4",
      detail: citationCoverageDoiChanged(item)
        ? "doi-changed"
        : "not-confirmed",
    };
  if (status.unreadCount > 0) {
    return {
      kind: "unread",
      sortKey: `0-${paddedInverse(status.unreadCount)}`,
      detail: String(status.unreadCount),
    };
  }
  return { kind: "current", sortKey: "5", detail: status.lastCheckedAt };
}

function localizedStatus(raw: RawCitationStatus): CitationStatusCellData {
  const { kind, sortKey, detail = "" } = raw;
  return {
    kind,
    label: kind === "unread" ? (Number(detail) > 99 ? "99+" : detail) : "",
    tooltip: statusTooltip(kind, detail),
    sortKey,
  };
}

function statusTooltip(
  kind: CitationStatusCellData["kind"],
  detail: string,
): string {
  switch (kind) {
    case "store-unavailable":
      return getString("unread-state-unavailable");
    case "checking":
      return getString("tracking-status-checking");
    case "unavailable":
      return citationCoverageUnavailableMessage(
        detail as Parameters<typeof citationCoverageUnavailableMessage>[0],
      );
    case "failed":
      return getString(
        detail === "authentication"
          ? "tracking-status-failed-authentication"
          : detail === "rate-limit"
            ? "tracking-status-failed-rate-limit"
            : detail === "network"
              ? "tracking-status-failed-network"
              : "tracking-status-failed-action",
      );
    case "not-checked":
      if (detail === "other-work") return citationOtherWorkShortMessage();
      return getString(
        detail === "doi-changed" || detail === "not-confirmed"
          ? `citation-coverage-${detail}`
          : "tracking-status-not-checked-action",
      );
    case "unread":
      return getString("tracking-tooltip-unread", {
        args: { unread: Number(detail) },
      });
    case "current":
      return getString("tracking-tooltip-current", {
        args: { time: shownTime(detail) },
      });
    default:
      return "";
  }
}

function serializeCell(raw: RawCitationStatus): string {
  return [raw.sortKey, raw.kind, raw.detail ?? ""].join(VALUE_SEPARATOR);
}

/** The texts of a cell are made here, for the cells that are drawn. */
export function parseCitationStatusCell(
  value: unknown,
): CitationStatusCellData {
  if (typeof value !== "string" || !value)
    return localizedStatus({ kind: "hidden", sortKey: "9" });
  const [sortKey = "9", kind = "hidden", detail] = value.split(VALUE_SEPARATOR);
  return localizedStatus({
    sortKey,
    kind: kind as CitationStatusCellData["kind"],
    detail,
  });
}

function svgIcon(
  doc: Document,
  kind: Exclude<CitationStatusCellData["kind"], "hidden">,
): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(namespace, "svg") as unknown as SVGSVGElement;
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.style.width = "1.15em";
  svg.style.height = "1.15em";
  svg.setAttribute("aria-hidden", "true");
  svg.style.flex = "0 0 auto";
  svg.style.fill = "none";
  svg.style.stroke = "currentColor";
  svg.style.strokeWidth = "2";
  svg.style.strokeLinecap = "round";
  svg.style.strokeLinejoin = "round";

  const artwork = doc.createElementNS(namespace, "g") as unknown as SVGGElement;
  svg.append(artwork);
  const path = (data: string) => {
    const element = doc.createElementNS(namespace, "path");
    element.setAttribute("d", data);
    artwork.append(element);
    return element;
  };

  const ring = () => {
    const circle = doc.createElementNS(namespace, "circle");
    circle.setAttribute("cx", "10");
    circle.setAttribute("cy", "10");
    circle.setAttribute("r", "7");
    artwork.append(circle);
  };

  // Source-owned geometry keeps the status family coherent across Zotero versions.
  if (kind === "unread" || kind === "current" || kind === "not-checked") {
    // A bell, between the top of the capitals and the base line of the row:
    // filled with new citations, a thin outline without. Before the first check
    // it sleeps, with a z where the number stands.
    const bell = path(
      "M4 13.5h12c-1.4-1.3-1.8-2.8-1.8-5.7a4.2 4.2 0 0 0-8.4 0c0 2.9-.4 4.4-1.8 5.7z",
    );
    if (kind === "unread") bell.setAttribute("fill", "currentColor");
    else svg.style.strokeWidth = "1.5";
    path("M8.4 16.6a1.7 1.7 0 0 0 3.2 0");
    if (kind === "not-checked") {
      svg.style.overflow = "visible";
      path("M20.5 1.5h4.6l-4.6 5.6h4.6");
    }
  } else if (kind === "checking") {
    svg.style.strokeWidth = "1.6";
    path("M4 8.5a6.3 6.3 0 0 1 11-2.7l1 1.2");
    path("M16 3.5v3.5h-3.5");
    path("M16 11.5a6.3 6.3 0 0 1-11 2.7l-1-1.2");
    path("M4 16.5v-3.5h3.5");
    // The list draws its cells anew during a check: the arrows stand where the
    // clock has them, so new ones go on where the old ones were.
    artwork.style.animationDelay = `${-(Date.now() % CHECKING_TURN_MS)}ms`;
  } else if (kind === "failed") {
    svg.style.strokeWidth = "1.6";
    ring();
    path("M10 6.5v4.2");
    path("M10 13.6h.01");
  } else if (kind === "unavailable") {
    // The mark of OpenAlex, its shape unaltered, with a question mark where the
    // number of a bell stands: the paper is not found there.
    svg.style.strokeWidth = "1.6";
    svg.style.overflow = "visible";
    const mark = doc.createElementNS(
      namespace,
      "image",
    ) as unknown as SVGImageElement;
    mark.setAttribute(
      "href",
      `chrome://${config.addonRef}/content/icons/openalex.svg`,
    );
    mark.setAttribute("width", "20");
    mark.setAttribute("height", "20");
    mark.style.setProperty("-moz-context-properties", "fill");
    mark.style.fill = "currentColor";
    artwork.append(mark);
    path("M19.6 2.4a2.3 2.3 0 1 1 3.5 2c-.8.5-1.2.9-1.2 1.8");
    path("M21.9 8.8h.01");
  } else {
    svg.style.strokeWidth = "1.6";
    ring();
    path(CITATION_UNAVAILABLE_SLASH.svgPath);
  }

  return svg;
}

export function renderStatusCell(
  doc: Document,
  data: CitationStatusCellData,
): HTMLElement {
  const cell = doc.createElement("span");
  cell.style.display = "flex";
  cell.style.alignItems = "center";
  cell.style.justifyContent = "center";
  cell.style.width = "100%";
  cell.style.height = "100%";
  cell.style.overflow = "hidden";
  cell.dataset.zoteroCraftColumn = "true";
  cell.title = formatCitationStatusTooltip(data.tooltip);
  cell.setAttribute("aria-label", data.tooltip);

  if (data.kind === "hidden") return cell;
  cell.dataset.citationStatus = data.kind;
  if (data.kind === "store-unavailable") {
    cell.style.color = "var(--citation-status-unavailable)";
    cell.append(unavailableMarker(doc));
    return cell;
  }
  if (["unread", "checking", "failed"].includes(data.kind))
    cell.style.color = `var(--citation-status-${data.kind})`;
  if (data.kind === "current" || data.kind === "not-checked") {
    cell.style.opacity = "0.72";
  }
  if (data.kind === "unread") {
    const html = "http://www.w3.org/1999/xhtml";
    // The bell stands in the middle, like the other signs, with its number
    // raised at its right, also in a right-to-left list. Both sides share the
    // room; where the number needs more than its half, in a large font, the bell
    // moves aside, and in a narrow column it is smaller: the number is never cut.
    const content = doc.createElementNS(html, "span") as HTMLElement;
    content.style.display = "flex";
    content.style.alignItems = "center";
    content.style.width = "100%";
    content.style.direction = "ltr";
    const bell = svgIcon(doc, "unread");
    bell.style.flex = "0 1 auto";
    bell.style.minWidth = "10px";
    const side = doc.createElementNS(html, "span") as HTMLElement;
    side.style.flex = "1 1 0";
    const number = doc.createElementNS(html, "span") as HTMLElement;
    number.textContent = data.label;
    number.setAttribute("aria-hidden", "true");
    number.style.font = "inherit";
    number.style.fontSize = "0.8em";
    number.style.fontWeight = "600";
    number.style.lineHeight = "1";
    number.style.whiteSpace = "nowrap";
    number.style.flex = "1 1 0";
    number.style.minWidth = "max-content";
    number.style.position = "relative";
    number.style.top = "-0.5em";
    number.style.unicodeBidi = "isolate";
    content.append(side, bell, number);
    cell.append(content);
  } else {
    cell.append(svgIcon(doc, data.kind));
  }

  return cell;
}

/** Tracker store: the unread state cannot be read now. */
function unavailableMarker(doc: Document): HTMLElement {
  const marker = doc.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "span",
  ) as HTMLElement;
  marker.setAttribute("data-unread-marker", "");
  marker.setAttribute("aria-hidden", "true");
  marker.style.display = "inline-flex";
  marker.style.flex = "0 0 auto";
  marker.append(svgIcon(doc, "store-unavailable"));
  return marker;
}

function registerNativeTrackingColumn(): string | false {
  return Zotero.ItemTreeManager.registerColumn({
    dataKey: DATA_KEY,
    // Seen only under the pointer and in Zotero's menu of columns.
    label: getString("tracking-column-label"),
    iconPath: COLUMN_SIGN,
    pluginID: addon.data.config.addonID,
    enabledTreeIDs: ["main"],
    // Without it Zotero hides a column that it does not know yet when the list is
    // there before the column. What the user chose in its menu goes before this.
    defaultIn: ["default"],
    // Where columns shrink with the list, Zotero gives the cell of a sign in the
    // head another width than the cells below, and the sign stands beside theirs.
    staticWidth: true,
    width: "60",
    minWidth: 58,
    showInColumnPicker: true,
    dataProvider: (item) => serializeCell(rawStatus(item)),
    renderCell: (_index, value, column, _isFirstColumn, doc) => {
      const cell = renderStatusCell(doc, parseCitationStatusCell(value));
      cell.className = `cell ${column.className}`;
      return cell;
    },
    zoteroPersist: ["width", "hidden", "sortDirection"],
  });
}

export function registerTrackingColumn(): boolean {
  if (registeredDataKey) return true;
  const dataKey = registerNativeTrackingColumn();
  if (!dataKey) return false;
  registeredDataKey = dataKey;
  return true;
}

export function registerTrackingColumnStyles(window: Window): void {
  const document = window.document;
  if (document.getElementById(TRACKING_COLUMN_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = TRACKING_COLUMN_STYLE_ID;
  style.textContent = TRACKING_COLUMN_STYLE;
  const container = document.head || document.documentElement;
  if (container) container.append(style);
}

export function unregisterTrackingColumnStyles(window: Window): void {
  window.document.getElementById(TRACKING_COLUMN_STYLE_ID)?.remove();
}

export function refreshTrackingColumn(): void {
  if (!registeredDataKey) return;

  // Every write of the store is reported here, up to three times.
  // `refreshColumns` rebuilds the whole native item list for each; the rows
  // only need their cells drawn again.
  void refreshMonitoringIndicators().catch((error: unknown) => {
    Zotero.logError(error as Error);
    Zotero.ItemTreeManager.refreshColumns();
  });
}

export async function refreshTrackingColumnTargets(
  targets: readonly CitationUiChangeTarget[],
): Promise<void> {
  if (!registeredDataKey || !targets.length) return;
  try {
    const itemIDs = targets.flatMap((target) => {
      const item = Zotero.Items.getByLibraryAndKey(
        target.libraryID,
        target.key,
      );
      return item ? [item.id] : [];
    });
    await refreshMonitoringItemIDs(itemIDs);
  } catch (error) {
    Zotero.logError(error as Error);
    refreshTrackingColumn();
  }
}

export function unregisterTrackingColumn(): void {
  if (registeredDataKey)
    Zotero.ItemTreeManager.unregisterColumn(registeredDataKey);
  registeredDataKey = undefined;
}

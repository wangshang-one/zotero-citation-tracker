import { getCitationCheckDiagnostic } from "./citationCheckDiagnostics";
import { getCitationStatusForItem } from "./citationState";
import {
  trackerPaperMonitored as isPaperEffectivelyMonitored,
  trackerSummaryState,
  trackerStoreEnabled,
  registerUnreadView,
} from "./trackerStoreAccess";
import { getString } from "../utils/locale";
import type { CitationUiChangeTarget } from "./citationUiInvalidation";
import {
  refreshMonitoringIndicators,
  refreshMonitoringItemIDs,
} from "./monitoringRefresh";
import {
  citationCoverageUnavailableMessage,
  getCitationAvailability,
} from "./citationCoverageState";
import {
  CITATION_UNAVAILABLE_SLASH,
  formatCitationStatusTooltip,
} from "./citationPresentation";

const DATA_KEY = "citation-status-v2";
const VALUE_SEPARATOR = "\u001f";
const TRACKING_COLUMN_STYLE_ID = "citation-tracker-status-column-style";

export const TRACKING_COLUMN_STYLE = `
.row.selected [data-citation-tracker-column="true"],
.row[aria-selected="true"] [data-citation-tracker-column="true"] {
  color: inherit !important;
  opacity: 1 !important;
}

@media (forced-colors: active) {
  [data-citation-tracker-column="true"] {
    color: CanvasText !important;
    opacity: 1 !important;
  }
  .row.selected [data-citation-tracker-column="true"],
  .row[aria-selected="true"] [data-citation-tracker-column="true"] {
    color: inherit !important;
  }
}

[data-citation-tracker-column="true"][data-citation-status="unavailable"] > svg {
  opacity: 0;
  transition: opacity 100ms ease-out;
}

[data-citation-tracker-column="true"][data-citation-status="unavailable"]:hover > svg {
  opacity: 0.72;
}

@keyframes citation-tracker-status-spin {
  to { transform: rotate(360deg); }
}

[data-citation-status="checking"] > svg > g {
  transform-box: view-box;
  transform-origin: 50% 50%;
  animation: citation-tracker-status-spin 1.4s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  [data-citation-status="checking"] > svg > g {
    animation: none;
  }
  [data-citation-tracker-column="true"][data-citation-status="unavailable"] > svg {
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
  /** Tracker store: the values are retained while a write is pending. */
  updating?: boolean;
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
   * Current: the time of the last check. */
  detail?: string;
  updating?: boolean;
}

export function citationStatusData(item: Zotero.Item): CitationStatusCellData {
  return localizedStatus(rawStatus(item));
}

function rawStatus(item: Zotero.Item): RawCitationStatus {
  if (!item.isRegularItem()) return { kind: "hidden", sortKey: "9" };
  const monitored = isPaperEffectivelyMonitored(item);
  // Which papers are monitored is not known yet: no paper has a value.
  if (monitored === "unknown")
    return { kind: "store-unavailable", sortKey: "8" };
  if (trackerStoreEnabled()) {
    // Monitoring and counts both come from the summaries: without a current
    // read, every paper shows the unavailable marker instead of a value.
    const { availability } = trackerSummaryState(item);
    if (availability === "unavailable")
      return { kind: "store-unavailable", sortKey: "8" };
    const raw = projectedStatus(item, monitored);
    return availability === "updating" && raw.kind !== "hidden"
      ? { ...raw, updating: true }
      : raw;
  }
  return projectedStatus(item, monitored);
}

function projectedStatus(
  item: Zotero.Item,
  monitored: boolean,
): RawCitationStatus {
  if (!monitored) return { kind: "hidden", sortKey: "9" };

  const target = { libraryID: item.libraryID, key: item.key };
  const diagnostic = getCitationCheckDiagnostic(target);
  const status = getCitationStatusForItem(item);
  const availability = getCitationAvailability(item);

  if (diagnostic?.lastStatus === "running")
    return { kind: "checking", sortKey: "1" };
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
  const { kind, sortKey, detail = "", updating } = raw;
  return {
    kind,
    label: kind === "unread" ? (Number(detail) > 99 ? "99+" : detail) : "",
    tooltip: statusTooltip(kind, detail),
    sortKey,
    ...(updating ? { updating } : {}),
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
      return getString("tracking-status-not-checked-action");
    case "unread":
      return getString("tracking-tooltip-unread", {
        args: { unread: Number(detail) },
      });
    case "current":
      return getString("tracking-tooltip-current", {
        args: { time: new Date(detail).toLocaleString() },
      });
    default:
      return "";
  }
}

function serializeCell(raw: RawCitationStatus): string {
  return [
    raw.sortKey,
    raw.kind,
    raw.detail ?? "",
    raw.updating ? "updating" : "",
  ].join(VALUE_SEPARATOR);
}

/** The texts of a cell are made here, for the cells that are drawn. */
export function parseCitationStatusCell(
  value: unknown,
): CitationStatusCellData {
  if (typeof value !== "string" || !value)
    return localizedStatus({ kind: "hidden", sortKey: "9" });
  const [sortKey = "9", kind = "hidden", detail, state] =
    value.split(VALUE_SEPARATOR);
  return localizedStatus({
    sortKey,
    kind: kind as CitationStatusCellData["kind"],
    detail,
    updating: state === "updating",
  });
}

function svgIcon(
  doc: Document,
  kind: Exclude<
    CitationStatusCellData["kind"],
    "hidden" | "unread" | "store-unavailable"
  >,
): SVGSVGElement {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(namespace, "svg") as unknown as SVGSVGElement;
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.style.width = "1em";
  svg.style.height = "1em";
  svg.setAttribute("aria-hidden", "true");
  svg.style.flex = "0 0 auto";
  svg.style.fill = "none";
  svg.style.stroke = "currentColor";
  svg.style.strokeWidth = "2";
  svg.style.strokeLinecap = "round";
  svg.style.strokeLinejoin = "round";

  const artwork = doc.createElementNS(namespace, "g");
  svg.append(artwork);
  const path = (data: string) => {
    const element = doc.createElementNS(namespace, "path");
    element.setAttribute("d", data);
    artwork.append(element);
  };

  // Source-owned geometry keeps the status family coherent across Zotero versions.
  if (kind === "current") {
    path("M3 10l4.5 5L17 5");
  } else if (kind === "checking") {
    path("M16.1 6.5a7 7 0 1 0 .9 6.5");
    path("M16.1 2.5v4.5h-4.5");
  } else if (kind === "failed") {
    path("M10 3.5v8");
    path("M10 16.5h.01");
  } else if (kind === "unavailable") {
    const circle = doc.createElementNS(namespace, "circle");
    circle.setAttribute("cx", "10");
    circle.setAttribute("cy", "10");
    circle.setAttribute("r", "7");
    artwork.append(circle);
    path(CITATION_UNAVAILABLE_SLASH.svgPath);
  } else {
    path("M4 10h12");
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
  cell.style.gap = "5px";
  cell.style.width = "100%";
  cell.style.height = "100%";
  cell.style.overflow = "hidden";
  cell.dataset.citationTrackerColumn = "true";
  cell.title = formatCitationStatusTooltip(data.tooltip);
  cell.setAttribute("aria-label", data.tooltip);

  if (data.kind === "hidden") return cell;
  cell.dataset.citationStatus = data.kind;
  if (data.kind === "store-unavailable") {
    cell.append(unreadMarker(doc, "unavailable"));
    return cell;
  }
  const color =
    data.kind === "unread"
      ? "#2ea66a"
      : data.kind === "checking"
        ? "#4c8bf5"
        : data.kind === "failed"
          ? "#d28a34"
          : undefined;
  if (color) cell.style.setProperty("--citation-status-color", color);
  cell.style.color = "var(--citation-status-color, currentColor)";
  if (data.kind === "current" || data.kind === "not-checked") {
    cell.style.opacity = "0.72";
  }
  if (data.kind === "unread") {
    const number = doc.createElementNS(
      "http://www.w3.org/1999/xhtml",
      "span",
    ) as HTMLElement;
    number.textContent = data.label;
    number.setAttribute("aria-hidden", "true");
    number.style.font = "inherit";
    number.style.fontWeight = "600";
    number.style.whiteSpace = "nowrap";
    number.style.flex = "0 0 auto";
    number.style.direction = "ltr";
    number.style.unicodeBidi = "isolate";
    cell.append(number);
  } else {
    cell.append(svgIcon(doc, data.kind));
  }
  if (data.updating) cell.append(unreadMarker(doc, "checking"));

  return cell;
}

/** The visible qualification of the tracker store's unread state. */
function unreadMarker(
  doc: Document,
  kind: "unavailable" | "checking",
): HTMLElement {
  const marker = doc.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "span",
  ) as HTMLElement;
  marker.setAttribute("data-unread-marker", "");
  marker.setAttribute("aria-hidden", "true");
  marker.style.display = "inline-flex";
  marker.style.flex = "0 0 auto";
  marker.append(svgIcon(doc, kind));
  return marker;
}

function registerNativeTrackingColumn(): string | false {
  return Zotero.ItemTreeManager.registerColumn({
    dataKey: DATA_KEY,
    label: getString("tracking-column-label"),
    pluginID: addon.data.config.addonID,
    enabledTreeIDs: ["main"],
    width: "78",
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
  if (!trackerStoreEnabled()) {
    Zotero.ItemTreeManager.refreshColumns();
    return;
  }
  // Every write of the store changes the column's availability, up to three
  // times. `refreshColumns` rebuilds the whole native item list for each; the
  // rows only need their cells drawn again.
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

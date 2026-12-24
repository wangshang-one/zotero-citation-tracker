import {
  isPaperDirectlyMonitored,
  setPapersMonitored,
  type ReportPaperChange,
} from "./monitoringState";

export function isPaperMonitored(item: Zotero.Item): boolean {
  return isPaperDirectlyMonitored(item);
}

export async function monitorPapers(
  items: Zotero.Item[],
  report?: ReportPaperChange,
): Promise<number> {
  return setPapersMonitored(items, true, report);
}

export async function unmonitorPapers(
  items: Zotero.Item[],
  report?: ReportPaperChange,
): Promise<number> {
  return setPapersMonitored(items, false, report);
}

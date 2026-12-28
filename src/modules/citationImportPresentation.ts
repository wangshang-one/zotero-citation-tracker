import { getString } from "../utils/locale";
import type { addCitingWorkToDestination } from "./addToZotero";
import type { CitationDestination } from "./citationDestination";
import type { CitationImportOperation } from "./citationImportOperations";
import { uiActionErrorMessage } from "./asyncUiAction";
import { resolveZoteroCollectionLocation } from "./citationLibrary";

export type CitationImportResultMessage =
  | "add-to-zotero-existing-with-pdf"
  | "add-to-zotero-existing"
  | "add-to-zotero-added-with-pdf"
  | "add-to-zotero-added-pdf-failed"
  | "add-to-zotero-added-no-pdf";

export function citationImportResultMessage(
  result: Awaited<ReturnType<typeof addCitingWorkToDestination>>,
): CitationImportResultMessage {
  if (result.status === "existing") {
    return result.pdfStatus === "available"
      ? "add-to-zotero-existing-with-pdf"
      : "add-to-zotero-existing";
  }
  if (result.pdfStatus === "available") {
    return "add-to-zotero-added-with-pdf";
  }
  if (result.pdfStatus === "failed") {
    return "add-to-zotero-added-pdf-failed";
  }
  return "add-to-zotero-added-no-pdf";
}

export function citationImportResultLabel(
  result: Awaited<ReturnType<typeof addCitingWorkToDestination>>,
): string {
  return getString(citationImportResultMessage(result));
}

/** One destination label shared by the outcome panel and the fallback report. */
export function citationImportDestinationText(
  destination: CitationDestination,
): string {
  const library = Zotero.Libraries.get(destination.libraryID);
  const libraryName =
    (library && library.name) || String(destination.libraryID);
  if (destination.collectionID === undefined) return libraryName;
  const collection = resolveZoteroCollectionLocation(destination.collectionID);
  return `${libraryName} / ${collection?.path || destination.collectionID}`;
}

/** The finished text for one operation, without any in-progress phase. */
export function citationImportOutcomeText(
  operation: CitationImportOperation,
): string {
  const title =
    operation.work.title?.trim() ||
    operation.work.doi ||
    operation.work.id ||
    getString("result-untitled-work");
  const destination = citationImportDestinationText(operation.destination);
  const outcome = operation.result
    ? citationImportResultLabel(operation.result)
    : getString("add-to-zotero-failed");
  const detail = operation.error
    ? ` — ${typeof operation.error === "string" ? operation.error : uiActionErrorMessage(operation.error)}`
    : "";
  return `${title} → ${destination}: ${outcome}${detail}`;
}

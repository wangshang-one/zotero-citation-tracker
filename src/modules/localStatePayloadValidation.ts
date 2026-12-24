import { parseCitationCoverageState } from "./citationCoverageState";
import type { LocalStatePayload } from "./localStateFiles";
import { parseLocalMonitoringPreference } from "./localStateValidation";
import { validateCitationStateComponent } from "./itemCitationState";
import { parseSyncBundleV2 } from "./syncBundleV2";
import { parseSyncLogicalClock } from "./syncLogicalClock";
import { normalizeSyncUuid } from "./syncUuid";

export interface LocalStatePayloadSummary {
  monitoredPapers: number;
  monitoredCollections: number;
  citationSeeds: number;
  coverageRecords: number;
  canonicalTargets: number;
  canonicalPapers: number;
  canonicalWorks: number;
  documentId: string | null;
  observedSequence: number;
  canonicalMaximumSequence: number;
}

export class LocalStatePayloadValidationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LocalStatePayloadValidationError";
  }
}

function validDocumentId(content: string): string | null {
  if (!content) return null;
  const normalized = normalizeSyncUuid(content);
  if (!normalized || normalized !== content) {
    throw new LocalStatePayloadValidationError(
      "The local synchronization document ID is invalid.",
    );
  }
  return normalized;
}

export function validateLocalStatePayload(
  payload: LocalStatePayload,
): LocalStatePayloadSummary {
  try {
    const papers = parseLocalMonitoringPreference(
      payload.monitoredPapers,
      "papers",
    );
    const collections = parseLocalMonitoringPreference(
      payload.monitoredCollections,
      "collections",
    );
    const citationSeeds = validateCitationStateComponent(payload.citationState);
    const coverageState = parseCitationCoverageState(
      payload.citationCoverageState,
    );
    const documentId = validDocumentId(payload.syncDocumentId);
    const clock = parseSyncLogicalClock(payload.syncLogicalClockState);
    if (!payload.syncCanonicalState) {
      return {
        monitoredPapers: papers.length,
        monitoredCollections: collections.length,
        citationSeeds,
        coverageRecords: Object.keys(coverageState.entries).length,
        canonicalTargets: 0,
        canonicalPapers: 0,
        canonicalWorks: 0,
        documentId,
        observedSequence: clock.observedSequence,
        canonicalMaximumSequence: 0,
      };
    }

    const bundle = parseSyncBundleV2(payload.syncCanonicalState);
    if (!documentId || documentId !== bundle.document.documentId) {
      throw new LocalStatePayloadValidationError(
        "The local synchronization document ID does not match canonical state.",
      );
    }
    if (clock.observedSequence < bundle.document.maxSequence) {
      throw new LocalStatePayloadValidationError(
        "The local logical clock is behind canonical state.",
      );
    }
    return {
      monitoredPapers: papers.length,
      monitoredCollections: collections.length,
      citationSeeds,
      coverageRecords: Object.keys(coverageState.entries).length,
      canonicalTargets: Object.keys(bundle.document.targets).length,
      canonicalPapers: Object.keys(bundle.document.citationManifests).length,
      canonicalWorks: Object.values(bundle.chunks).reduce(
        (total, chunk) => total + Object.keys(chunk.works).length,
        0,
      ),
      documentId,
      observedSequence: clock.observedSequence,
      canonicalMaximumSequence: bundle.document.maxSequence,
    };
  } catch (error) {
    if (error instanceof LocalStatePayloadValidationError) throw error;
    throw new LocalStatePayloadValidationError(
      "The local state payload failed strict validation.",
      { cause: error },
    );
  }
}

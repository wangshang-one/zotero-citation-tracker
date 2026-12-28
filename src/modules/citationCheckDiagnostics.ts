import { getPref, setPref } from "../utils/prefs";
import {
  classifyOpenAlexError,
  isOpenAlexRequestCancelled,
  type OpenAlexErrorKind,
} from "./openalex";
import { notifyCitationUiChanged } from "./citationUiInvalidation";

const MAX_CITATION_CHECK_DIAGNOSTICS = 256;

export type CitationCheckAttemptStatus =
  "running" | "success" | "failed" | "cancelled";

export interface CitationCheckDiagnosticTarget {
  libraryID: number;
  key: string;
}

export interface CitationCheckDiagnosticEntry extends CitationCheckDiagnosticTarget {
  lastAttemptedAt: string;
  lastCompletedAt?: string;
  lastStatus: CitationCheckAttemptStatus;
  lastFailureAt?: string;
  lastErrorKind?: OpenAlexErrorKind;
  lastErrorStatus?: number;
  lastCancelledAt?: string;
}

interface LocalCitationCheckDiagnosticsV1 {
  version: 1;
  entries: Record<string, CitationCheckDiagnosticEntry>;
}

let cachedDiagnosticsContent: string | undefined;
let cachedDiagnostics: LocalCitationCheckDiagnosticsV1 | undefined;
const runningChecks = new Map<string, CitationCheckDiagnosticEntry>();

function targetId(target: CitationCheckDiagnosticTarget): string {
  return `${target.libraryID}:${target.key}`;
}

function emptyDiagnostics(): LocalCitationCheckDiagnosticsV1 {
  return { version: 1, entries: {} };
}

function readDiagnostics(): LocalCitationCheckDiagnosticsV1 {
  const stored = getPref("citationCheckDiagnostics");
  if (stored === cachedDiagnosticsContent && cachedDiagnostics) {
    return cachedDiagnostics;
  }
  if (!stored) {
    cachedDiagnosticsContent = stored;
    cachedDiagnostics = emptyDiagnostics();
    return cachedDiagnostics;
  }

  try {
    const parsed = JSON.parse(stored) as LocalCitationCheckDiagnosticsV1;
    if (parsed.version !== 1 || !parsed.entries) {
      throw new Error("Unsupported citation check diagnostics format.");
    }
    cachedDiagnosticsContent = stored;
    cachedDiagnostics = parsed;
    return cachedDiagnostics;
  } catch (error) {
    Zotero.logError(error as Error);
    cachedDiagnosticsContent = stored;
    cachedDiagnostics = emptyDiagnostics();
    return cachedDiagnostics;
  }
}

function writeDiagnostics(diagnostics: LocalCitationCheckDiagnosticsV1): void {
  diagnostics.entries = Object.fromEntries(
    Object.entries(diagnostics.entries)
      .sort(([, first], [, second]) =>
        second.lastAttemptedAt.localeCompare(first.lastAttemptedAt),
      )
      .slice(0, MAX_CITATION_CHECK_DIAGNOSTICS),
  );
  const content = JSON.stringify(diagnostics);
  setPref("citationCheckDiagnostics", content);
  cachedDiagnosticsContent = content;
  cachedDiagnostics = diagnostics;
}

export function recordCitationCheckAttempt(
  target: CitationCheckDiagnosticTarget,
  attemptedAt = new Date().toISOString(),
): CitationCheckDiagnosticEntry {
  const id = targetId(target);
  const previous = readDiagnostics().entries[id];
  const next: CitationCheckDiagnosticEntry = {
    ...previous,
    ...target,
    lastAttemptedAt: attemptedAt,
    lastCompletedAt: undefined,
    lastStatus: "running",
  };
  runningChecks.set(id, next);
  notifyCitationUiChanged({ kind: "check-status", targets: [target] });
  return next;
}

export function recordCitationCheckCompletion(
  target: CitationCheckDiagnosticTarget,
  status: Exclude<CitationCheckAttemptStatus, "running">,
  error?: unknown,
  completedAt = new Date().toISOString(),
): CitationCheckDiagnosticEntry {
  const current = readDiagnostics();
  const diagnostics = { ...current, entries: { ...current.entries } };
  const id = targetId(target);
  const hadPersistedFailure = Boolean(diagnostics.entries[id]);
  const previous = runningChecks.get(id) || diagnostics.entries[id];
  runningChecks.delete(id);
  const next: CitationCheckDiagnosticEntry = {
    ...previous,
    ...target,
    lastAttemptedAt: previous?.lastAttemptedAt || completedAt,
    lastCompletedAt: completedAt,
    lastStatus: status,
  };

  delete next.lastFailureAt;
  delete next.lastErrorKind;
  delete next.lastErrorStatus;
  delete next.lastCancelledAt;

  if (status === "failed") {
    const classified = classifyOpenAlexError(error);
    next.lastFailureAt = completedAt;
    next.lastErrorKind = classified.kind;
    next.lastErrorStatus = classified.status;
  } else if (status === "cancelled") {
    next.lastCancelledAt = completedAt;
  }

  if (status === "failed") {
    diagnostics.entries[id] = next;
    writeDiagnostics(diagnostics);
  } else if (hadPersistedFailure) {
    delete diagnostics.entries[id];
    writeDiagnostics(diagnostics);
  }
  notifyCitationUiChanged({ kind: "check-status", targets: [target] });
  return next;
}

export function recordCitationCheckError(
  target: CitationCheckDiagnosticTarget,
  error: unknown,
  completedAt = new Date().toISOString(),
): CitationCheckDiagnosticEntry {
  return recordCitationCheckCompletion(
    target,
    isOpenAlexRequestCancelled(error) ? "cancelled" : "failed",
    error,
    completedAt,
  );
}

export function getCitationCheckDiagnostic(
  target: CitationCheckDiagnosticTarget,
): CitationCheckDiagnosticEntry | undefined {
  return getCitationCheckDiagnostics([target]).get(targetId(target));
}

/** Ends a running attempt without an outcome; an earlier failure goes too,
 * unless `keepFailure`. */
export function clearCitationCheckDiagnostic(
  target: CitationCheckDiagnosticTarget,
  keepFailure = false,
): void {
  const current = readDiagnostics();
  const id = targetId(target);
  const wasRunning = runningChecks.delete(id);
  if (keepFailure || !current.entries[id]) {
    if (wasRunning) {
      notifyCitationUiChanged({ kind: "check-status", targets: [target] });
    }
    return;
  }
  const entries = { ...current.entries };
  delete entries[id];
  writeDiagnostics({ ...current, entries });
  notifyCitationUiChanged({ kind: "check-status", targets: [target] });
}

let failures:
  | {
      of: LocalCitationCheckDiagnosticsV1;
      entries: readonly CitationCheckDiagnosticEntry[];
    }
  | undefined;

/** The papers being checked now. */
export function runningCitationChecks(): readonly CitationCheckDiagnosticTarget[] {
  return [...runningChecks.values()];
}

/** The papers whose last finished check failed, also while a new one runs: the
 * same list until one is added or goes. */
export function failedCitationChecks(): readonly CitationCheckDiagnosticEntry[] {
  const of = readDiagnostics();
  if (failures?.of !== of)
    failures = {
      of,
      entries: Object.values(of.entries).filter(
        ({ lastStatus }) => lastStatus === "failed",
      ),
    };
  return failures.entries;
}

export function getCitationCheckDiagnostics(
  targets?: readonly CitationCheckDiagnosticTarget[],
): Map<string, CitationCheckDiagnosticEntry> {
  const storedEntries = readDiagnostics().entries;
  const entries = Object.fromEntries(
    Object.entries(storedEntries).filter(
      ([, entry]) => entry.lastStatus !== "running",
    ),
  );
  for (const [id, entry] of runningChecks) entries[id] = entry;
  if (!targets) return new Map(Object.entries(entries));
  return new Map(
    targets
      .map((target) => {
        const id = targetId(target);
        return [id, entries[id]] as const;
      })
      .filter(
        (entry): entry is readonly [string, CitationCheckDiagnosticEntry] =>
          Boolean(entry[1]),
      ),
  );
}

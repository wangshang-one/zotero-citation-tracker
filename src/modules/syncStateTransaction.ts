import { writeSyncDiagnostic } from "./syncDiagnostics";
import { getPref, setPref } from "../utils/prefs";
import { notifyLocalSyncStateChanged } from "./syncInvalidation";
import {
  notifyCitationUiChanged,
  type CitationUiChange,
} from "./citationUiInvalidation";
import { transactLocalState } from "./localStateAccess";
import type { PreparedCanonicalStateUpdateV2 } from "./syncCanonicalStateV2";

export type LocalSyncStatePreference =
  | "citationState"
  | "citationCoverageState"
  | "monitoredCollections"
  | "monitoredPapers";

export interface SyncStateTransactionStore {
  read(
    key:
      LocalSyncStatePreference | "syncCanonicalState" | "syncLogicalClockState",
  ): string;
  write(
    key:
      LocalSyncStatePreference | "syncCanonicalState" | "syncLogicalClockState",
    value: string,
  ): void;
  notify(): void;
  notifyCitationUi?(change: CitationUiChange): void;
  log(error: Error): void;
}

const defaultStore: SyncStateTransactionStore = {
  read: getPref,
  write: setPref,
  notify: notifyLocalSyncStateChanged,
  notifyCitationUi: notifyCitationUiChanged,
  log(error) {
    Zotero.logError(error);
  },
};

export class SyncStateTransactionError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SyncStateTransactionError";
  }
}

/**
 * Commit the local preference representation and its prepared canonical
 * representation as one verified operation. A missing canonical update is
 * valid before hosted synchronization has initialized the canonical document.
 */
export async function commitSyncStatePreferences(
  localWrites: Partial<Record<LocalSyncStatePreference, string>>,
  canonicalUpdate: PreparedCanonicalStateUpdateV2 | string | undefined,
  store: SyncStateTransactionStore = defaultStore,
  citationUiChange: CitationUiChange | false = { kind: "citations" },
  monitoringUiChange: CitationUiChange | false = { kind: "monitoring" },
): Promise<void> {
  const localWriteEntries = Object.entries(localWrites) as [
    LocalSyncStatePreference,
    string,
  ][];
  const writes = new Map<
    LocalSyncStatePreference | "syncCanonicalState" | "syncLogicalClockState",
    string
  >(localWriteEntries);
  let canonicalChanged = false;
  if (typeof canonicalUpdate === "string") {
    writes.set("syncCanonicalState", canonicalUpdate);
  }
  if (!writes.size && !canonicalUpdate) return;

  const runtimeCommit = transactLocalState((current) => {
    const next = {
      ...current.payload,
      ...Object.fromEntries(writes),
    };
    if (canonicalUpdate && typeof canonicalUpdate !== "string") {
      const applied = canonicalUpdate.apply(
        current.payload.syncCanonicalState,
        current.payload.syncLogicalClockState,
      );
      if (applied) {
        next.syncCanonicalState = applied.canonicalContent;
        next.syncLogicalClockState = applied.logicalClockContent;
        canonicalChanged = true;
      }
    } else if (typeof canonicalUpdate === "string") {
      canonicalChanged = current.payload.syncCanonicalState !== canonicalUpdate;
    }
    return next;
  });
  if (runtimeCommit) {
    const result = await runtimeCommit;
    if (!result.changed) return;
    writeSyncDiagnostic({
      phase: "local-mutation-committed",
      revision: result.snapshot.revision,
      components: localWriteEntries.map(([key]) => key).join(","),
      citationChange: citationUiChange ? citationUiChange.kind : "none",
      monitoringChange: monitoringUiChange ? monitoringUiChange.kind : "none",
    });
    publishNotifications();
    return;
  }
  if (typeof __env__ !== "undefined" && __env__ !== "test") {
    throw new SyncStateTransactionError(
      "The local state runtime is unavailable.",
    );
  }

  if (canonicalUpdate && typeof canonicalUpdate !== "string") {
    const applied = canonicalUpdate.apply(
      store.read("syncCanonicalState"),
      store.read("syncLogicalClockState"),
    );
    if (applied) {
      writes.set("syncCanonicalState", applied.canonicalContent);
      writes.set("syncLogicalClockState", applied.logicalClockContent);
      canonicalChanged = true;
    }
  } else if (typeof canonicalUpdate === "string") {
    canonicalChanged = store.read("syncCanonicalState") !== canonicalUpdate;
  }

  const previous = new Map(
    [...writes.keys()].map((key) => [key, store.read(key)] as const),
  );
  const written: (
    LocalSyncStatePreference | "syncCanonicalState" | "syncLogicalClockState"
  )[] = [];

  try {
    for (const [key, value] of writes) {
      store.write(key, value);
      written.push(key);
      if (store.read(key) !== value) {
        throw new SyncStateTransactionError(
          `Could not verify local preference ${key}.`,
        );
      }
    }
  } catch (error) {
    let rollbackFailed = false;
    for (const key of written.reverse()) {
      try {
        const previousValue = previous.get(key)!;
        store.write(key, previousValue);
        if (store.read(key) !== previousValue) {
          throw new SyncStateTransactionError(
            `Could not verify rolled-back local preference ${key}.`,
          );
        }
      } catch (rollbackError) {
        rollbackFailed = true;
        store.log(rollbackError as Error);
      }
    }
    if (rollbackFailed) {
      throw new SyncStateTransactionError(
        "Could not fully roll back Citation Tracker state.",
        { cause: error },
      );
    }
    throw error instanceof SyncStateTransactionError
      ? error
      : new SyncStateTransactionError(
          "Could not commit Citation Tracker state.",
          { cause: error },
        );
  }

  publishNotifications();

  function publishNotifications(): void {
    if (
      monitoringUiChange &&
      (Object.hasOwn(localWrites, "monitoredPapers") ||
        Object.hasOwn(localWrites, "monitoredCollections"))
    ) {
      store.notifyCitationUi?.(monitoringUiChange);
    }
    if (citationUiChange && Object.hasOwn(localWrites, "citationState")) {
      store.notifyCitationUi?.(citationUiChange);
    }
    if (
      citationUiChange &&
      Object.hasOwn(localWrites, "citationCoverageState")
    ) {
      store.notifyCitationUi?.(citationUiChange);
    }
    if (canonicalChanged) store.notify();
  }
}

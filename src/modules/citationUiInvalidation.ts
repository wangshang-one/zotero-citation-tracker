import { CitationUiConsumer } from "./citationUiConsumer";
import { deferredStateTaskHost } from "./deferredStateTask";

export type CitationUiChangeKind =
  | "monitoring"
  | "citations"
  | "check-status"
  | "citation-results"
  | "view-status"
  | "library-scope"
  /** Zotero's items changed; the shared library index follows by itself (only
   * under the tracker store switch). */
  | "library-items"
  | "hosted-state";

export interface CitationUiChangeTarget {
  libraryID: number;
  key: string;
}

export interface CitationUiChange {
  kind: CitationUiChangeKind;
  targets?: readonly CitationUiChangeTarget[];
}

export interface CitationUiRefreshPlan {
  trackingColumn: "none" | "targets" | "all";
  collectionTree: boolean;
}

export function citationUiChangeUpdatesCenter(
  change: CitationUiChange,
): boolean {
  return (
    change.kind === "monitoring" ||
    change.kind === "citations" ||
    change.kind === "citation-results" ||
    change.kind === "view-status" ||
    change.kind === "hosted-state" ||
    change.kind === "library-scope" ||
    change.kind === "library-items"
  );
}

export function citationUiChangeReloadsCenterDetail(
  change: CitationUiChange,
): boolean {
  return change.kind === "citation-results" || change.kind === "hosted-state";
}

export function citationUiRefreshPlan(
  change: CitationUiChange,
): CitationUiRefreshPlan {
  if (change.kind === "monitoring") {
    return {
      trackingColumn: change.targets?.length ? "targets" : "all",
      collectionTree: true,
    };
  }
  if (change.kind === "check-status") {
    return {
      trackingColumn: change.targets?.length ? "targets" : "all",
      collectionTree: false,
    };
  }
  if (change.kind === "library-scope" || change.kind === "library-items") {
    return { trackingColumn: "none", collectionTree: false };
  }
  if (change.kind === "citation-results") {
    // A completed check has already repainted its status row through the final
    // check-status event. This event announces that state and exact caches are
    // both ready for result consumers and collection unread aggregation.
    return { trackingColumn: "none", collectionTree: true };
  }
  return {
    trackingColumn: change.targets?.length ? "targets" : "all",
    collectionTree: true,
  };
}

type CitationUiChangeListener = (
  change: CitationUiChange,
) => void | Promise<void>;

const listeners = new Set<CitationUiChangeListener>();
const consumers = new Set<CitationUiConsumer>();
const healthListeners = new Set<() => void>();

/** The first failing consumer's error. No interface shows it — a failed
 * consumer is retried, not reported — and it stays because it is how this
 * module's suite observes the health bookkeeping that the retry acts on. */
export function getCitationUiError(): unknown {
  return [...consumers].find((consumer) => consumer.health.error)?.health.error;
}

export function retryFailedCitationUiConsumers(): void {
  for (const consumer of consumers) if (consumer.health.error) consumer.retry();
}

export function subscribeCitationUiStatus(listener: () => void): () => void {
  healthListeners.add(listener);
  return () => healthListeners.delete(listener);
}

function notifyHealth(): void {
  for (const listener of [...healthListeners]) {
    try {
      listener();
    } catch {
      /* Health rendering cannot block delivery. */
    }
  }
}

export function notifyCitationUiChanged(change: CitationUiChange): void {
  for (const listener of [...listeners]) {
    try {
      listener(change);
    } catch (error) {
      try {
        if (typeof Zotero !== "undefined") Zotero.logError(error as Error);
      } catch {
        /* Keep other consumers and recovery alive. */
      }
    }
  }
}

export function subscribeToCitationUiChanges(
  listener: CitationUiChangeListener,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function subscribeToReliableCitationUiChanges(
  listener: CitationUiChangeListener,
  status?: (error: unknown) => void,
): () => void {
  const consumer = new CitationUiConsumer(listener, {
    ...deferredStateTaskHost,
    changed: () => {
      notifyHealth();
      status?.(consumer.health.error);
    },
  });
  consumers.add(consumer);
  const remove = subscribeToCitationUiChanges((change) =>
    consumer.notify(change),
  );
  return () => {
    remove();
    consumer.close();
    consumers.delete(consumer);
    notifyHealth();
  };
}

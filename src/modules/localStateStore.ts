import { syncDiagnosticNow, writeSyncDiagnostic } from "./syncDiagnostics";
import type { LocalStatePayload } from "./localStateFiles";
import {
  LOCAL_STATE_GENERATIONS_DIRECTORY,
  LocalStateCommitIndeterminateError,
  publishLocalStateGeneration,
  type LocalStateComponentVerifier,
  type LocalStateGenerationIo,
  type PreparedLocalStateComponents,
  type PublishedLocalStateGeneration,
} from "./localStateGenerationStore";

export interface LocalStateSnapshot {
  readonly revision: number;
  readonly generationId: string | null;
  readonly payload: Readonly<LocalStatePayload>;
}

export interface LocalStateStoreInitialState {
  revision: number;
  generationId: string | null;
  payload: LocalStatePayload;
  migrationSourceHash?: string | null;
}

export interface LocalStateStoreOptions {
  root: string;
  io: LocalStateGenerationIo;
  verifier: LocalStateComponentVerifier;
  prepare(
    payload: Readonly<LocalStatePayload>,
  ): Promise<PreparedLocalStateComponents>;
  createGenerationId(): string;
  now(): string;
  onCommitted?(
    previous: LocalStateSnapshot,
    next: LocalStateSnapshot,
  ): Promise<void> | void;
  log?(error: Error): void;
}

export interface LocalStateTransactionResult {
  changed: boolean;
  snapshot: LocalStateSnapshot;
}

export class LocalStateStoreClosedError extends Error {
  constructor() {
    super("The local state store is closed.");
    this.name = "LocalStateStoreClosedError";
  }
}

export class LocalStateStoreFrozenError extends Error {
  constructor(options?: ErrorOptions) {
    super(
      "The local state store is frozen until disk state is reloaded.",
      options,
    );
    this.name = "LocalStateStoreFrozenError";
  }
}

export class LocalStateRevisionConflictError extends Error {
  constructor(expected: number, actual: number) {
    super(
      `The local state revision changed (expected ${expected}, current ${actual}).`,
    );
    this.name = "LocalStateRevisionConflictError";
  }
}

const payloadKeys: (keyof LocalStatePayload)[] = [
  "monitoredPapers",
  "monitoredCollections",
  "citationState",
  "citationCoverageState",
  "syncCanonicalState",
  "syncDocumentId",
  "syncLogicalClockState",
];

function immutablePayload(
  payload: LocalStatePayload,
): Readonly<LocalStatePayload> {
  return Object.freeze({ ...payload });
}

function immutableSnapshot(
  revision: number,
  generationId: string | null,
  payload: LocalStatePayload,
): LocalStateSnapshot {
  return Object.freeze({
    revision,
    generationId,
    payload: immutablePayload(payload),
  });
}

function samePayload(
  left: Readonly<LocalStatePayload>,
  right: Readonly<LocalStatePayload>,
): boolean {
  return payloadKeys.every((key) => left[key] === right[key]);
}

export class LocalStateStore {
  private snapshot: LocalStateSnapshot;
  private queue: Promise<void> = Promise.resolve();
  private closed = false;
  private frozenError: Error | undefined;
  private readonly migrationSourceHash: string | null;

  constructor(
    initial: LocalStateStoreInitialState,
    private readonly options: LocalStateStoreOptions,
  ) {
    if (
      !Number.isSafeInteger(initial.revision) ||
      initial.revision < 0 ||
      (initial.revision === 0) !== (initial.generationId === null)
    ) {
      throw new RangeError("The initial local state revision is invalid.");
    }
    this.snapshot = immutableSnapshot(
      initial.revision,
      initial.generationId,
      initial.payload,
    );
    this.migrationSourceHash = initial.migrationSourceHash ?? null;
  }

  readSnapshot(): LocalStateSnapshot {
    return this.snapshot;
  }

  transact(
    mutator: (
      current: LocalStateSnapshot,
    ) => LocalStatePayload | Promise<LocalStatePayload>,
    expectedRevision?: number,
  ): Promise<LocalStateTransactionResult> {
    if (this.closed) return Promise.reject(new LocalStateStoreClosedError());
    if (this.frozenError) {
      return Promise.reject(
        new LocalStateStoreFrozenError({ cause: this.frozenError }),
      );
    }
    const queuedAt = syncDiagnosticNow();
    const operation = this.queue.then(async () => {
      if (this.frozenError) {
        throw new LocalStateStoreFrozenError({ cause: this.frozenError });
      }
      const previous = this.snapshot;
      writeSyncDiagnostic({
        phase: "storage-dequeued",
        revision: previous.revision,
        waitMs: syncDiagnosticNow() - queuedAt,
      });
      if (
        expectedRevision !== undefined &&
        expectedRevision !== previous.revision
      ) {
        throw new LocalStateRevisionConflictError(
          expectedRevision,
          previous.revision,
        );
      }
      const mutatingAt = syncDiagnosticNow();
      const proposed = immutablePayload(await mutator(previous));
      writeSyncDiagnostic({
        phase: "storage-mutator-end",
        revision: previous.revision,
        durationMs: syncDiagnosticNow() - mutatingAt,
      });
      if (samePayload(previous.payload, proposed)) {
        return { changed: false, snapshot: previous };
      }

      const preparingAt = syncDiagnosticNow();
      const prepared = await this.options.prepare(proposed);
      writeSyncDiagnostic({
        phase: "storage-prepared",
        revision: previous.revision + 1,
        durationMs: syncDiagnosticNow() - preparingAt,
      });
      const publishingAt = syncDiagnosticNow();
      const generationId = this.options.createGenerationId();
      let published: PublishedLocalStateGeneration;
      try {
        published = await publishLocalStateGeneration(
          {
            root: this.options.root,
            generationId,
            revision: previous.revision + 1,
            committedAt: this.options.now(),
            parentGenerationId: previous.generationId,
            migrationSourceHash:
              previous.revision === 0 ? this.migrationSourceHash : null,
            components: prepared,
          },
          this.options.io,
          this.options.verifier,
        );
      } catch (error) {
        if (error instanceof LocalStateCommitIndeterminateError) {
          this.frozenError = error;
        }
        throw error;
      }
      const next = immutableSnapshot(
        published.pointer.currentRevision,
        published.pointer.currentGenerationId,
        proposed as LocalStatePayload,
      );
      this.snapshot = next;
      writeSyncDiagnostic({
        phase: "storage-committed",
        revision: next.revision,
        durationMs: syncDiagnosticNow() - publishingAt,
      });
      if (published.staleGenerationId && this.options.io.removeDirectory) {
        try {
          await this.options.io.removeDirectory(
            this.options.io.join(
              this.options.root,
              LOCAL_STATE_GENERATIONS_DIRECTORY,
              published.staleGenerationId,
            ),
          );
        } catch (error) {
          this.options.log?.(error as Error);
        }
      }
      if (this.options.onCommitted) {
        try {
          await this.options.onCommitted(previous, next);
        } catch (error) {
          this.options.log?.(error as Error);
        }
      }
      return { changed: true, snapshot: next };
    });
    this.queue = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.queue;
  }
}

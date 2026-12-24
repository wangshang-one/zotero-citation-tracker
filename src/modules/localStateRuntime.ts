import {
  LocalStateFileValidationError,
  type LocalStatePayload,
} from "./localStateFiles";
import type {
  LegacyLocalStateStore,
  LocalStateMigrationResult,
} from "./localStateMigration";
import {
  LOCAL_STATE_MIGRATION_DIRECTORY,
  migrateLegacyLocalState,
} from "./localStateMigration";
import type {
  LocalStateComponentVerifier,
  LocalStateGenerationIo,
  PreparedLocalStateComponents,
} from "./localStateGenerationStore";
import {
  LOCAL_STATE_PREVIOUS_POINTER_FILE,
  LOCAL_STATE_CURRENT_FILE,
  LOCAL_STATE_GENERATIONS_DIRECTORY,
  LocalStateGenerationError,
  listUnreferencedLocalStateGenerations,
  removeUnreferencedLocalStateGenerations,
  restorePreviousLocalStatePointer,
} from "./localStateGenerationStore";
import {
  LocalStateStore,
  type LocalStateSnapshot,
  type LocalStateTransactionResult,
} from "./localStateStore";
import {
  readCurrentLocalStateWithWorker,
  type LoadedLocalStateGeneration,
  type LocalStateWorkerLoadClient,
} from "./localStateWorkerClient";

export interface LocalStateRuntimeWorker extends LocalStateWorkerLoadClient {
  ping(): Promise<void>;
  prepare(payload: LocalStatePayload): Promise<{
    components: PreparedLocalStateComponents;
  }>;
  componentVerifier(): LocalStateComponentVerifier;
  close(): void;
}

export interface OpenLocalStateRuntimeOptions {
  root: string;
  io: LocalStateGenerationIo;
  legacy: LegacyLocalStateStore;
  worker: LocalStateRuntimeWorker;
  createGenerationId(): string;
  now(): string;
  allowPreviousRecovery?: boolean;
  onCommitted?(
    previous: LocalStateSnapshot,
    next: LocalStateSnapshot,
  ): Promise<void> | void;
  log?(error: Error): void;
}

export class LocalStateRecoveryRequiredError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LocalStateRecoveryRequiredError";
  }
}

export class LocalStatePreviousGenerationRecoveryRequiredError extends LocalStateRecoveryRequiredError {
  constructor(
    readonly previousRevision: number,
    readonly previousCommittedAt: string,
    options?: ErrorOptions,
  ) {
    super(
      `Citation Tracker found a damaged or missing current local state. A verified previous revision (${previousRevision}) is available, but restoring it may discard newer local changes.`,
      options,
    );
    this.name = "LocalStatePreviousGenerationRecoveryRequiredError";
  }
}

export function isRecoverableLocalStateGenerationFailure(
  error: unknown,
): boolean {
  if (error instanceof LocalStateFileValidationError) {
    return error.code !== "unsupported-version";
  }
  if (error instanceof LocalStateGenerationError) return true;
  return (
    (error as { name?: unknown })?.name === "LocalStateComponentIntegrityError"
  );
}

export class LocalStateRuntime {
  private closed = false;

  constructor(
    private readonly store: LocalStateStore,
    private readonly worker: LocalStateRuntimeWorker,
    readonly migration: LocalStateMigrationResult,
  ) {}

  readSnapshot(): LocalStateSnapshot {
    return this.store.readSnapshot();
  }

  transact(
    mutator: (
      current: LocalStateSnapshot,
    ) => LocalStatePayload | Promise<LocalStatePayload>,
    expectedRevision?: number,
  ): Promise<LocalStateTransactionResult> {
    return this.store.transact(mutator, expectedRevision);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    try {
      await this.store.close();
    } finally {
      this.worker.close();
    }
  }
}

export async function openLocalStateRuntime(
  options: OpenLocalStateRuntimeOptions,
): Promise<LocalStateRuntime> {
  const { worker } = options;
  try {
    await worker.ping();
    const verifier = worker.componentVerifier();
    let recoveredFromPrevious = false;
    const recoverPrevious = async (
      currentError?: unknown,
    ): Promise<LoadedLocalStateGeneration> => {
      const recovered = await readCurrentLocalStateWithWorker(
        options.root,
        options.io,
        worker,
        LOCAL_STATE_PREVIOUS_POINTER_FILE,
      );
      if (!options.allowPreviousRecovery) {
        throw new LocalStatePreviousGenerationRecoveryRequiredError(
          recovered.generation.pointer.currentRevision,
          recovered.generation.manifest.committedAt,
          currentError === undefined ? undefined : { cause: currentError },
        );
      }
      await restorePreviousLocalStatePointer(options.root, options.io);
      recoveredFromPrevious = true;
      if (currentError !== undefined) options.log?.(currentError as Error);
      return recovered;
    };
    const currentPath = options.io.join(options.root, LOCAL_STATE_CURRENT_FILE);
    if (!(await options.io.exists(currentPath))) {
      const previousPath = options.io.join(
        options.root,
        LOCAL_STATE_PREVIOUS_POINTER_FILE,
      );
      if (await options.io.exists(previousPath)) {
        await recoverPrevious();
      } else {
        const hasMigrationTrace = await options.io.exists(
          options.io.join(options.root, LOCAL_STATE_MIGRATION_DIRECTORY),
        );
        const hasGenerationTrace = await options.io.exists(
          options.io.join(options.root, LOCAL_STATE_GENERATIONS_DIRECTORY),
        );
        if (hasMigrationTrace || hasGenerationTrace) {
          throw new LocalStateRecoveryRequiredError(
            "Citation Tracker found local state files without a committed pointer. The preserved files require explicit recovery and were not replaced.",
          );
        }
      }
    }
    const reload = async (): Promise<LoadedLocalStateGeneration> => {
      try {
        return await readCurrentLocalStateWithWorker(
          options.root,
          options.io,
          worker,
        );
      } catch (currentError) {
        if (!isRecoverableLocalStateGenerationFailure(currentError)) {
          throw currentError;
        }
        const previousPath = options.io.join(
          options.root,
          LOCAL_STATE_PREVIOUS_POINTER_FILE,
        );
        if (!(await options.io.exists(previousPath))) throw currentError;
        return recoverPrevious(currentError);
      }
    };
    const migration = await migrateLegacyLocalState({
      root: options.root,
      io: options.io,
      legacy: options.legacy,
      prepare: async (payload) => (await worker.prepare(payload)).components,
      verifier,
      reload,
      createGenerationId: options.createGenerationId,
      now: options.now,
      log: options.log,
    });
    if (!recoveredFromPrevious) {
      // The committed generation above is already fully verified. Cleanup is
      // optional: interrupted publication can leave the backup pointing to
      // current, rather than its parent. Preserve all candidates in that case.
      try {
        const retained = new Set([
          migration.generation.pointer.currentGenerationId,
          ...(migration.generation.pointer.previousGenerationId
            ? [migration.generation.pointer.previousGenerationId]
            : []),
        ]);
        const unreferenced = await listUnreferencedLocalStateGenerations(
          options.root,
          options.io,
          retained,
        );
        if (unreferenced.length) {
          const previousGenerationId =
            migration.generation.pointer.previousGenerationId;
          if (previousGenerationId) {
            const previous = await readCurrentLocalStateWithWorker(
              options.root,
              options.io,
              worker,
              LOCAL_STATE_PREVIOUS_POINTER_FILE,
            );
            if (
              previous.generation.pointer.currentGenerationId !==
              previousGenerationId
            ) {
              throw new LocalStateRecoveryRequiredError(
                "The previous local state pointer does not match the generation retained by the current pointer.",
              );
            }
          }
          await removeUnreferencedLocalStateGenerations(
            options.root,
            options.io,
            retained,
          );
        }
      } catch (error) {
        try {
          options.log?.(error as Error);
        } catch {
          // A diagnostic failure cannot invalidate a verified committed state.
        }
      }
    }
    const store = new LocalStateStore(
      {
        revision: migration.generation.pointer.currentRevision,
        generationId: migration.generation.pointer.currentGenerationId,
        payload: migration.payload,
        migrationSourceHash: migration.generation.manifest.migrationSourceHash,
      },
      {
        root: options.root,
        io: options.io,
        verifier,
        prepare: async (payload) =>
          (await worker.prepare({ ...payload })).components,
        createGenerationId: options.createGenerationId,
        now: options.now,
        onCommitted: options.onCommitted,
        log: options.log,
      },
    );
    return new LocalStateRuntime(store, worker, migration);
  } catch (error) {
    worker.close();
    throw error;
  }
}

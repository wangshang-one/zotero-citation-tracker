import {
  LOCAL_STATE_COMPONENT_FILES,
  LOCAL_STATE_COMPONENT_KEYS,
  LOCAL_STATE_STORAGE_VERSION,
  type LocalStateComponentKey,
  type LocalStatePayload,
} from "./localStateFiles";
import {
  LOCAL_STATE_CURRENT_FILE,
  assertLocalStateCapacity,
  publishLocalStateGeneration,
  type LocalStateComponentVerifier,
  type LocalStateGenerationIo,
  type PreparedLocalStateComponents,
  type PublishedLocalStateGeneration,
} from "./localStateGenerationStore";
import { sha256Hex } from "./syncHash";

export const LOCAL_STATE_MIGRATION_DIRECTORY = "migration";
export const LOCAL_STATE_MIGRATION_SOURCE_FILE = "source.json";
const LOCAL_STATE_MIGRATION_SOURCE_FORMAT =
  "citation-tracker-local-state-migration-source" as const;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export interface LegacyLocalStateStore {
  read(key: LocalStateComponentKey): string;
  hasUserValue(key: LocalStateComponentKey): boolean;
  clear(key: LocalStateComponentKey): Promise<void> | void;
}

export interface ReloadedLocalStateGeneration {
  generation: PublishedLocalStateGeneration;
  payload: LocalStatePayload;
}

export interface LocalStateMigrationOptions {
  root: string;
  io: LocalStateGenerationIo;
  legacy: LegacyLocalStateStore;
  prepare(payload: LocalStatePayload): Promise<PreparedLocalStateComponents>;
  verifier: LocalStateComponentVerifier;
  reload(): Promise<ReloadedLocalStateGeneration>;
  createGenerationId(): string;
  now(): string;
  log?(error: Error): void;
}

export interface LocalStateMigrationResult {
  status: "imported" | "existing";
  generation: PublishedLocalStateGeneration;
  payload: LocalStatePayload;
  clearedLegacyKeys: LocalStateComponentKey[];
  retainedLegacyKeys: LocalStateComponentKey[];
}

interface LegacySnapshot {
  payload: LocalStatePayload;
  userValues: Record<LocalStateComponentKey, boolean>;
}

export class LocalStateMigrationConflictError extends Error {
  constructor() {
    super("Legacy local state changed while migration was being prepared.");
    this.name = "LocalStateMigrationConflictError";
  }
}

export class LocalStateMigrationVerificationError extends Error {
  constructor() {
    super("Reloaded local state differs from the legacy migration source.");
    this.name = "LocalStateMigrationVerificationError";
  }
}

function captureLegacy(store: LegacyLocalStateStore): LegacySnapshot {
  return {
    payload: Object.fromEntries(
      LOCAL_STATE_COMPONENT_KEYS.map((key) => [key, store.read(key)]),
    ) as LocalStatePayload,
    userValues: Object.fromEntries(
      LOCAL_STATE_COMPONENT_KEYS.map((key) => [key, store.hasUserValue(key)]),
    ) as Record<LocalStateComponentKey, boolean>,
  };
}

function samePayload(
  left: Readonly<LocalStatePayload>,
  right: Readonly<LocalStatePayload>,
): boolean {
  return LOCAL_STATE_COMPONENT_KEYS.every((key) => left[key] === right[key]);
}

function sameLegacySnapshot(
  left: LegacySnapshot,
  right: LegacySnapshot,
): boolean {
  return (
    samePayload(left.payload, right.payload) &&
    LOCAL_STATE_COMPONENT_KEYS.every(
      (key) => left.userValues[key] === right.userValues[key],
    )
  );
}

function migrationSourceHash(
  components: PreparedLocalStateComponents,
  userValues: Readonly<Record<LocalStateComponentKey, boolean>>,
): string {
  return sha256Hex(
    JSON.stringify(
      LOCAL_STATE_COMPONENT_KEYS.map((key) => [
        key,
        components[key].sha256,
        userValues[key],
      ]),
    ),
  );
}

function migrationSourceManifest(
  source: LegacySnapshot,
  components: PreparedLocalStateComponents,
  sourceHash: string,
): string {
  const unsigned = {
    format: LOCAL_STATE_MIGRATION_SOURCE_FORMAT,
    storageVersion: LOCAL_STATE_STORAGE_VERSION,
    sourceHash,
    userValues: source.userValues,
    components: Object.fromEntries(
      LOCAL_STATE_COMPONENT_KEYS.map((key) => [
        key,
        {
          file: LOCAL_STATE_COMPONENT_FILES[key],
          bytes: components[key].bytes.byteLength,
          sha256: components[key].sha256,
        },
      ]),
    ),
  };
  return `${JSON.stringify({
    ...unsigned,
    checksum: sha256Hex(JSON.stringify(unsigned)),
  })}\n`;
}

async function writeFlushed(
  io: LocalStateGenerationIo,
  path: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<void> {
  await io.write(path, bytes, { tmpPath: `${path}.tmp`, flush: true });
}

async function ensureMigrationSourceBackup(
  options: LocalStateMigrationOptions,
  source: LegacySnapshot,
  components: PreparedLocalStateComponents,
  sourceHash: string,
): Promise<void> {
  const migrationRoot = options.io.join(
    options.root,
    LOCAL_STATE_MIGRATION_DIRECTORY,
  );
  const sourceRoot = options.io.join(migrationRoot, sourceHash);
  await options.io.makeDirectory(options.root);
  await options.io.makeDirectory(migrationRoot);
  await options.io.makeDirectory(sourceRoot);

  for (const key of LOCAL_STATE_COMPONENT_KEYS) {
    const component = components[key];
    const descriptor = {
      file: LOCAL_STATE_COMPONENT_FILES[key],
      bytes: component.bytes.byteLength,
      sha256: component.sha256,
    };
    const path = options.io.join(sourceRoot, descriptor.file);
    if (!(await options.io.exists(path))) {
      await writeFlushed(options.io, path, component.bytes);
    }
    const readback = await options.io.read(path);
    if (readback.byteLength !== descriptor.bytes) {
      throw new LocalStateMigrationVerificationError();
    }
    await options.verifier.verify(key, readback, descriptor);
  }

  const manifest = migrationSourceManifest(source, components, sourceHash);
  const manifestPath = options.io.join(
    sourceRoot,
    LOCAL_STATE_MIGRATION_SOURCE_FILE,
  );
  if (!(await options.io.exists(manifestPath))) {
    await writeFlushed(options.io, manifestPath, encoder.encode(manifest));
  }
  if (decoder.decode(await options.io.read(manifestPath)) !== manifest) {
    throw new LocalStateMigrationVerificationError();
  }
}

async function clearMatchingLegacyValues(
  legacy: LegacyLocalStateStore,
  payload: Readonly<LocalStatePayload>,
  log?: (error: Error) => void,
): Promise<{
  cleared: LocalStateComponentKey[];
  retained: LocalStateComponentKey[];
}> {
  const cleared: LocalStateComponentKey[] = [];
  const retained: LocalStateComponentKey[] = [];
  for (const key of LOCAL_STATE_COMPONENT_KEYS) {
    try {
      if (!legacy.hasUserValue(key)) continue;
      if (legacy.read(key) !== payload[key]) {
        retained.push(key);
        continue;
      }
      await legacy.clear(key);
      if (legacy.hasUserValue(key)) {
        throw new Error(
          `Could not verify clearing legacy local state '${key}'.`,
        );
      }
      cleared.push(key);
    } catch (error) {
      retained.push(key);
      log?.(error as Error);
    }
  }
  return { cleared, retained };
}

export async function migrateLegacyLocalState(
  options: LocalStateMigrationOptions,
): Promise<LocalStateMigrationResult> {
  const pointerPath = options.io.join(options.root, LOCAL_STATE_CURRENT_FILE);
  if (await options.io.exists(pointerPath)) {
    const current = await options.reload();
    const cleanup = await clearMatchingLegacyValues(
      options.legacy,
      current.payload,
      options.log,
    );
    return {
      status: "existing",
      ...current,
      clearedLegacyKeys: cleanup.cleared,
      retainedLegacyKeys: cleanup.retained,
    };
  }

  const source = captureLegacy(options.legacy);
  const components = await options.prepare(source.payload);
  if (!sameLegacySnapshot(source, captureLegacy(options.legacy))) {
    throw new LocalStateMigrationConflictError();
  }
  const sourceHash = migrationSourceHash(components, source.userValues);
  const generationId = options.createGenerationId();
  const committedAt = options.now();
  await assertLocalStateCapacity(options.root, components, options.io, 2);
  await ensureMigrationSourceBackup(options, source, components, sourceHash);
  if (!sameLegacySnapshot(source, captureLegacy(options.legacy))) {
    throw new LocalStateMigrationConflictError();
  }
  await publishLocalStateGeneration(
    {
      root: options.root,
      generationId,
      revision: 1,
      committedAt,
      parentGenerationId: null,
      migrationSourceHash: sourceHash,
      components,
    },
    options.io,
    options.verifier,
  );
  const current = await options.reload();
  if (!samePayload(source.payload, current.payload)) {
    throw new LocalStateMigrationVerificationError();
  }
  const cleanup = await clearMatchingLegacyValues(
    options.legacy,
    current.payload,
    options.log,
  );
  return {
    status: "imported",
    ...current,
    clearedLegacyKeys: cleanup.cleared,
    retainedLegacyKeys: cleanup.retained,
  };
}

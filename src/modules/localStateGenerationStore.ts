import {
  LOCAL_STATE_COMPONENT_FILES,
  LOCAL_STATE_COMPONENT_KEYS,
  LOCAL_STATE_MANIFEST_FORMAT,
  LOCAL_STATE_POINTER_FORMAT,
  LOCAL_STATE_STORAGE_VERSION,
  parseLocalStateManifest,
  parseLocalStatePointer,
  isCanonicalLocalStateGenerationId,
  serializeLocalStateManifest,
  serializeLocalStatePointer,
  type LocalStateComponentDescriptor,
  type LocalStateComponentKey,
  type LocalStateManifest,
  type LocalStatePointer,
} from "./localStateFiles";

export const LOCAL_STATE_CURRENT_FILE = "current.json";
export const LOCAL_STATE_PREVIOUS_POINTER_FILE = "current.previous.json";
export const LOCAL_STATE_GENERATIONS_DIRECTORY = "generations";
export const LOCAL_STATE_MANIFEST_FILE = "manifest.json";
// This is an allocation safety ceiling, not a claim that every payload below
// it meets the performance budget. The largest repeated production-worker
// fixture is 26.45 MiB; keep a small margin and reject larger snapshots before
// another immutable generation is allocated.
export const LOCAL_STATE_MAX_PREPARED_BYTES = 32 * 1024 * 1024;
export const LOCAL_STATE_DISK_RESERVE_BYTES = 64 * 1024 * 1024;

export interface PreparedLocalStateComponent {
  bytes: Uint8Array<ArrayBuffer>;
  sha256: string;
}

export type PreparedLocalStateComponents = Record<
  LocalStateComponentKey,
  PreparedLocalStateComponent
>;

export interface LocalStateGenerationIo {
  join(...parts: string[]): string;
  exists(path: string): Promise<boolean>;
  makeDirectory(path: string): Promise<void>;
  read(path: string): Promise<Uint8Array<ArrayBuffer>>;
  write(
    path: string,
    bytes: Uint8Array<ArrayBuffer>,
    options: { tmpPath: string; flush: true },
  ): Promise<void>;
  removeDirectory?(path: string): Promise<void>;
  listDirectory?(path: string): Promise<string[]>;
  availableBytes?(path: string): Promise<number | undefined>;
}

export interface LocalStateComponentVerifier {
  verify(
    key: LocalStateComponentKey,
    bytes: Uint8Array<ArrayBuffer>,
    expected: LocalStateComponentDescriptor,
  ): Promise<void>;
  finish?(manifest: LocalStateManifest): Promise<void>;
}

export interface PublishLocalStateGenerationInput {
  root: string;
  generationId: string;
  revision: number;
  committedAt: string;
  parentGenerationId: string | null;
  migrationSourceHash: string | null;
  components: PreparedLocalStateComponents;
}

export interface PublishedLocalStateGeneration {
  manifest: LocalStateManifest;
  pointer: LocalStatePointer;
  staleGenerationId?: string;
}

export class LocalStateGenerationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LocalStateGenerationError";
  }
}

export class LocalStateCommitIndeterminateError extends Error {
  constructor(options?: ErrorOptions) {
    super(
      "The local state pointer update could not be verified; further writes must stop until disk state is reloaded.",
      options,
    );
    this.name = "LocalStateCommitIndeterminateError";
  }
}

export class LocalStateCapacityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalStateCapacityError";
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const componentKeys = LOCAL_STATE_COMPONENT_KEYS;

function preparedByteLength(components: PreparedLocalStateComponents): number {
  const bytes = componentKeys.reduce(
    (total, key) => total + components[key].bytes.byteLength,
    0,
  );
  if (!Number.isSafeInteger(bytes) || bytes > LOCAL_STATE_MAX_PREPARED_BYTES) {
    throw new LocalStateCapacityError(
      "Citation Tracker local state exceeds the 32 MiB transaction safety limit.",
    );
  }
  return bytes;
}

export async function assertLocalStateCapacity(
  root: string,
  components: PreparedLocalStateComponents,
  io: LocalStateGenerationIo,
  copies = 1,
): Promise<void> {
  const bytes = preparedByteLength(components);
  if (!Number.isSafeInteger(copies) || copies < 1) {
    throw new RangeError("The local state capacity copy count is invalid.");
  }
  const required = bytes * copies + LOCAL_STATE_DISK_RESERVE_BYTES;
  if (!Number.isSafeInteger(required)) {
    throw new LocalStateCapacityError(
      "Citation Tracker could not safely estimate local state disk usage.",
    );
  }
  const available = await io.availableBytes?.(root);
  if (available !== undefined && available < required) {
    throw new LocalStateCapacityError(
      `Citation Tracker needs ${required} available bytes to save local state safely, but only ${available} bytes are available.`,
    );
  }
}

function temporaryPath(path: string): string {
  return `${path}.tmp`;
}

async function writeFlushed(
  io: LocalStateGenerationIo,
  path: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<void> {
  await io.write(path, bytes, { tmpPath: temporaryPath(path), flush: true });
}

async function readText(
  io: LocalStateGenerationIo,
  path: string,
): Promise<string> {
  return decoder.decode(await io.read(path));
}

function samePointer(
  left: LocalStatePointer,
  right: LocalStatePointer,
): boolean {
  return (
    left.currentGenerationId === right.currentGenerationId &&
    left.previousGenerationId === right.previousGenerationId &&
    left.currentRevision === right.currentRevision &&
    left.checksum === right.checksum
  );
}

function assertPointerPrecondition(
  current: LocalStatePointer | undefined,
  input: PublishLocalStateGenerationInput,
): void {
  if (input.revision === 1) {
    if (current) {
      throw new LocalStateGenerationError(
        "A first local state generation cannot replace an existing pointer.",
      );
    }
    return;
  }
  if (
    !current ||
    current.currentRevision !== input.revision - 1 ||
    current.currentGenerationId !== input.parentGenerationId
  ) {
    throw new LocalStateGenerationError(
      "The local state generation parent no longer matches the current pointer.",
    );
  }
}

async function readPointerIfPresent(
  root: string,
  io: LocalStateGenerationIo,
): Promise<
  { pointer: LocalStatePointer; bytes: Uint8Array<ArrayBuffer> } | undefined
> {
  const path = io.join(root, LOCAL_STATE_CURRENT_FILE);
  if (!(await io.exists(path))) return undefined;
  const bytes = await io.read(path);
  return { pointer: parseLocalStatePointer(decoder.decode(bytes)), bytes };
}

function buildManifest(
  input: PublishLocalStateGenerationInput,
): Omit<LocalStateManifest, "checksum"> {
  const actualKeys = Object.keys(input.components).sort();
  if (actualKeys.join("\u0000") !== [...componentKeys].sort().join("\u0000")) {
    throw new LocalStateGenerationError(
      "Prepared local state components have missing or unknown keys.",
    );
  }
  return {
    format: LOCAL_STATE_MANIFEST_FORMAT,
    storageVersion: LOCAL_STATE_STORAGE_VERSION,
    generationId: input.generationId,
    revision: input.revision,
    committedAt: input.committedAt,
    parentGenerationId: input.parentGenerationId,
    migrationSourceHash: input.migrationSourceHash,
    components: Object.fromEntries(
      componentKeys.map((key) => [
        key,
        {
          file: LOCAL_STATE_COMPONENT_FILES[key],
          bytes: input.components[key].bytes.byteLength,
          sha256: input.components[key].sha256,
        },
      ]),
    ) as LocalStateManifest["components"],
  };
}

async function verifyGenerationFiles(
  root: string,
  manifest: LocalStateManifest,
  io: LocalStateGenerationIo,
  verifier: LocalStateComponentVerifier,
): Promise<void> {
  const generationDirectory = io.join(
    root,
    LOCAL_STATE_GENERATIONS_DIRECTORY,
    manifest.generationId,
  );
  for (const key of componentKeys) {
    const expected = manifest.components[key];
    const path = io.join(generationDirectory, expected.file);
    if (!(await io.exists(path))) {
      throw new LocalStateGenerationError(
        `Local state component '${key}' is missing.`,
      );
    }
    const bytes = await io.read(path);
    if (bytes.byteLength !== expected.bytes) {
      throw new LocalStateGenerationError(
        `Local state component '${key}' has the wrong byte length.`,
      );
    }
    await verifier.verify(key, bytes, expected);
  }
  await verifier.finish?.(manifest);
}

export async function readLocalStateGenerationFromPointerFile(
  root: string,
  pointerFile: string,
  io: LocalStateGenerationIo,
  verifier: LocalStateComponentVerifier,
): Promise<PublishedLocalStateGeneration> {
  const pointerPath = io.join(root, pointerFile);
  const current = (await io.exists(pointerPath))
    ? {
        pointer: parseLocalStatePointer(await readText(io, pointerPath)),
        bytes: await io.read(pointerPath),
      }
    : undefined;
  if (!current) {
    throw new LocalStateGenerationError("The local state pointer is missing.");
  }
  const manifestPath = io.join(
    root,
    LOCAL_STATE_GENERATIONS_DIRECTORY,
    current.pointer.currentGenerationId,
    LOCAL_STATE_MANIFEST_FILE,
  );
  if (!(await io.exists(manifestPath))) {
    throw new LocalStateGenerationError(
      "The local state generation manifest is missing.",
    );
  }
  const manifest = parseLocalStateManifest(await readText(io, manifestPath));
  if (
    manifest.generationId !== current.pointer.currentGenerationId ||
    manifest.parentGenerationId !== current.pointer.previousGenerationId ||
    manifest.revision !== current.pointer.currentRevision
  ) {
    throw new LocalStateGenerationError(
      "The local state pointer does not match its generation manifest.",
    );
  }
  await verifyGenerationFiles(root, manifest, io, verifier);
  return { manifest, pointer: current.pointer };
}

export async function restorePreviousLocalStatePointer(
  root: string,
  io: LocalStateGenerationIo,
): Promise<LocalStatePointer> {
  const previousPath = io.join(root, LOCAL_STATE_PREVIOUS_POINTER_FILE);
  const bytes = await io.read(previousPath);
  const expected = parseLocalStatePointer(decoder.decode(bytes));
  const currentPath = io.join(root, LOCAL_STATE_CURRENT_FILE);
  await writeFlushed(io, currentPath, bytes);
  const restored = parseLocalStatePointer(await readText(io, currentPath));
  if (!samePointer(restored, expected)) {
    throw new LocalStateGenerationError(
      "The restored local state pointer differs from its verified backup.",
    );
  }
  return restored;
}

export async function listUnreferencedLocalStateGenerations(
  root: string,
  io: LocalStateGenerationIo,
  retainedGenerationIds: ReadonlySet<string>,
): Promise<string[]> {
  if (!io.listDirectory) return [];
  const generations = io.join(root, LOCAL_STATE_GENERATIONS_DIRECTORY);
  if (!(await io.exists(generations))) return [];
  const unreferenced: string[] = [];
  for (const child of await io.listDirectory(generations)) {
    const name = child.split(/[\\/]/).at(-1) || "";
    if (
      !isCanonicalLocalStateGenerationId(name) ||
      retainedGenerationIds.has(name)
    ) {
      continue;
    }
    unreferenced.push(name);
  }
  return unreferenced;
}

export async function removeUnreferencedLocalStateGenerations(
  root: string,
  io: LocalStateGenerationIo,
  retainedGenerationIds: ReadonlySet<string>,
): Promise<string[]> {
  if (!io.removeDirectory) return [];
  const generations = io.join(root, LOCAL_STATE_GENERATIONS_DIRECTORY);
  const removed: string[] = [];
  for (const name of await listUnreferencedLocalStateGenerations(
    root,
    io,
    retainedGenerationIds,
  )) {
    await io.removeDirectory(io.join(generations, name));
    removed.push(name);
  }
  return removed;
}

export async function publishLocalStateGeneration(
  input: PublishLocalStateGenerationInput,
  io: LocalStateGenerationIo,
  verifier: LocalStateComponentVerifier,
): Promise<PublishedLocalStateGeneration> {
  // Serialize before using generationId as a path component. Strict schema
  // validation rejects noncanonical IDs and all path syntax.
  const manifestText = serializeLocalStateManifest(buildManifest(input));
  const expectedManifest = parseLocalStateManifest(manifestText);
  await assertLocalStateCapacity(input.root, input.components, io);
  const initialCurrent = await readPointerIfPresent(input.root, io);
  assertPointerPrecondition(initialCurrent?.pointer, input);
  const generations = io.join(input.root, LOCAL_STATE_GENERATIONS_DIRECTORY);
  const generationDirectory = io.join(generations, input.generationId);
  let manifest: LocalStateManifest;
  let current:
    { pointer: LocalStatePointer; bytes: Uint8Array<ArrayBuffer> } | undefined;
  let candidateCreated = false;
  try {
    await io.makeDirectory(input.root);
    await io.makeDirectory(generations);
    if (await io.exists(generationDirectory)) {
      throw new LocalStateGenerationError(
        "The candidate local state generation already exists.",
      );
    }
    await io.makeDirectory(generationDirectory);
    candidateCreated = true;

    for (const key of componentKeys) {
      const path = io.join(
        generationDirectory,
        LOCAL_STATE_COMPONENT_FILES[key],
      );
      await writeFlushed(io, path, input.components[key].bytes);
    }
    await verifyGenerationFiles(input.root, expectedManifest, io, verifier);

    const manifestPath = io.join(
      generationDirectory,
      LOCAL_STATE_MANIFEST_FILE,
    );
    await writeFlushed(io, manifestPath, encoder.encode(manifestText));
    manifest = parseLocalStateManifest(await readText(io, manifestPath));
    if (manifest.checksum !== expectedManifest.checksum) {
      throw new LocalStateGenerationError(
        "The local state manifest readback differs from the prepared manifest.",
      );
    }

    current = await readPointerIfPresent(input.root, io);
    assertPointerPrecondition(current?.pointer, input);
    if (
      (initialCurrent === undefined) !== (current === undefined) ||
      (initialCurrent &&
        current &&
        !samePointer(initialCurrent.pointer, current.pointer))
    ) {
      throw new LocalStateGenerationError(
        "The local state pointer changed while preparing a generation.",
      );
    }
    if (current) {
      const backupPath = io.join(input.root, LOCAL_STATE_PREVIOUS_POINTER_FILE);
      await writeFlushed(io, backupPath, current.bytes);
      const backup = parseLocalStatePointer(await readText(io, backupPath));
      if (!samePointer(backup, current.pointer)) {
        throw new LocalStateGenerationError(
          "The previous local state pointer backup could not be verified.",
        );
      }
    }
  } catch (error) {
    if (candidateCreated && io.removeDirectory) {
      try {
        await io.removeDirectory(generationDirectory);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          "The local state generation failed and its unused candidate directory could not be removed.",
          { cause: cleanupError },
        );
      }
    }
    throw error;
  }

  const pointerText = serializeLocalStatePointer({
    format: LOCAL_STATE_POINTER_FORMAT,
    storageVersion: LOCAL_STATE_STORAGE_VERSION,
    currentGenerationId: manifest.generationId,
    previousGenerationId: manifest.parentGenerationId,
    currentRevision: manifest.revision,
  });
  const expectedPointer = parseLocalStatePointer(pointerText);
  const pointerPath = io.join(input.root, LOCAL_STATE_CURRENT_FILE);
  try {
    await writeFlushed(io, pointerPath, encoder.encode(pointerText));
    const pointer = parseLocalStatePointer(await readText(io, pointerPath));
    if (!samePointer(pointer, expectedPointer)) {
      throw new LocalStateGenerationError(
        "The new local state pointer readback differs from the prepared pointer.",
      );
    }
    return {
      manifest,
      pointer,
      ...(initialCurrent?.pointer.previousGenerationId
        ? {
            staleGenerationId: initialCurrent.pointer.previousGenerationId,
          }
        : {}),
    };
  } catch (error) {
    throw new LocalStateCommitIndeterminateError({ cause: error });
  }
}

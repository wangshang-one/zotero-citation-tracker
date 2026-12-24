import {
  MAX_SYNC_PAPERS,
  MAX_SYNC_TARGETS,
  canonicalUtcTimestamp,
  normalizeSyncOpenAlexWorkId,
} from "./syncPrimitives";

const MAX_LOCAL_WORK_IDS_PER_SEED = 1_000_000;
const ZOTERO_KEY_PATTERN = /^[A-Z0-9]{8}$/;

export interface LocalMonitoredPaperEntry {
  libraryID: number;
  key: string;
  title: string;
  addedAt: string;
}

export interface LocalMonitoredCollectionEntry {
  libraryID: number;
  key: string;
  name: string;
  addedAt: string;
}

export interface LocalCitationSeedValue {
  seenWorkIds: string[];
  unreadWorkIds?: string[];
  initializedAt: string;
  lastCheckedAt: string;
  totalCount?: number;
  zoteroItem?: {
    libraryID: number;
    key: string;
    title: string;
    doi: string;
  };
}

export interface LocalCitationStateValue {
  version: 1;
  seeds: Record<string, LocalCitationSeedValue>;
}

export class LocalStateValidationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LocalStateValidationError";
  }
}

function invalid(path: string, detail: string): never {
  throw new LocalStateValidationError(`${path}: ${detail}`);
}

function objectValue(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return invalid(path, "expected an object.");
  }
  return value as Record<string, unknown>;
}

function exactKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
  path: string,
): void {
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) invalid(path, `unknown field '${key}'.`);
  }
  for (const key of required) {
    if (!(key in value)) invalid(path, `missing field '${key}'.`);
  }
}

function boundedString(
  value: unknown,
  path: string,
  maxLength: number,
): string {
  if (typeof value !== "string" || value.length > maxLength) {
    return invalid(path, `expected a string no longer than ${maxLength}.`);
  }
  return value;
}

function positiveInteger(value: unknown, path: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1) {
    return invalid(path, "expected a positive safe integer.");
  }
  return value as number;
}

function nonNegativeInteger(value: unknown, path: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    return invalid(path, "expected a non-negative safe integer.");
  }
  return value as number;
}

function zoteroKey(value: unknown, path: string): string {
  const key = boundedString(value, path, 8);
  return ZOTERO_KEY_PATTERN.test(key)
    ? key
    : invalid(path, "expected a canonical eight-character Zotero key.");
}

function canonicalTimestamp(value: unknown, path: string): string {
  return (
    canonicalUtcTimestamp(value) ??
    invalid(path, "expected a canonical UTC timestamp.")
  );
}

function parseJsonObject(
  content: string,
  path: string,
): Record<string, unknown> {
  try {
    return objectValue(JSON.parse(content), path);
  } catch (error) {
    if (error instanceof LocalStateValidationError) throw error;
    throw new LocalStateValidationError(`${path}: invalid JSON.`, {
      cause: error,
    });
  }
}

function monitoringEntry(
  value: unknown,
  property: "papers" | "collections",
  index: number,
): LocalMonitoredPaperEntry | LocalMonitoredCollectionEntry {
  const path = `${property}[${index}]`;
  const entry = objectValue(value, path);
  const label = property === "papers" ? "title" : "name";
  exactKeys(entry, ["libraryID", "key", label, "addedAt"], [], path);
  const common = {
    libraryID: positiveInteger(entry.libraryID, `${path}.libraryID`),
    key: zoteroKey(entry.key, `${path}.key`),
    addedAt: canonicalTimestamp(entry.addedAt, `${path}.addedAt`),
  };
  return property === "papers"
    ? {
        ...common,
        title: boundedString(entry.title, `${path}.title`, 10_000),
      }
    : {
        ...common,
        name: boundedString(entry.name, `${path}.name`, 10_000),
      };
}

export function parseLocalMonitoringPreference(
  content: string,
  property: "papers",
): LocalMonitoredPaperEntry[];
export function parseLocalMonitoringPreference(
  content: string,
  property: "collections",
): LocalMonitoredCollectionEntry[];
export function parseLocalMonitoringPreference(
  content: string,
  property: "papers" | "collections",
): Array<LocalMonitoredPaperEntry | LocalMonitoredCollectionEntry> {
  if (!content) return [];
  const root = parseJsonObject(content, `local ${property}`);
  exactKeys(root, [property], [], `local ${property}`);
  const values = root[property];
  if (!Array.isArray(values) || values.length > MAX_SYNC_TARGETS) {
    return invalid(
      `local ${property}.${property}`,
      `expected an array of at most ${MAX_SYNC_TARGETS} entries.`,
    );
  }
  const seen = new Set<string>();
  return values.map((value, index) => {
    const entry = monitoringEntry(value, property, index);
    const reference = `${entry.libraryID}:${entry.key}`;
    if (seen.has(reference)) {
      return invalid(
        `${property}[${index}]`,
        `duplicate reference '${reference}'.`,
      );
    }
    seen.add(reference);
    return entry;
  });
}

function workIds(value: unknown, path: string): string[] {
  if (!Array.isArray(value) || value.length > MAX_LOCAL_WORK_IDS_PER_SEED) {
    return invalid(
      path,
      `expected an array of at most ${MAX_LOCAL_WORK_IDS_PER_SEED} work IDs.`,
    );
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    if (typeof value[index] !== "string") {
      return invalid(`${path}[${index}]`, "expected an OpenAlex work ID.");
    }
    const id = normalizeSyncOpenAlexWorkId(value[index]);
    if (id !== value[index] || seen.has(id)) {
      return invalid(
        `${path}[${index}]`,
        "expected a unique canonical work ID.",
      );
    }
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function citationSeed(
  value: unknown,
  path: string,
): LocalCitationSeedValue {
  const seed = objectValue(value, path);
  exactKeys(
    seed,
    ["seenWorkIds", "initializedAt", "lastCheckedAt"],
    ["unreadWorkIds", "totalCount", "zoteroItem"],
    path,
  );
  const seenWorkIds = workIds(seed.seenWorkIds, `${path}.seenWorkIds`);
  const unreadWorkIds =
    seed.unreadWorkIds === undefined
      ? undefined
      : workIds(seed.unreadWorkIds, `${path}.unreadWorkIds`);
  const seen = new Set(seenWorkIds);
  if (unreadWorkIds?.some((id) => !seen.has(id))) {
    return invalid(
      `${path}.unreadWorkIds`,
      "expected a subset of seenWorkIds.",
    );
  }
  const initializedAt = canonicalTimestamp(
    seed.initializedAt,
    `${path}.initializedAt`,
  );
  const lastCheckedAt = canonicalTimestamp(
    seed.lastCheckedAt,
    `${path}.lastCheckedAt`,
  );
  if (initializedAt > lastCheckedAt) {
    return invalid(path, "initializedAt must not be later than lastCheckedAt.");
  }

  let zoteroItem: LocalCitationSeedValue["zoteroItem"];
  if (seed.zoteroItem !== undefined) {
    const item = objectValue(seed.zoteroItem, `${path}.zoteroItem`);
    exactKeys(
      item,
      ["libraryID", "key", "title", "doi"],
      [],
      `${path}.zoteroItem`,
    );
    zoteroItem = {
      libraryID: positiveInteger(
        item.libraryID,
        `${path}.zoteroItem.libraryID`,
      ),
      key: zoteroKey(item.key, `${path}.zoteroItem.key`),
      title: boundedString(item.title, `${path}.zoteroItem.title`, 10_000),
      doi: boundedString(item.doi, `${path}.zoteroItem.doi`, 2_048),
    };
  }
  return {
    seenWorkIds,
    unreadWorkIds,
    initializedAt,
    lastCheckedAt,
    totalCount:
      seed.totalCount === undefined
        ? undefined
        : nonNegativeInteger(seed.totalCount, `${path}.totalCount`),
    zoteroItem,
  };
}

export function parseLocalCitationState(
  content: string,
): LocalCitationStateValue {
  if (!content) return { version: 1, seeds: {} };
  const root = parseJsonObject(content, "local citation state");
  exactKeys(root, ["version", "seeds"], [], "local citation state");
  if (root.version !== 1) {
    return invalid("local citation state.version", "expected version 1.");
  }
  const rawSeeds = objectValue(root.seeds, "local citation state.seeds");
  if (Object.keys(rawSeeds).length > MAX_SYNC_PAPERS) {
    return invalid(
      "local citation state.seeds",
      `expected at most ${MAX_SYNC_PAPERS} citation seeds.`,
    );
  }
  const seeds: Record<string, LocalCitationSeedValue> = {};
  for (const [rawId, value] of Object.entries(rawSeeds)) {
    const seedId = normalizeSyncOpenAlexWorkId(rawId);
    if (seedId !== rawId || seedId in seeds) {
      return invalid(
        `local citation state.seeds.${rawId}`,
        "expected a unique canonical seed ID.",
      );
    }
    seeds[seedId] = citationSeed(value, `local citation state.seeds.${seedId}`);
  }
  return { version: 1, seeds };
}

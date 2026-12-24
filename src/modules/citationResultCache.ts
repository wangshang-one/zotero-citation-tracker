import type { CitationItemIdentity } from "./itemCitationState";
import { beginTrackerCacheWrite } from "./trackerReadRevisions";
import { normalizeOpenAlexWorkIds } from "./openAlexWorkIds";
import {
  CitationResultCacheValidationError,
  createCitationResultCacheEntry,
  parseCitationResultCacheEntry,
  citationResultCacheIdentity,
  type CitationResultCacheEntry,
  type CitationResultCacheWrite,
  type CitationResultCacheIO,
} from "./citationResultCacheData";
export {
  CITATION_RESULT_CACHE_VERSION,
  CitationResultCacheValidationError,
  createCitationResultCacheEntry,
  parseCitationResultCacheEntry,
  type CitationResultCacheEntry,
  type CitationResultCacheWrite,
  type CitationResultCacheIO,
} from "./citationResultCacheData";

const zoteroCitationResultCacheIO: CitationResultCacheIO = {
  joinPath: (directory, filename) => PathUtils.join(directory, filename),
  ensureDirectory: async (path) => {
    await IOUtils.makeDirectory(path, {
      createAncestors: true,
      ignoreExisting: true,
    });
  },
  exists: IOUtils.exists,
  read: IOUtils.readUTF8,
  writeAtomic: async (path, content) => {
    await IOUtils.writeUTF8(path, content, {
      flush: true,
      tmpPath: `${path}.tmp`,
    });
  },
};

export class CitationResultCacheStore {
  constructor(
    private readonly directory: string,
    private readonly io: CitationResultCacheIO,
  ) {}

  private pathFor(
    seedOpenAlexId: string,
    target?: CitationItemIdentity,
  ): string {
    const normalized = normalizeOpenAlexWorkIds([seedOpenAlexId])[0];
    return this.io.joinPath(
      this.directory,
      `${target ? citationResultCacheIdentity(normalized, target) : normalized}.json`,
    );
  }

  async read(
    seedOpenAlexId: string,
    target: CitationItemIdentity,
  ): Promise<CitationResultCacheEntry | null> {
    let path = this.pathFor(seedOpenAlexId, target);
    if (!(await this.io.exists(path))) path = this.pathFor(seedOpenAlexId);
    if (!(await this.io.exists(path))) return null;
    const entry = parseCitationResultCacheEntry(await this.io.read(path));
    const expectedSeed = normalizeOpenAlexWorkIds([seedOpenAlexId])[0];
    const actualSeed = normalizeOpenAlexWorkIds([entry.seedOpenAlexId])[0];
    if (actualSeed !== expectedSeed) {
      throw new CitationResultCacheValidationError(
        "Citation result cache seed does not match its file.",
      );
    }
    if (
      entry.target.libraryID !== target.libraryID ||
      entry.target.itemKey !== target.key
    )
      return null;
    return entry;
  }

  async write(entry: CitationResultCacheEntry): Promise<void> {
    const validated = parseCitationResultCacheEntry(JSON.stringify(entry));
    const finish = beginTrackerCacheWrite();
    try {
      await this.io.ensureDirectory(this.directory);
      await this.io.writeAtomic(
        this.pathFor(validated.seedOpenAlexId, {
          libraryID: validated.target.libraryID,
          key: validated.target.itemKey,
        }),
        `${JSON.stringify(validated)}\n`,
      );
    } finally {
      finish();
    }
  }
}

function defaultCitationResultCacheStore(): CitationResultCacheStore {
  return new CitationResultCacheStore(
    PathUtils.join(
      PathUtils.profileDir,
      "citation-tracker",
      "openalex-results-v1",
    ),
    zoteroCitationResultCacheIO,
  );
}

function safelyLogCacheError(error: unknown): void {
  try {
    Zotero.logError(error as Error);
  } catch {
    // Cache diagnostics must never affect citation monitoring.
  }
}

export async function readCitationResultCache(
  seedOpenAlexId: string,
  target: CitationItemIdentity,
  store?: CitationResultCacheStore,
): Promise<CitationResultCacheEntry | null> {
  try {
    return await (store || defaultCitationResultCacheStore()).read(
      seedOpenAlexId,
      target,
    );
  } catch (error) {
    safelyLogCacheError(error);
    return null;
  }
}

/**
 * Returns cached work metadata only when it belongs to the exact canonical
 * citation check currently visible to the caller. Local cache files are an
 * optional rendering aid and must never supersede canonical citation state.
 */
export async function readCurrentCitationResultCache(
  seedOpenAlexId: string,
  lastCheckedAt: string,
  target: CitationItemIdentity,
  store?: CitationResultCacheStore,
): Promise<CitationResultCacheEntry | null> {
  const entry = await readCitationResultCache(seedOpenAlexId, target, store);
  return entry?.checkedAt === lastCheckedAt ? entry : null;
}

const cacheWriteTails = new Map<string, Promise<void>>();

function enqueueCacheWrite(
  seed: string,
  write: () => Promise<void>,
): Promise<void> {
  const previous = cacheWriteTails.get(seed) || Promise.resolve();
  const current = previous.catch(() => undefined).then(write);
  cacheWriteTails.set(seed, current);
  return current.finally(() => {
    if (cacheWriteTails.get(seed) === current) {
      cacheWriteTails.delete(seed);
    }
  });
}

export async function persistCitationResultCacheWrites(
  writes: CitationResultCacheWrite[],
  store?: CitationResultCacheStore,
): Promise<void> {
  let cacheStore: CitationResultCacheStore;
  try {
    cacheStore = store || defaultCitationResultCacheStore();
  } catch (error) {
    safelyLogCacheError(error);
    return;
  }
  const entriesBySeed = new Map<string, CitationResultCacheEntry>();
  for (const write of writes) {
    try {
      const entry = createCitationResultCacheEntry(write);
      const seed = normalizeOpenAlexWorkIds([entry.seedOpenAlexId])[0];
      entriesBySeed.set(
        citationResultCacheIdentity(seed, {
          libraryID: entry.target.libraryID,
          key: entry.target.itemKey,
        }),
        entry,
      );
    } catch (error) {
      safelyLogCacheError(error);
    }
  }

  await Promise.all(
    [...entriesBySeed].map(([seed, entry]) =>
      enqueueCacheWrite(seed, async () => {
        try {
          await cacheStore.write(entry);
        } catch (error) {
          safelyLogCacheError(error);
        }
      }),
    ),
  );
}

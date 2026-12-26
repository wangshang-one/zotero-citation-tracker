import {
  admitAutomaticOpenAlexRequests,
  OpenAlexRequestCancelledError,
} from "./openalex";
import { OpenAlexRelationshipReader } from "./openAlexRelationships";
import {
  RelationshipFactCache,
  relationshipSize,
  type WorkSnapshot,
} from "./relationshipCache";
import {
  RelationshipCapacityError,
  RelationshipReadQueue,
} from "./relationshipQueue";
import {
  relationshipIds,
  relationshipWorkId,
  type RelationshipIdentity,
  type RelationshipProfile,
} from "./relationshipData";

/** Asked when a request leaves the computer, each repetition included; a
 * refusal cancels it. */
export type RequestAdmission = () => boolean;

/** A fresh service is owned by each plugin lifetime, never by its first window. */
export class RelationshipService {
  private readonly queue = new RelationshipReadQueue();
  private readonly cache = new RelationshipFactCache();
  private readonly owners = new Map<
    object,
    { dispose: () => void; evict?: () => void; units: number }
  >();
  private retainedUnits = 0;
  private disposed = false;

  constructor(
    private readonly reader = new OpenAlexRelationshipReader(),
    private readonly maxRetainedUnits = 4_000_000,
  ) {}

  register(owner: object, dispose: () => void, evict?: () => void): () => void {
    this.check();
    if (this.owners.has(owner))
      throw new Error("Relationship session already registered.");
    this.owners.set(owner, { dispose, evict, units: 0 });
    return () => {
      const entry = this.owners.get(owner);
      if (entry) this.retainedUnits -= entry.units;
      this.owners.delete(owner);
    };
  }

  touch(owner: object): void {
    const entry = this.owners.get(owner);
    if (entry) {
      this.owners.delete(owner);
      this.owners.set(owner, entry);
    }
  }

  reserve(owner: object, value: unknown): void {
    this.check();
    const entry = this.owners.get(owner);
    if (!entry) throw new OpenAlexRequestCancelledError();
    const units = relationshipSize(value);
    if (this.retainedUnits - entry.units + units > this.maxRetainedUnits) {
      for (const [candidate, retained] of [...this.owners]) {
        if (candidate !== owner) retained.evict?.();
        if (this.retainedUnits - entry.units + units <= this.maxRetainedUnits)
          break;
      }
    }
    if (this.retainedUnits - entry.units + units > this.maxRetainedUnits)
      throw new RelationshipCapacityError();
    this.retainedUnits += units - entry.units;
    entry.units = units;
  }

  async getWork(
    target: RelationshipIdentity,
    profile: RelationshipProfile,
    signal?: AbortSignal,
    refresh = false,
    admit?: RequestAdmission,
  ): Promise<WorkSnapshot> {
    this.check(signal);
    const captured = { ...target };
    // DOI aliases are intentionally not cached here: local identity revisions belong to sessions.
    const cached =
      !refresh && target.kind === "id"
        ? this.cache.get(relationshipWorkId(target.value), profile)
        : undefined;
    if (cached) return cached;
    const result = await this.read(
      (owned) => this.reader.getWork(captured, profile, owned),
      signal,
      admit,
    );
    this.check(signal);
    this.cache.put(result, profile);
    return result;
  }

  async getMetadata(ids: readonly string[], signal?: AbortSignal) {
    return this.getWorks(ids, "metadata", signal);
  }

  async getWorks(
    ids: readonly string[],
    profile: RelationshipProfile,
    signal?: AbortSignal,
    refresh = false,
    admit?: RequestAdmission,
  ): Promise<{
    works: readonly WorkSnapshot[];
    missingIds: readonly string[];
  }> {
    this.check(signal);
    const requested = relationshipIds(ids);
    if (requested.length > 100) throw new RelationshipCapacityError();
    const found = new Map<string, WorkSnapshot>();
    for (const id of requested) {
      const value = !refresh && this.cache.get(id, profile);
      if (value) found.set(id, value);
    }
    const missing = requested.filter((id) => !found.has(id));
    if (missing.length) {
      const result = await this.read(
        (owned) => this.reader.getWorksBatch(missing, profile, owned),
        signal,
        admit,
      );
      this.check(signal);
      for (const value of result.value.works) {
        const snapshot = Object.freeze({
          value,
          revision: result.revision,
          retrievedAt: result.retrievedAt,
        });
        this.cache.put(snapshot, profile);
        found.set(value.id, snapshot);
      }
    }
    return Object.freeze({
      works: Object.freeze(
        requested.flatMap((id) => (found.has(id) ? [found.get(id)!] : [])),
      ),
      missingIds: Object.freeze(requested.filter((id) => !found.has(id))),
    });
  }

  async getCitingPage(
    id: string,
    cursor: string,
    profile: RelationshipProfile,
    signal?: AbortSignal,
    admit?: RequestAdmission,
  ) {
    this.check(signal);
    const result = await this.read(
      (owned) => this.reader.getCitingPage(id, cursor, profile, owned),
      signal,
      admit,
    );
    this.check(signal);
    for (const value of result.value.works)
      this.cache.put(
        Object.freeze({
          value,
          revision: result.revision,
          retrievedAt: result.retrievedAt,
        }),
        profile,
      );
    return result;
  }

  dispose(): Promise<void> {
    if (!this.disposed) {
      this.disposed = true;
      for (const entry of [...this.owners.values()]) entry.dispose();
      this.owners.clear();
      this.retainedUnits = 0;
      this.cache.clear();
    }
    return this.queue.dispose();
  }

  private read<T>(
    read: (owned: AbortSignal) => Promise<T>,
    signal: AbortSignal | undefined,
    admit: RequestAdmission | undefined,
  ): Promise<T> {
    return this.queue.run((owned) => {
      if (admit) {
        if (!admit()) throw new OpenAlexRequestCancelledError();
        // The transport asks before every attempt; the first is admitted.
        let first = true;
        admitAutomaticOpenAlexRequests(owned, () => {
          const admitted = first || admit();
          first = false;
          return admitted;
        });
      }
      return read(owned);
    }, signal);
  }

  private check(signal?: AbortSignal): void {
    if (this.disposed || signal?.aborted)
      throw new OpenAlexRequestCancelledError();
  }
}

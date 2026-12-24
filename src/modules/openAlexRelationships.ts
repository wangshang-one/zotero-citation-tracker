import {
  OpenAlexRequestCancelledError,
  requestOpenAlexRelationshipData,
} from "./openalex";
import {
  parseRelationshipBatch,
  parseRelationshipPage,
  parseRelationshipWork,
  relationshipIds,
  relationshipDoi,
  relationshipQueryUrl,
  relationshipWorkId,
  RelationshipResponseError,
  type RelationshipBatch,
  type RelationshipIdentity,
  type RelationshipPage,
  type RelationshipProfile,
  type RelationshipQuery,
  type RelationshipSnapshot,
  type RelationshipWork,
} from "./relationshipData";

export type RelationshipTransport = (
  query: RelationshipQuery,
  signal?: AbortSignal,
) => Promise<unknown>;

/** One read per invocation. Session scheduling, caching and progressive loads live above this adapter. */
export class OpenAlexRelationshipReader {
  private revision = 0;

  constructor(
    private readonly request: RelationshipTransport = requestOpenAlexRelationshipData,
    private readonly now: () => number = Date.now,
  ) {}

  async getWork(
    target: RelationshipIdentity,
    profile: RelationshipProfile,
    signal?: AbortSignal,
  ): Promise<RelationshipSnapshot<RelationshipWork>> {
    const captured = {
      kind: target.kind,
      value:
        target.kind === "id"
          ? relationshipWorkId(target.value)
          : relationshipDoi(target.value),
    };
    const data = await this.read(
      { kind: "work", target: captured, profile },
      signal,
    );
    const work = parseRelationshipWork(data, profile);
    if (captured.kind === "id" && work.id !== captured.value)
      throw new RelationshipResponseError();
    if (captured.kind === "doi" && work.doi) {
      try {
        if (relationshipDoi(work.doi) !== captured.value)
          throw new RelationshipResponseError();
      } catch {
        throw new RelationshipResponseError();
      }
    }
    return this.snapshot(work);
  }

  async getWorksBatch(
    ids: readonly string[],
    profile: RelationshipProfile = "metadata",
    signal?: AbortSignal,
  ): Promise<RelationshipSnapshot<RelationshipBatch>> {
    this.check(signal);
    const requested = relationshipIds(ids);
    if (requested.length > 100)
      throw new Error(
        "A relationship batch accepts at most 100 unique work IDs.",
      );
    if (!requested.length)
      return this.snapshot(
        Object.freeze({
          works: Object.freeze([]),
          missingIds: Object.freeze([]),
        }),
      );
    const data = await this.read(
      { kind: "batch", ids: requested, profile },
      signal,
    );
    return this.snapshot(parseRelationshipBatch(data, requested, profile));
  }

  async getCitingPage(
    id: string,
    cursor = "*",
    profile: RelationshipProfile = "metadata",
    signal?: AbortSignal,
  ): Promise<RelationshipSnapshot<RelationshipPage>> {
    const data = await this.read(
      { kind: "citing", id: relationshipWorkId(id), cursor, profile },
      signal,
    );
    return this.snapshot(parseRelationshipPage(data, cursor, profile));
  }

  private async read(
    query: RelationshipQuery,
    signal?: AbortSignal,
  ): Promise<unknown> {
    this.check(signal);
    relationshipQueryUrl(query);
    let response: unknown;
    try {
      response = await this.request(query, signal);
    } catch (error) {
      this.check(signal);
      throw error;
    }
    this.check(signal);
    return response;
  }

  private check(signal?: AbortSignal): void {
    if (signal?.aborted) throw new OpenAlexRequestCancelledError();
  }

  private snapshot<T>(value: T): RelationshipSnapshot<T> {
    return Object.freeze({
      value,
      retrievedAt: this.now(),
      revision: ++this.revision,
    });
  }
}

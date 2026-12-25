import {
  canonicalUtcTimestamp,
  normalizeZoteroObjectPath,
} from "../syncPrimitives";
import { normalizeSyncUuid } from "../syncUuid";
import {
  StoreInputError,
  type Coverage,
  type LibraryMove,
  type RecordBatch,
  type Stamp,
  type WorkFacts,
} from "./contract";

export function requireValid(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new StoreInputError(message);
}

export function objectPath(path: string, kind: "paper" | "collection"): void {
  requireValid(typeof path === "string", "Invalid object path");
  const local = kind === "paper" ? "items" : "collections";
  if (
    new RegExp(`^users/local/[A-Za-z0-9]{8}/${local}/[A-Z0-9]{8}$`).test(path)
  )
    return;
  try {
    if (normalizeZoteroObjectPath(path, kind) === path) return;
  } catch {
    // The store requires canonical paths, including the object kind.
  }
  throw new StoreInputError("Invalid object path: " + path);
}

// Work IDs and times: the store takes exactly the values that the server takes
// (supabase/sync/citation_tracker_sync.sql), or an outbox entry could be refused for
// ever and hold up every later one.

export function workId(value: string): void {
  requireValid(
    typeof value === "string" && /^W(?:0|[1-9]\d{0,17})$/.test(value),
    "Invalid work ID",
  );
}

export function timestamp(value: string): void {
  requireValid(
    canonicalUtcTimestamp(value) && /^(?!0000)\d{4}-/.test(value),
    "Invalid timestamp",
  );
}

export function count(value: number): void {
  requireValid(Number.isSafeInteger(value) && value >= 0, "Invalid count");
}

export function boolean(value: boolean): void {
  requireValid(typeof value === "boolean", "Invalid boolean");
}

export function stamp(value: Stamp): void {
  requireValid(
    value &&
      Number.isSafeInteger(value.sequence) &&
      value.sequence > 0 &&
      typeof value.writer === "string" &&
      normalizeSyncUuid(value.writer) === value.writer,
    "Invalid stamp",
  );
}

export const COVERAGE_FIELDS = [
  "source",
  "identifier",
  "status",
  "reason",
  "assessedAt",
  "nextRecheckAt",
  "seedOpenAlexId",
] as const satisfies (keyof Coverage)[];
export const FACTS_FIELDS = [
  "title",
  "firstAuthor",
  "publicationDate",
  "sourceId",
  "sourceName",
  "doi",
] as const satisfies (keyof WorkFacts)[];

export function coverage(value: Coverage): void {
  requireValid(
    value &&
      value.source === "openalex" &&
      (value.identifier === null || typeof value.identifier === "string") &&
      ["supported", "temporarily-unavailable", "unsupported"].includes(
        value.status,
      ),
    "Invalid coverage",
  );
  if (value.reason !== undefined)
    requireValid(
      [
        "missing-doi",
        "invalid-doi",
        "openalex-not-found",
        "source-excludes-item-type",
      ].includes(value.reason),
      "Invalid coverage reason",
    );
  timestamp(value.assessedAt);
  if (value.nextRecheckAt !== undefined) timestamp(value.nextRecheckAt);
  if (value.seedOpenAlexId !== undefined) workId(value.seedOpenAlexId);
}

export function facts(value: WorkFacts): void {
  requireValid(
    value &&
      FACTS_FIELDS.every(
        (key) => value[key] === null || typeof value[key] === "string",
      ),
    "Invalid work facts",
  );
}

/** Only the fields that the server knows, without the characters that it cannot
 * hold: U+0000 and half surrogate pairs. Every text enters the store through this
 * function. */
export function cleaned<T extends Coverage | WorkFacts>(
  value: T,
  fields: readonly (keyof T)[],
): T {
  return Object.fromEntries(
    fields
      .filter((key) => value[key] !== undefined)
      .map((key) => {
        const field = value[key];
        return [
          key,
          typeof field === "string"
            ? field.replace(/\0|\p{Surrogate}/gu, "")
            : field,
        ];
      }),
  ) as unknown as T;
}

export function libraryMove(move: LibraryMove): void {
  const library =
    /^(?:(?:users|groups)\/[1-9]\d*|users\/local\/[A-Za-z0-9]{8})$/;
  requireValid(
    move &&
      typeof move.from === "string" &&
      typeof move.to === "string" &&
      library.test(move.from) &&
      library.test(move.to) &&
      move.from !== move.to &&
      [move.from, move.to].every(
        (path) =>
          path.startsWith("users/local/") ||
          Number.isSafeInteger(Number(path.split("/")[1])),
      ),
    "Invalid library move",
  );
}

export function batchShape(batch: RecordBatch): void {
  requireValid(
    batch && typeof batch === "object" && !Array.isArray(batch),
    "Invalid record batch",
  );
  const kinds = ["collections", "papers", "relationships", "works"];
  for (const [kind, rows] of Object.entries(batch)) {
    // From a newer version. Without its rows the cursor would pass them.
    requireValid(kinds.includes(kind), "Unknown record kind");
    requireValid(
      rows === undefined || Array.isArray(rows),
      "Invalid record array",
    );
  }
}

export function validateBatch(batch: RecordBatch): void {
  batchShape(batch);
  for (const row of batch.collections ?? []) {
    requireValid(row && row.monitored, "Invalid collection record");
    objectPath(row.path, "collection");
    stamp(row.monitored.stamp);
    boolean(row.monitored.value);
  }
  for (const row of batch.papers ?? []) {
    requireValid(row, "Invalid paper record");
    objectPath(row.path, "paper");
    if (row.monitored !== undefined) {
      requireValid(row.monitored, "Invalid monitored value");
      stamp(row.monitored.stamp);
      boolean(row.monitored.value);
    }
    if (row.seed !== undefined) workId(row.seed);
    if (row.startedAt !== undefined) timestamp(row.startedAt);
    if (row.coverage !== undefined) {
      requireValid(row.coverage, "Invalid stamped coverage");
      stamp(row.coverage.stamp);
      coverage(row.coverage.value);
    }
    if (row.lastCheck !== undefined) {
      requireValid(
        row.lastCheck &&
          row.lastCheck.value &&
          Array.isArray(row.lastCheck.value.missing),
        "Invalid complete check",
      );
      stamp(row.lastCheck.stamp);
      const value = row.lastCheck.value;
      timestamp(value.at);
      count(value.totalCount);
      for (const [i, id] of value.missing.entries()) {
        workId(id);
        requireValid(
          i === 0 || id > value.missing[i - 1],
          "Missing works are not sorted and unique",
        );
      }
    }
  }
  for (const row of batch.relationships ?? []) {
    requireValid(row, "Invalid relationship");
    objectPath(row.paper, "paper");
    workId(row.work);
    timestamp(row.firstSeen);
    boolean(row.alert);
  }
  for (const row of batch.works ?? []) {
    requireValid(row, "Invalid work");
    workId(row.id);
    if (row.mark !== undefined) {
      requireValid(row.mark, "Invalid mark");
      stamp(row.mark.stamp);
      boolean(row.mark.value);
    }
    if (row.facts !== undefined) {
      requireValid(row.facts, "Invalid stamped facts");
      stamp(row.facts.stamp);
      facts(row.facts.value);
    }
  }
}

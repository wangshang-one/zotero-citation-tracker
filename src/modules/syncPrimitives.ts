export const MAX_SYNC_DOCUMENT_BYTES = 25 * 1024 * 1024;
export const MAX_SYNC_TARGETS = 100_000;
export const MAX_SYNC_PAPERS = 100_000;

export type SyncTargetKind = "paper" | "collection";

function invalid(path: string, detail: string): never {
  throw new Error(`${path}: ${detail}`);
}

function expectedPathSegment(kind: SyncTargetKind): "items" | "collections" {
  return kind === "paper" ? "items" : "collections";
}

export function createZoteroObjectPath(
  libraryPath: string,
  kind: SyncTargetKind,
  objectKey: string,
): string {
  return normalizeZoteroObjectPath(
    `${libraryPath}/${expectedPathSegment(kind)}/${objectKey}`,
    kind,
  );
}

export function normalizeZoteroObjectPath(
  value: string,
  expectedKind?: SyncTargetKind,
): string {
  const path = value.trim();
  const match =
    /^(users|groups)\/([1-9]\d*)\/(items|collections)\/([a-z0-9]{8})$/i.exec(
      path,
    );
  if (!match) {
    return invalid(
      "Zotero object path",
      "expected users/<id>/items/<key>, users/<id>/collections/<key>, " +
        "groups/<id>/items/<key>, or groups/<id>/collections/<key>.",
    );
  }

  const libraryType = match[1].toLowerCase();
  const libraryTypeId = match[2];
  const objectType = match[3].toLowerCase() as "items" | "collections";
  const objectKey = match[4].toUpperCase();

  if (!Number.isSafeInteger(Number(libraryTypeId))) {
    return invalid("Zotero object path", "library ID is too large.");
  }
  if (expectedKind && objectType !== expectedPathSegment(expectedKind)) {
    return invalid(
      "Zotero object path",
      `expected a ${expectedKind} path, received '${objectType}'.`,
    );
  }

  return `${libraryType}/${libraryTypeId}/${objectType}/${objectKey}`;
}

export function normalizeSyncOpenAlexWorkId(value: string): string {
  const workId = value.trim().toUpperCase();
  if (!/^W\d+$/.test(workId)) {
    return invalid(
      "OpenAlex work ID",
      "expected a short ID such as W123456789.",
    );
  }
  return workId;
}

/**
 * The one canonical-UTC rule, kept in one place because seven validators
 * enforce it: a timestamp is a string that survives a `Date` round trip
 * unchanged, so `2026-09-24T00:00:00.000Z` passes and `2026-09-24T00:00:00Z`,
 * a local offset or a parseable-but-different spelling does not. Callers
 * decide what to do with a rejection, which is why this reports one rather
 * than throwing: each validation layer has its own error type and wording.
 */
export function canonicalUtcTimestamp(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return undefined;
  const canonical = new Date(milliseconds).toISOString();
  return canonical === value ? canonical : undefined;
}

/**
 * The same JSON with every object's keys in sorted order, so two equal
 * documents serialize to the same bytes and hash alike. Arrays keep their
 * order: it carries meaning.
 */
export function sortedJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedJson);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => [key, sortedJson((value as Record<string, unknown>)[key])]),
  );
}

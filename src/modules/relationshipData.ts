/** Read-only source facts. These types contain no monitoring or window state. */
export type RelationshipProfile = "metadata" | "references";
export type RelationshipIdentity =
  { kind: "id"; value: string } | { kind: "doi"; value: string };

export type RelationshipQuery =
  | { kind: "work"; target: RelationshipIdentity; profile: RelationshipProfile }
  | { kind: "batch"; ids: readonly string[]; profile: RelationshipProfile }
  | {
      kind: "citing";
      id: string;
      cursor: string;
      profile: RelationshipProfile;
    };

export type ReferenceAvailability =
  | { readonly status: "not-requested" | "unavailable" }
  | { readonly status: "complete"; readonly ids: readonly string[] };

export interface RelationshipWork {
  readonly id: string;
  readonly title: string | null;
  readonly doi: string | null;
  readonly publicationDate: string | null;
  readonly venue: string | null;
  readonly landingPageUrl: string | null;
  readonly pdfUrl: string | null;
  readonly authors: readonly string[];
  readonly references: ReferenceAvailability;
  /** OpenAlex's global citation count; the Map sizes nodes by it. */
  readonly citedByCount?: number | null;
}

export interface RelationshipSnapshot<T> {
  readonly value: T;
  readonly retrievedAt: number;
  /** Monotonic within this reader's lifetime; never a portable sync revision. */
  readonly revision: number;
}

export interface RelationshipBatch {
  readonly works: readonly RelationshipWork[];
  readonly missingIds: readonly string[];
}

export interface RelationshipPage {
  readonly works: readonly RelationshipWork[];
  readonly total: number;
  readonly nextCursor: string | null;
}

export class RelationshipResponseError extends Error {
  constructor() {
    super("OpenAlex returned an unexpected relationship response.");
    this.name = "RelationshipResponseError";
  }
}

export function relationshipWorkId(value: string): string {
  const id = value.trim().replace(/^https:\/\/openalex\.org\//i, "");
  if (!/^W\d+$/i.test(id)) throw new Error("Invalid OpenAlex work ID.");
  return id.toUpperCase();
}

export function relationshipDoi(value: string): string {
  const doi = value
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .toLowerCase();
  if (!/^10\.\d{4,9}\/\S+$/.test(doi)) throw new Error("Invalid DOI.");
  return doi;
}

export function relationshipIds(values: readonly string[]): string[] {
  return [...new Set(values.map(relationshipWorkId))];
}

/** Only a fixed OpenAlex works endpoint is constructed; never accepts a URL. */
export function relationshipQueryUrl(query: RelationshipQuery): string {
  const fields =
    "id,title,doi,publication_date,authorships,primary_location,best_oa_location,cited_by_count" +
    (query.profile === "references" ? ",referenced_works" : "");
  const base = "https://api.openalex.org/works";
  if (query.kind === "work") {
    const target =
      query.target.kind === "id"
        ? relationshipWorkId(query.target.value)
        : `doi:${encodeURIComponent(relationshipDoi(query.target.value))}`;
    return `${base}/${target}?select=${fields}`;
  }
  if (query.kind === "batch") {
    const ids = relationshipIds(query.ids);
    if (!ids.length || ids.length > 100)
      throw new Error("A relationship batch requires 1–100 unique work IDs.");
    return `${base}?filter=openalex_id:${ids.join("|")}&per_page=100&select=${fields}`;
  }
  const id = relationshipWorkId(query.id);
  if (!query.cursor.trim()) throw new Error("A citing page requires a cursor.");
  return `${base}?filter=cites:${id}&sort=publication_date:desc&per_page=100&select=${fields}&cursor=${encodeURIComponent(query.cursor)}`;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new RelationshipResponseError();
  return value as Record<string, unknown>;
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function optionalRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function responseId(value: unknown): string {
  if (typeof value !== "string") throw new RelationshipResponseError();
  try {
    return relationshipWorkId(value);
  } catch {
    throw new RelationshipResponseError();
  }
}

export function parseRelationshipWork(
  value: unknown,
  profile: RelationshipProfile,
): RelationshipWork {
  const data = record(value);
  let references: ReferenceAvailability = { status: "not-requested" };
  if (profile === "references") {
    if (data.referenced_works === undefined || data.referenced_works === null)
      references = { status: "unavailable" };
    else {
      if (!Array.isArray(data.referenced_works))
        throw new RelationshipResponseError();
      references = {
        status: "complete",
        ids: Object.freeze([...new Set(data.referenced_works.map(responseId))]),
      };
    }
  }
  // Missing descriptive metadata is recoverable; malformed relation identity is not.
  const authors = Array.isArray(data.authorships)
    ? data.authorships.flatMap((entry) => {
        const name = optionalRecord(optionalRecord(entry).author).display_name;
        return typeof name === "string" ? [name] : [];
      })
    : [];
  const primary = optionalRecord(data.primary_location),
    oa = optionalRecord(data.best_oa_location);
  return Object.freeze({
    id: responseId(data.id),
    title: optionalText(data.title),
    doi: optionalText(data.doi),
    publicationDate: optionalText(data.publication_date),
    venue: optionalText(optionalRecord(primary.source).display_name),
    landingPageUrl: optionalText(primary.landing_page_url),
    pdfUrl: optionalText(oa.pdf_url) ?? optionalText(primary.pdf_url),
    authors: Object.freeze(authors),
    references: Object.freeze(references),
    citedByCount:
      typeof data.cited_by_count === "number" && data.cited_by_count >= 0
        ? data.cited_by_count
        : null,
  });
}

function parseWorks(
  value: unknown,
  profile: RelationshipProfile,
): RelationshipWork[] {
  if (!Array.isArray(value) || value.length > 100)
    throw new RelationshipResponseError();
  const works = value.map((work) => parseRelationshipWork(work, profile));
  if (new Set(works.map((work) => work.id)).size !== works.length)
    throw new RelationshipResponseError();
  return works;
}

export function parseRelationshipBatch(
  value: unknown,
  ids: readonly string[],
  profile: RelationshipProfile,
): RelationshipBatch {
  const requested = relationshipIds(ids);
  const works = parseWorks(record(value).results, profile);
  const byId = new Map(works.map((work) => [work.id, work]));
  if (works.some((work) => !requested.includes(work.id)))
    throw new RelationshipResponseError();
  return Object.freeze({
    works: Object.freeze(
      requested.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])),
    ),
    missingIds: Object.freeze(requested.filter((id) => !byId.has(id))),
  });
}

export function parseRelationshipPage(
  value: unknown,
  cursor: string,
  profile: RelationshipProfile,
): RelationshipPage {
  const data = record(value),
    meta = record(data.meta);
  if (
    !Number.isSafeInteger(meta.count) ||
    (meta.count as number) < 0 ||
    (meta.next_cursor !== null &&
      (typeof meta.next_cursor !== "string" ||
        !meta.next_cursor.trim() ||
        meta.next_cursor === cursor))
  )
    throw new RelationshipResponseError();
  const works = parseWorks(data.results, profile);
  if (!works.length && meta.next_cursor !== null)
    throw new RelationshipResponseError();
  return Object.freeze({
    works: Object.freeze(works),
    total: meta.count as number,
    nextCursor: meta.next_cursor as string | null,
  });
}

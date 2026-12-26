import type { CitationItemIdentity } from "./itemCitationState";
import type { OpenAlexCitingWork } from "./openalex";
import { normalizeOpenAlexWorkIds } from "./openAlexWorkIds";

export const CITATION_RESULT_CACHE_VERSION = 1 as const;

export interface CitationResultCacheEntry {
  version: typeof CITATION_RESULT_CACHE_VERSION;
  checkedAt: string;
  seedOpenAlexId: string;
  totalCount: number;
  target: {
    libraryID: number;
    itemKey: string;
    itemTitle: string;
    doi: string;
  };
  works: OpenAlexCitingWork[];
}

export interface CitationResultCacheWrite {
  checkedAt: string;
  seedOpenAlexId: string;
  totalCount: number;
  libraryID: number;
  itemKey: string;
  itemTitle: string;
  doi: string;
  works: OpenAlexCitingWork[];
}

export interface CitationResultCacheIO {
  joinPath(directory: string, filename: string): string;
  ensureDirectory(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  writeAtomic(path: string, content: string): Promise<void>;
}

export class CitationResultCacheValidationError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new CitationResultCacheValidationError(
      `Invalid citation result cache ${field}.`,
    );
  }
  return value;
}

function nullableString(value: unknown, field: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new CitationResultCacheValidationError(
      `Invalid citation result cache ${field}.`,
    );
  }
  return value;
}

function parseLocation(value: unknown, field: string) {
  if (value === null) return null;
  if (!isRecord(value)) {
    throw new CitationResultCacheValidationError(
      `Invalid citation result cache ${field}.`,
    );
  }
  const source = value.source;
  if (source !== null && !isRecord(source)) {
    throw new CitationResultCacheValidationError(
      `Invalid citation result cache ${field}.source.`,
    );
  }
  return {
    landing_page_url: nullableString(
      value.landing_page_url,
      `${field}.landing_page_url`,
    ),
    pdf_url: nullableString(value.pdf_url, `${field}.pdf_url`),
    source:
      source === null
        ? null
        : {
            display_name: requiredString(
              source.display_name,
              `${field}.source.display_name`,
            ),
          },
  };
}

function parseWork(value: unknown, index: number): OpenAlexCitingWork {
  if (!isRecord(value)) {
    throw new CitationResultCacheValidationError(
      `Invalid citation result cache works[${index}].`,
    );
  }
  const id = requiredString(value.id, `works[${index}].id`);
  normalizeOpenAlexWorkIds([id]);
  return {
    id,
    title: nullableString(value.title, `works[${index}].title`),
    publication_date: nullableString(
      value.publication_date,
      `works[${index}].publication_date`,
    ),
    doi: nullableString(value.doi, `works[${index}].doi`),
    primary_location: parseLocation(
      value.primary_location,
      `works[${index}].primary_location`,
    ),
    best_oa_location: parseLocation(
      value.best_oa_location,
      `works[${index}].best_oa_location`,
    ),
    ...parseWorkExtras(value),
  };
}

/** As many authors as a result names, and one that says that there are more. */
const CACHED_AUTHORS = 7;

/** What only the row of a result shows. An entry written before they were kept has
 * neither; the next check of its paper brings them. */
function parseWorkExtras(
  value: Record<string, unknown>,
): Pick<OpenAlexCitingWork, "authorships" | "cited_by_count"> {
  const names = Array.isArray(value.authorships)
    ? value.authorships.flatMap((entry: unknown) => {
        const author = isRecord(entry) ? entry.author : undefined;
        const name = isRecord(author) ? author.display_name : undefined;
        return typeof name === "string" && name.trim() ? [name.trim()] : [];
      })
    : [];
  return {
    ...(names.length
      ? {
          authorships: names
            .slice(0, CACHED_AUTHORS)
            .map((display_name) => ({ author: { display_name } })),
        }
      : {}),
    ...(Number.isSafeInteger(value.cited_by_count) &&
    Number(value.cited_by_count) >= 0
      ? { cited_by_count: Number(value.cited_by_count) }
      : {}),
  };
}

export function parseCitationResultCacheEntry(
  input: string,
): CitationResultCacheEntry {
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch (error) {
    throw new CitationResultCacheValidationError(
      "Citation result cache is not valid JSON.",
      { cause: error },
    );
  }
  if (!isRecord(value) || value.version !== CITATION_RESULT_CACHE_VERSION) {
    throw new CitationResultCacheValidationError(
      "Unsupported citation result cache version.",
    );
  }
  const checkedAt = requiredString(value.checkedAt, "checkedAt");
  if (Number.isNaN(Date.parse(checkedAt))) {
    throw new CitationResultCacheValidationError(
      "Invalid citation result cache checkedAt.",
    );
  }
  const seedOpenAlexId = requiredString(value.seedOpenAlexId, "seedOpenAlexId");
  normalizeOpenAlexWorkIds([seedOpenAlexId]);
  if (!Number.isSafeInteger(value.totalCount) || Number(value.totalCount) < 0) {
    throw new CitationResultCacheValidationError(
      "Invalid citation result cache totalCount.",
    );
  }
  if (!isRecord(value.target)) {
    throw new CitationResultCacheValidationError(
      "Invalid citation result cache target.",
    );
  }
  if (
    !Number.isSafeInteger(value.target.libraryID) ||
    Number(value.target.libraryID) < 0
  ) {
    throw new CitationResultCacheValidationError(
      "Invalid citation result cache target.libraryID.",
    );
  }
  if (!Array.isArray(value.works)) {
    throw new CitationResultCacheValidationError(
      "Invalid citation result cache works.",
    );
  }
  return {
    version: CITATION_RESULT_CACHE_VERSION,
    checkedAt,
    seedOpenAlexId,
    totalCount: Number(value.totalCount),
    target: {
      libraryID: Number(value.target.libraryID),
      itemKey: requiredString(value.target.itemKey, "target.itemKey"),
      itemTitle: requiredString(value.target.itemTitle, "target.itemTitle"),
      doi: requiredString(value.target.doi, "target.doi"),
    },
    works: value.works.map(parseWork),
  };
}

export function createCitationResultCacheEntry(
  input: CitationResultCacheWrite,
): CitationResultCacheEntry {
  return parseCitationResultCacheEntry(
    JSON.stringify({
      version: CITATION_RESULT_CACHE_VERSION,
      checkedAt: input.checkedAt,
      seedOpenAlexId: input.seedOpenAlexId,
      totalCount: input.totalCount,
      target: {
        libraryID: input.libraryID,
        itemKey: input.itemKey,
        itemTitle: input.itemTitle,
        doi: input.doi,
      },
      works: input.works,
    }),
  );
}

export function citationResultCacheIdentity(
  seed: string,
  target: CitationItemIdentity,
): string {
  if (
    !Number.isSafeInteger(target.libraryID) ||
    target.libraryID <= 0 ||
    !target.key
  )
    throw new CitationResultCacheValidationError("Invalid cache target.");
  return `L${target.libraryID}-${encodeURIComponent(target.key)}-${normalizeOpenAlexWorkIds([seed])[0]}`;
}

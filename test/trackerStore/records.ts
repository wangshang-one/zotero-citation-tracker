/**
 * Rows of a store for the tests, written as the plugin's words for them: which papers
 * and collections are monitored since when, and what the checks have found.
 */
import type {
  Coverage,
  PaperRecord,
  RecordBatch,
  RelationshipRecord,
  Stamp,
  WorkId,
} from "../../src/modules/trackerStore/contract";

export const day = (number: number): string =>
  `2026-09-${String(number).padStart(2, "0")}T08:00:00.000Z`;

/** Of the rows that 0.22.0 to 0.25.0 took over from the versions before. They are in the
 * stores of the users, so the rows here have it too. */
const TAKEN_OVER = "00000000-0000-4000-8000-00000000c17e";
/** A value with its own time and that writer. */
export const dated = (time: string): Stamp => ({
  sequence: Date.parse(time),
  writer: TAKEN_OVER,
});

export const supported = (
  identifier: string,
  seedOpenAlexId: WorkId,
  assessedAt: string,
): Coverage => ({
  source: "openalex",
  identifier,
  status: "supported",
  assessedAt,
  seedOpenAlexId,
});

/** Library IDs of this computer. */
export const LIBRARIES: Record<string, string> = {
  "1": "users/7",
  "5": "groups/42",
};

export interface LocalRef {
  libraryID: number;
  key: string;
}
export interface LocalHistory extends LocalRef {
  seed: WorkId;
  /** The start of the monitoring, at which every work here was found. */
  start: string;
  /** The last check. */
  check: string;
  /** How many citations OpenAlex told; as many as are known without it. */
  count?: number;
  read: WorkId[];
  unread?: WorkId[];
}
export interface Parts {
  libraries?: Record<string, string>;
  papers?: (LocalRef & { addedAt: string })[];
  collections?: (LocalRef & { addedAt: string })[];
  histories?: LocalHistory[];
  coverage?: (LocalRef & Coverage)[];
}

export function records(parts: Parts): RecordBatch {
  const libraries = parts.libraries ?? LIBRARIES;
  const papers = new Map<string, PaperRecord>();
  const paper = ({ libraryID, key }: LocalRef): PaperRecord => {
    const path = `${libraries[libraryID]}/items/${key}`;
    if (!papers.has(path)) papers.set(path, { path });
    return papers.get(path)!;
  };
  for (const { addedAt, ...ref } of parts.papers ?? [])
    paper(ref).monitored = { value: true, stamp: dated(addedAt) };
  for (const { libraryID, key, ...value } of parts.coverage ?? [])
    paper({ libraryID, key }).coverage = {
      value,
      stamp: dated(value.assessedAt),
    };
  const relationships: RelationshipRecord[] = [];
  for (const history of parts.histories ?? []) {
    const { seed, start, check, read, unread = [] } = history;
    const works = [...new Set([...read, ...unread])].sort();
    const row = Object.assign(paper(history), {
      seed,
      startedAt: start,
      lastCheck: {
        value: {
          at: check,
          totalCount: history.count ?? works.length,
          missing: [],
        },
        stamp: dated(check),
      },
    });
    for (const work of works)
      relationships.push({
        ...{ paper: row.path, work, firstSeen: start },
        alert: unread.includes(work),
      });
  }
  return {
    collections: (parts.collections ?? []).map(
      ({ libraryID, key, addedAt }) => ({
        path: `${libraries[libraryID]}/collections/${key}`,
        monitored: { value: true, stamp: dated(addedAt) },
      }),
    ),
    papers: [...papers.values()],
    relationships,
  };
}

/** Two monitored papers, each with one read and one unread citation. */
export const initialParts = (): Parts => ({
  papers: [
    { libraryID: 1, key: "AAAA1111", addedAt: day(1) },
    { libraryID: 1, key: "BBBB2222", addedAt: day(1) },
  ],
  histories: [
    {
      libraryID: 1,
      key: "AAAA1111",
      seed: "W9001",
      start: day(1),
      check: day(2),
      read: ["W1"],
      unread: ["W2"],
    },
    {
      libraryID: 1,
      key: "BBBB2222",
      seed: "W9002",
      start: day(1),
      check: day(2),
      read: ["W1"],
      unread: ["W2"],
    },
  ],
});

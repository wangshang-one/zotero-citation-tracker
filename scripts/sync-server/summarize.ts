// The sums that both sides compare, computed from rows. The server's cases and
// the store's tests hold `summary` against this one form.
import type {
  RecordBatch,
  RecordSums,
  Stamped,
} from "../../src/modules/trackerStore/contract";

export const KINDS = [
  "collections",
  "papers",
  "relationships",
  "works",
] as const;

/** A paper or work of which nothing is known but its key. */
export const placeholder = (kind: string, row: object): boolean =>
  (kind === "papers" || kind === "works") &&
  Object.values(row).filter((value) => value !== undefined).length < 2;

/**
 * What `summary` answers besides `revision`, or in the store besides `cursor`
 * and `pending`. Every value is reduced by itself, the sums are not. A client's
 * store may also hold a local library and placeholders, which do not count.
 */
export function summarize(batch: RecordBatch): RecordSums {
  const rowsOf = <T extends object>(
    kind: (typeof KINDS)[number],
    rows: T[] | undefined,
    path: (row: T) => string,
  ): T[] =>
    (rows ?? []).filter(
      (row) => !placeholder(kind, row) && !path(row).startsWith("users/local/"),
    );
  const sum = <T>(
    rows: T[],
    valueOf: (row: T) => number | string | undefined,
  ): number =>
    rows.reduce((total, row) => {
      const value = valueOf(row);
      return value === undefined
        ? total
        : total + Number(BigInt(value) % BigInt(2147483647));
    }, 0);
  const sequence = <T>(
    rows: T[],
    stamped: (row: T) => Stamped<unknown> | undefined,
  ): number => sum(rows, (row) => stamped(row)?.stamp.sequence);
  const count = <T>(rows: T[], flag: (row: T) => boolean | undefined): number =>
    rows.filter((row) => flag(row) === true).length;
  const time = (value: string | undefined) => value && Date.parse(value);
  const number = (id: string | undefined) => id?.slice(1);

  const collections = rowsOf(
    "collections",
    batch.collections,
    (row) => row.path,
  );
  const papers = rowsOf("papers", batch.papers, (row) => row.path);
  const relationships = rowsOf(
    "relationships",
    batch.relationships,
    (row) => row.paper,
  );
  const works = rowsOf("works", batch.works, () => "");
  return {
    collections: {
      rows: collections.length,
      monitored: count(collections, (row) => row.monitored.value),
      monitoredSequence: sequence(collections, (row) => row.monitored),
    },
    papers: {
      rows: papers.length,
      monitored: count(papers, (row) => row.monitored?.value),
      monitoredSequence: sequence(papers, (row) => row.monitored),
      lastCheckSequence: sequence(papers, (row) => row.lastCheck),
      coverageSequence: sequence(papers, (row) => row.coverage),
      seed: sum(papers, (row) => number(row.seed)),
      startedAt: sum(papers, (row) => time(row.startedAt)),
    },
    relationships: {
      rows: relationships.length,
      alerts: count(relationships, (row) => row.alert),
      firstSeen: sum(relationships, (row) => time(row.firstSeen)),
      work: sum(relationships, (row) => number(row.work)),
    },
    works: {
      rows: works.length,
      read: count(works, (row) => row.mark?.value),
      markSequence: sequence(works, (row) => row.mark),
      factsSequence: sequence(works, (row) => row.facts),
      work: sum(works, (row) => number(row.id)),
    },
  };
}

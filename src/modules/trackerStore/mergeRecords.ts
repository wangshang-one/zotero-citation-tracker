import { sortedJson } from "../syncPrimitives";
import {
  StoreSeedConflictError,
  type PaperRecord,
  type RecordBatch,
  type Stamp,
  type Stamped,
} from "./contract";

export const canonicalJson = (value: unknown): string =>
  JSON.stringify(sortedJson(value));

export function compareStamp(a: Stamp, b: Stamp): number {
  return (
    a.sequence - b.sequence ||
    (a.writer > b.writer ? 1 : a.writer < b.writer ? -1 : 0)
  );
}

function compareJson(a: unknown, b: unknown): number {
  const encoder = new TextEncoder();
  const first = encoder.encode(canonicalJson(a));
  const second = encoder.encode(canonicalJson(b));
  for (let i = 0; i < Math.min(first.length, second.length); i++) {
    if (first[i] !== second[i]) return first[i] - second[i];
  }
  return first.length - second.length;
}

function choose<T>(
  a: Stamped<T> | undefined,
  b: Stamped<T> | undefined,
  tie: (a: T, b: T) => number,
): Stamped<T> | undefined {
  if (!a || !b) return a ?? b;
  return (compareStamp(a.stamp, b.stamp) || tie(a.value, b.value)) >= 0 ? a : b;
}

function earliest(
  a: string | undefined,
  b: string | undefined,
): string | undefined {
  return a && b ? (a < b ? a : b) : (a ?? b);
}

function paper(a: PaperRecord, b: PaperRecord): PaperRecord {
  if (a.seed && b.seed && a.seed !== b.seed)
    throw new StoreSeedConflictError(a.path);
  return {
    path: a.path,
    seed: a.seed ?? b.seed,
    startedAt: earliest(a.startedAt, b.startedAt),
    monitored: choose(
      a.monitored,
      b.monitored,
      (x, y) => Number(x) - Number(y),
    ),
    coverage: choose(a.coverage, b.coverage, compareJson),
    lastCheck: choose(
      a.lastCheck,
      b.lastCheck,
      (x, y) => y.missing.length - x.missing.length || compareJson(x, y),
    ),
  };
}

function union<T>(
  a: T[] = [],
  b: T[] = [],
  key: (row: T) => string,
  merge: (a: T, b: T) => T,
): T[] {
  const result = new Map<string, T>();
  for (const row of [...a, ...b]) {
    const id = key(row);
    const previous = result.get(id);
    result.set(id, previous ? merge(previous, row) : row);
  }
  return [...result.keys()].sort().map((id) => result.get(id)!);
}

export function mergeRecords(
  first: RecordBatch,
  second: RecordBatch,
): RecordBatch {
  return {
    collections: union(
      first.collections,
      second.collections,
      (r) => r.path,
      (a, b) => ({
        path: a.path,
        monitored: choose(
          a.monitored,
          b.monitored,
          (x, y) => Number(x) - Number(y),
        )!,
      }),
    ),
    papers: union(first.papers, second.papers, (r) => r.path, paper),
    relationships: union(
      first.relationships,
      second.relationships,
      (r) => r.paper + " " + r.work,
      (a, b) => ({
        paper: a.paper,
        work: a.work,
        firstSeen: earliest(a.firstSeen, b.firstSeen)!,
        alert: a.alert || b.alert,
      }),
    ),
    works: union(
      first.works,
      second.works,
      (r) => r.id,
      (a, b) => ({
        id: a.id,
        mark: choose(a.mark, b.mark, (x, y) => Number(y) - Number(x)),
        facts: choose(a.facts, b.facts, compareJson),
      }),
    ),
  };
}

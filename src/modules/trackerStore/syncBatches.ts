import type { ObjectPath, RecordBatch } from "./contract";
import { mergeRecords } from "./mergeRecords";
import { KINDS } from "./readStore";

/** The most rows of one push and one page. */
export const PART_ROWS = 5000;
/** The most JSON text of one push in UTF-8. The server takes 4 MiB and counts a
 * space after each separator, which can never double the text. */
const PART_BYTES = 2_000_000;

export const isEmpty = (batch: RecordBatch): boolean =>
  !KINDS.some((kind) => batch[kind]?.length);

/** One batch with each key once: the server refuses a key that comes twice. */
export function folded(batches: RecordBatch[]): RecordBatch {
  const all: Partial<Record<keyof RecordBatch, unknown[]>> = {};
  for (const kind of KINDS)
    all[kind] = batches.flatMap((batch): unknown[] => batch[kind] ?? []);
  return mergeRecords(all as RecordBatch, {});
}

/**
 * The batch in parts that one push takes. Papers come before relationships: only a
 * paper's row carries its seed, so the server has compared the seeds before it gets
 * the relationships.
 */
export function* parts(batch: RecordBatch): Generator<RecordBatch> {
  const encoder = new TextEncoder();
  let part: RecordBatch = {};
  let [rows, bytes] = [0, 0];
  for (const kind of KINDS)
    for (const row of batch[kind] ?? []) {
      const size = encoder.encode(JSON.stringify(row)).length + 1;
      if (rows === PART_ROWS || (rows && bytes + size > PART_BYTES)) {
        yield part;
        part = {};
        [rows, bytes] = [0, 0];
      }
      ((part[kind] ??= []) as unknown[]).push(row);
      rows++;
      bytes += size;
    }
  if (rows) yield part;
}

/** The batch without what belongs to the seed of these papers: all of their rows
 * but `monitored`, and their relationships. */
export function withoutSeeds(
  batch: RecordBatch,
  conflicts: ObjectPath[],
): RecordBatch {
  if (!conflicts.length) return batch;
  const apart = new Set(conflicts);
  return {
    ...batch,
    papers: batch.papers?.flatMap((row) => {
      if (!apart.has(row.path)) return row;
      const { path, monitored } = row;
      return monitored ? { path, monitored } : [];
    }),
    relationships: batch.relationships?.filter((row) => !apart.has(row.paper)),
  };
}

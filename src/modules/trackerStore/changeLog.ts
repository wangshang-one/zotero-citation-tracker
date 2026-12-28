import { FORMER } from "../formerNames";
import { look } from "./look";
import {
  STORE_FILES,
  type LogEntry,
  type LogHeader,
  type StoreEnvironment,
  type RecordBatch,
} from "./contract";
import { sha256Hex } from "../syncHash";
import { canonicalUtcTimestamp } from "../syncPrimitives";
import { normalizeSyncUuid } from "../syncUuid";
import { BATCH_SIZE, yieldThread } from "./database";
import {
  batchShape,
  libraryMove,
  objectPath,
  validateBatch,
} from "./validation";

export const pathOf = (env: StoreEnvironment, file: keyof typeof STORE_FILES) =>
  PathUtils.join(env.directory, STORE_FILES[file]);

async function digest(parts: string[]): Promise<string> {
  if (parts.reduce((size, part) => size + part.length, 0) < 16384)
    return sha256Hex(parts.join(""));
  const hash = Cc["@mozilla.org/security/hash;1"].createInstance(
    Ci.nsICryptoHash,
  );
  hash.initWithString("sha256");
  const encoder = new TextEncoder();
  for (const part of parts) {
    for (let offset = 0; offset < part.length;) {
      let end = Math.min(offset + 16384, part.length);
      // A UTF-16 surrogate pair can cross an arbitrary text boundary.
      if (end < part.length && /[\uD800-\uDBFF]/.test(part[end - 1])) end--;
      const bytes = encoder.encode(part.slice(offset, end));
      hash.update(Array.from(bytes), bytes.length);
      offset = end;
      await yieldThread();
    }
  }
  return Array.from(hash.finish(false), (byte) =>
    byte.charCodeAt(0).toString(16).padStart(2, "0"),
  ).join("");
}

async function serializeEntry(entry: LogEntry): Promise<string[]> {
  const { batch, ...rest } = entry;
  if (!batch) return [JSON.stringify(rest)];
  const parts = [JSON.stringify(rest).slice(0, -1), ',"batch":{'];
  let first = true;
  for (const kind of [
    "collections",
    "papers",
    "relationships",
    "works",
  ] as const) {
    const rows = batch[kind];
    if (!rows) continue;
    parts.push((first ? "" : ",") + JSON.stringify(kind) + ":[");
    first = false;
    for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
      parts.push(
        (offset ? "," : "") +
          JSON.stringify(rows.slice(offset, offset + BATCH_SIZE)).slice(1, -1),
      );
      await yieldThread();
    }
    parts.push("]");
  }
  parts.push("}}");
  return parts;
}

export async function appendLog(
  env: StoreEnvironment,
  entry: LogEntry,
): Promise<void> {
  const parts = await serializeEntry(entry);
  const hash = await digest(parts);
  let text = hash + " ";
  for (const part of parts) {
    text += part;
    if (text.length >= 65536) {
      await IOUtils.writeUTF8(pathOf(env, "log"), text, { mode: "append" });
      text = "";
    }
  }
  // No complete entry exists until the line feed is written. The final flush
  // includes all preceding appends, before SQLite can commit.
  await IOUtils.writeUTF8(pathOf(env, "log"), text + "\n", {
    mode: "append",
    flush: true,
  });
}

export async function newLog(
  env: StoreEnvironment,
  store: string,
  base: number,
): Promise<void> {
  const path = pathOf(env, "log");
  const header: LogHeader = {
    format: "zotero-craft-changes",
    version: 1,
    store,
    base,
  };
  const json = JSON.stringify(header);
  const tmpPath = path + "." + env.randomId() + ".new";
  try {
    await IOUtils.writeUTF8(path, `${sha256Hex(json)} ${json}\n`, {
      flush: true,
      tmpPath,
    });
  } finally {
    await IOUtils.remove(tmpPath, { ignoreAbsent: true }).catch(() => {});
  }
}

async function parseLine(line: string): Promise<unknown> {
  if (
    !/^[0-9a-f]{64} /.test(line) ||
    (await digest([line.slice(65)])) !== line.slice(0, 64)
  )
    return undefined;
  try {
    return JSON.parse(line.slice(65));
  } catch {
    return undefined;
  }
}

async function validEntry(entry: LogEntry | undefined): Promise<boolean> {
  if (!(
    entry &&
    Number.isSafeInteger(entry.n) &&
    entry.n > 0 &&
    canonicalUtcTimestamp(entry.at) &&
    typeof entry.operationId === "string" &&
    normalizeSyncUuid(entry.operationId) === entry.operationId
  ))
    return false;
  try {
    if (
      "account" in entry &&
      entry.account !== null &&
      !(
        entry.account &&
        typeof entry.account.id === "string" &&
        typeof entry.account.documentId === "string"
      )
    )
      return false;
    if (entry.move) {
      libraryMove(entry.move);
      const { from, kept } = entry.move;
      if (
        kept !== undefined &&
        !(
          Array.isArray(kept) &&
          kept.every((path) => {
            objectPath(path, "paper");
            return path.startsWith(from + "/");
          })
        )
      )
        return false;
    }
    if (entry.batch) {
      batchShape(entry.batch);
      for (const kind of [
        "collections",
        "papers",
        "relationships",
        "works",
      ] as const) {
        const rows = entry.batch[kind];
        if (rows === undefined) continue;
        if (!Array.isArray(rows)) return false;
        for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
          validateBatch({
            [kind]: rows.slice(offset, offset + BATCH_SIZE),
          } as RecordBatch);
          await yieldThread();
        }
      }
    }
    return !!entry.batch || "account" in entry || !!entry.move;
  } catch {
    return false;
  }
}

export interface ParsedLog {
  header?: LogHeader;
  lines: { number: number; entry?: LogEntry }[];
  lastNumber: number;
  /** Every complete line was valid and in its assigned position. */
  intact: boolean;
}

async function* completeLines(
  path: string,
): AsyncGenerator<string | undefined> {
  const stat = await look(path);
  if (!stat) throw new Error("Log disappeared");
  const size = stat.size!;
  let pending: Uint8Array[] = [];
  for (let offset = 0; offset < size;) {
    const bytes = await IOUtils.read(path, {
      offset,
      maxBytes: Math.min(size - offset, 256 * 1024),
    });
    if (!bytes.length) throw new Error("Log changed during examination");
    offset += bytes.length;
    let start = 0;
    for (
      let end = bytes.indexOf(10, start);
      end !== -1;
      end = bytes.indexOf(10, start)
    ) {
      pending.push(bytes.subarray(start, end));
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let line: string | undefined = "";
      try {
        for (const part of pending)
          line += decoder.decode(part, { stream: true });
        line += decoder.decode();
      } catch {
        line = undefined;
      }
      yield line;
      pending = [];
      start = end + 1;
    }
    pending.push(bytes.subarray(start));
    await yieldThread();
  }
  // No line feed: the pending bytes were never acknowledged.
}

export async function readLog(env: StoreEnvironment): Promise<ParsedLog> {
  const path = pathOf(env, "log");
  const lines = completeLines(path);
  const header = (await parseLine((await lines.next()).value ?? "")) as
    LogHeader | undefined;
  const validHeader =
    header &&
    (header.format === "zotero-craft-changes" ||
      header.format === FORMER.logFormat) &&
    header.version === 1 &&
    typeof header.store === "string" &&
    normalizeSyncUuid(header.store) === header.store &&
    Number.isSafeInteger(header.base) &&
    header.base >= 0;
  const entries: ParsedLog["lines"] = [];
  let intact = !!validHeader;
  let number = validHeader ? header.base : 0;
  let lastNumber = number;
  for await (const line of lines) {
    const entry = (await parseLine(line ?? "")) as LogEntry | undefined;
    const valid = entry && (await validEntry(entry));
    number = valid ? entry.n : number + 1;
    lastNumber = Math.max(lastNumber, number);
    entries.push({ number, entry: valid ? entry : undefined });
    if (!valid || (validHeader && entry.n !== header.base + entries.length))
      intact = false;
    await yieldThread();
  }
  return {
    header: validHeader ? header : undefined,
    lines: entries,
    intact,
    lastNumber,
  };
}

export function logFor(
  log: ParsedLog,
  store: string,
  counter: number,
): { entries: LogEntry[]; complete: boolean } {
  if (!log.header || log.header.store !== store || log.header.base > counter)
    return { entries: [], complete: false };
  const readable = new Map<number, LogEntry>();
  let damaged = false;
  for (const { number, entry } of log.lines) {
    if (number <= counter) continue;
    if (entry) readable.set(number, entry);
    else damaged = true;
  }
  const entries: LogEntry[] = [];
  let next = counter + 1;
  while (readable.has(next)) entries.push(readable.get(next++)!);
  return { entries, complete: !damaged && next > log.lastNumber };
}

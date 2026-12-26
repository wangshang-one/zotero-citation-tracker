import { isCanonicalLocalStateGenerationId } from "../localStateFiles";
import { canonicalUtcTimestamp } from "../syncPrimitives";
import { claimKey } from "./claimKey";
import type { ObjectPath, TrackerStore } from "./contract";
import { BATCH_SIZE, yieldThread } from "./database";
import {
  IMPORT_FOLDER_SUFFIX,
  IMPORT_RECORD_FILE,
  LegacyStateError,
  type ImportBatch,
  type ImportEnvironment,
  type ImportOutcome,
  type ImportReceipt,
  type ImportRecord,
  type LeftOut,
  type LeftOutNotice,
  type LegacyState,
  type StoredState,
} from "./legacyImportContract";
import { openTrackerStore } from "./openTrackerStore";

const claims = ((
  Zotero as unknown as { citationTrackerImportClaims?: Set<string> }
).citationTrackerImportClaims ??= new Set<string>());

const RECORDS = ["paper", "collection", "history", "coverage"];
const REASONS = ["not-found", "not-confirmed", "no-item", "other-work"];
const isText = (value: unknown) => typeof value === "string";

function wholeEntry(entry: LeftOut | null): boolean {
  return (
    !!entry &&
    typeof entry === "object" &&
    Object.keys(entry).every((key) =>
      ["source", "record", "key", "work", "title", "reason"].includes(key),
    ) &&
    isText(entry.source) &&
    RECORDS.includes(entry.record) &&
    isText(entry.key) &&
    (entry.work === undefined || isText(entry.work)) &&
    (entry.title === undefined || isText(entry.title)) &&
    REASONS.includes(entry.reason)
  );
}

/**
 * A whole import record, or with `receipt` a whole receipt, with its text. One of
 * 0.22.0 (version 1) has no list: it refused each state that would have had an
 * entry, so its list is empty and there is nothing to tell. Anything else, and a
 * read that fails, gives nothing: such a file certifies no folder and says
 * nothing of what the user was told.
 */
async function readRecord(
  path: string,
  receipt = false,
): Promise<{ text: string; record: ImportReceipt } | undefined> {
  try {
    const text = await IOUtils.readUTF8(path);
    const value = JSON.parse(text) as Omit<ImportReceipt, "version"> & {
      version: 1 | 2;
    };
    const shown = receipt && value?.version === 2 && "shownAt" in value;
    if (
      value &&
      Object.keys(value).sort().join() ===
        (value.version === 2
          ? `format,generationId,importedAt,leftOut,revision,${shown ? "shownAt," : ""}version`
          : "format,generationId,importedAt,revision,version") &&
      value.format === "citation-tracker-import" &&
      (value.version === 1 ||
        (Array.isArray(value.leftOut) && value.leftOut.every(wholeEntry))) &&
      (value.generationId === null ||
        (typeof value.generationId === "string" &&
          isCanonicalLocalStateGenerationId(value.generationId))) &&
      Number.isSafeInteger(value.revision) &&
      value.revision >= 0 &&
      canonicalUtcTimestamp(value.importedAt) &&
      (!shown || canonicalUtcTimestamp(value.shownAt!))
    )
      return {
        text,
        record: { ...value, version: 2, leftOut: value.leftOut ?? [] },
      };
  } catch {
    // An unreadable or invalid record says nothing.
  }
  return undefined;
}

/** The receipt gets its place in one step: a kill leaves the whole old one or the
 * whole new one, never a cut one that would hide what the user was not told. */
async function writeReceipt(env: ImportEnvironment, text: string) {
  await IOUtils.writeUTF8(env.receipt, text, {
    flush: true,
    tmpPath: `${env.receipt}.tmp`,
  });
}

/** What the user has to be told of this record, read from `path`; nothing for an
 * empty list. */
function noticeOf(
  env: ImportEnvironment,
  record: ImportRecord,
  path: string,
): { leftOut?: LeftOutNotice } {
  if (!record.leftOut.length) return {};
  const shown = async () => {
    await env.importStep?.("before-note");
    const receipt: ImportReceipt = {
      ...record,
      shownAt: new Date(env.now()).toISOString(),
    };
    await writeReceipt(env, JSON.stringify(receipt) + "\n");
  };
  return { leftOut: { record, path, shown } };
}

/** The entries with the titles that Zotero has: of the papers with two works, and
 * of those of a backup in a library that is there. A title that cannot be had
 * is missing, and fails nothing. */
async function withTitles(
  env: ImportEnvironment,
  state: LegacyState,
  entries: LeftOut[],
): Promise<LeftOut[]> {
  const titles = new Map<ObjectPath, string | undefined>();
  const titled: LeftOut[] = [];
  for (const entry of entries) {
    const [number, key] = entry.key.split(":");
    const library = state.libraries[number];
    const path =
      entry.reason === "other-work" && entry.key.includes("/")
        ? entry.key
        : (entry.reason === "other-work" ||
              (entry.reason === "not-confirmed" && entry.record === "paper")) &&
            library
          ? `${library}/items/${key}`
          : undefined;
    if (path !== undefined && env.titleOf && !titles.has(path)) {
      let title: string | undefined;
      try {
        title = await env.titleOf(path);
      } catch (error) {
        Zotero.logError(error as Error);
      }
      titles.set(path, typeof title === "string" && title ? title : undefined);
    }
    const title = path === undefined ? undefined : titles.get(path);
    titled.push(title === undefined ? entry : { ...entry, title });
  }
  return titled;
}

async function readStored(store: TrackerStore): Promise<StoredState> {
  const unreadCounts: StoredState["unreadCounts"] = {};
  const cards: StoredState["cards"] = [];
  const summaries = await store.summaries();
  for (const summary of summaries) {
    unreadCounts[summary.path] = summary.unreadCount;
    const view = await store.citations(summary.path);
    const unread: string[] = [],
      unlisted: string[] = [];
    for (let i = 0; i < view.length; i++) {
      const card = view[i];
      if (card.unread) unread.push(card.work);
      if (!card.listed) unlisted.push(card.work);
      if ((i + 1) % BATCH_SIZE === 0) await yieldThread();
    }
    if (unread.length || unlisted.length)
      cards.push({ paper: summary.path, unread, unlisted });
    await yieldThread();
  }
  return { unreadCounts, cards, records: await store.records() };
}

function placeFolder(source: string, destination: string): void {
  // IOUtils.move treats an existing directory as a container. The native
  // rename names the exact leaf, and the existence check and rename run
  // together on the main thread, with the import claim held.
  const from = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  from.initWithPath(source);
  const to = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  to.initWithPath(destination);
  if (to.exists()) throw new Error("The final store folder already exists.");
  from.renameTo(to.parent!, to.leafName);
}

/** The old state, or how to read it when a conversion actually runs: after
 * the receipt and the store's folder were checked (package 3 reads it through
 * the read-only worker path only then). */
export type LegacySource = LegacyState | (() => Promise<LegacyState>);

async function runImport(
  env: ImportEnvironment,
  source: LegacySource,
  directory: string,
): Promise<ImportOutcome> {
  const recordPath = PathUtils.join(directory, IMPORT_RECORD_FILE);
  if (await IOUtils.exists(env.receipt)) {
    const receipt = await readRecord(env.receipt, true);
    if (receipt) {
      const { shownAt, ...record } = receipt.record;
      return {
        kind: "present",
        ...(shownAt === undefined && noticeOf(env, record, env.receipt)),
      };
    }
    // It still says that the import is done, but not that the user was told:
    // then the record in the store's folder counts.
    if (!(await IOUtils.exists(directory))) return { kind: "present" };
    const stored = await readRecord(recordPath);
    return stored
      ? { kind: "present", ...noticeOf(env, stored.record, recordPath) }
      : { kind: "present", unknown: true };
  }
  if (await IOUtils.exists(directory)) {
    const stored = await readRecord(recordPath);
    if (!stored) return { kind: "unrecorded-store" };
    await writeReceipt(env, stored.text);
    return { kind: "present", ...noticeOf(env, stored.record, env.receipt) };
  }
  // Append the suffix to the destination leaf to keep staging beside it.
  const destination = directory.replace(Zotero.isWin ? /[\\/]+$/ : /\/+$/, "");
  const temporary = destination + IMPORT_FOLDER_SUFFIX;
  await IOUtils.remove(temporary, { recursive: true, ignoreAbsent: true });
  let state: LegacyState;
  try {
    state = typeof source === "function" ? await source() : source;
  } catch (error) {
    if (!(error instanceof LegacyStateError)) throw error;
    return { kind: "refused", reason: error.reason, error };
  }

  let iterator: AsyncIterator<ImportBatch> | undefined;
  let leftOut: LeftOut[] = [];
  let store: TrackerStore | undefined;
  let differences: string[] = [];
  let refusal: LegacyStateError | undefined;
  let converting = true;
  try {
    iterator = env.worker.convert(state)[Symbol.asyncIterator]();
    let next = await iterator.next();
    converting = false;
    const opening = await openTrackerStore({ ...env, directory: temporary });
    if (opening.kind !== "open") {
      if (opening.kind === "choice") await opening.cancel();
      throw new Error(`Could not open temporary import store: ${opening.kind}`);
    }
    store = opening.store;
    while (!next.done) {
      const { leftOut: entries, ...rows } = next.value;
      if (entries) leftOut.push(...entries);
      if (Object.keys(rows).length) await store.apply(rows);
      converting = true;
      next = await iterator.next();
      converting = false;
      await yieldThread();
    }
    await env.importStep?.("before-compare");
    differences = await env.worker.compare(
      state,
      await readStored(store),
      leftOut,
    );
    if (!differences.length) await store.renewCopy();
  } catch (error) {
    if (!converting || !(error instanceof LegacyStateError)) throw error;
    refusal = error;
  } finally {
    try {
      await iterator?.return?.();
    } finally {
      await store?.close();
    }
  }
  if (refusal) {
    await IOUtils.remove(temporary, { recursive: true, ignoreAbsent: true });
    return { kind: "refused", reason: refusal.reason, error: refusal };
  }
  if (differences.length) {
    await IOUtils.remove(temporary, { recursive: true });
    return { kind: "different", differences };
  }

  leftOut = await withTitles(env, state, leftOut);
  await env.importStep?.("before-record");
  const record: ImportRecord = {
    format: "citation-tracker-import",
    version: 2,
    generationId: state.generationId,
    revision: state.revision,
    importedAt: new Date(env.now()).toISOString(),
    leftOut,
  };
  const text = JSON.stringify(record) + "\n";
  await IOUtils.writeUTF8(PathUtils.join(temporary, IMPORT_RECORD_FILE), text, {
    flush: true,
    mode: "create",
  });
  await env.importStep?.("before-rename");
  placeFolder(temporary, destination);
  await env.importStep?.("before-receipt");
  await writeReceipt(env, text);
  return { kind: "imported", ...noticeOf(env, record, env.receipt) };
}

export async function importLegacyState(
  env: ImportEnvironment,
  state: LegacySource,
): Promise<ImportOutcome> {
  const directory = env.directory;
  const key = claimKey(directory);
  if (claims.has(key)) return { kind: "already-running" };
  claims.add(key);
  try {
    return await runImport(env, state, directory);
  } finally {
    claims.delete(key);
  }
}

import { isCanonicalLocalStateGenerationId } from "../localStateFiles";
import { canonicalUtcTimestamp } from "../syncPrimitives";
import { claimKey } from "./claimKey";
import type { RecordBatch, TrackerStore } from "./contract";
import { BATCH_SIZE, yieldThread } from "./database";
import {
  IMPORT_FOLDER_SUFFIX,
  IMPORT_RECORD_FILE,
  LegacyStateError,
  type ImportEnvironment,
  type ImportOutcome,
  type ImportRecord,
  type LegacyState,
  type StoredState,
} from "./legacyImportContract";
import { openTrackerStore } from "./openTrackerStore";

const claims = ((
  Zotero as unknown as { citationTrackerImportClaims?: Set<string> }
).citationTrackerImportClaims ??= new Set<string>());

async function readRecord(directory: string): Promise<string | undefined> {
  try {
    const text = await IOUtils.readUTF8(
      PathUtils.join(directory, IMPORT_RECORD_FILE),
    );
    const value = JSON.parse(text) as ImportRecord;
    if (
      value &&
      Object.keys(value).sort().join() ===
        "format,generationId,importedAt,revision,version" &&
      value.format === "citation-tracker-import" &&
      value.version === 1 &&
      (value.generationId === null ||
        (typeof value.generationId === "string" &&
          isCanonicalLocalStateGenerationId(value.generationId))) &&
      Number.isSafeInteger(value.revision) &&
      value.revision >= 0 &&
      canonicalUtcTimestamp(value.importedAt)
    )
      return text;
  } catch {
    // An unreadable or invalid record cannot certify this folder.
  }
  return undefined;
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
  if (await IOUtils.exists(env.receipt)) return { kind: "present" };
  if (await IOUtils.exists(directory)) {
    const record = await readRecord(directory);
    if (record === undefined) return { kind: "unrecorded-store" };
    await IOUtils.writeUTF8(env.receipt, record, {
      flush: true,
      mode: "create",
    });
    return { kind: "present" };
  }
  // Append the suffix to the destination leaf to keep staging beside it.
  const destination = directory.replace(Zotero.isWin ? /[\\/]+$/ : /\/+$/, "");
  const temporary = destination + IMPORT_FOLDER_SUFFIX;
  await IOUtils.remove(temporary, { recursive: true, ignoreAbsent: true });
  const state = typeof source === "function" ? await source() : source;

  let iterator: AsyncIterator<RecordBatch> | undefined;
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
      await store.apply(next.value);
      converting = true;
      next = await iterator.next();
      converting = false;
      await yieldThread();
    }
    await env.importStep?.("before-compare");
    differences = await env.worker.compare(state, await readStored(store));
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

  await env.importStep?.("before-record");
  const record: ImportRecord = {
    format: "citation-tracker-import",
    version: 1,
    generationId: state.generationId,
    revision: state.revision,
    importedAt: new Date(env.now()).toISOString(),
  };
  const text = JSON.stringify(record) + "\n";
  await IOUtils.writeUTF8(PathUtils.join(temporary, IMPORT_RECORD_FILE), text, {
    flush: true,
    mode: "create",
  });
  await env.importStep?.("before-rename");
  placeFolder(temporary, destination);
  await env.importStep?.("before-receipt");
  await IOUtils.writeUTF8(env.receipt, text, { flush: true, mode: "create" });
  return { kind: "imported" };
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

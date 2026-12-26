import { parseCitationCoverageState } from "../citationCoverageState";
import { parseItemCitationState } from "../itemCitationState";
import { validateLocalStatePayload } from "../localStatePayloadValidation";
import {
  parseLocalCitationState,
  parseLocalMonitoringPreference,
  type LocalCitationSeedValue,
} from "../localStateValidation";
import { parseSyncBundleV2 } from "../syncBundleV2";
import type { MutationStampV2 } from "../syncDocumentV2";
import { sha256Hex } from "../syncHash";
import type {
  CollectionRecord,
  Coverage,
  PaperRecord,
  RelationshipRecord,
  Stamp,
} from "./contract";
import {
  IMPORT_WRITER,
  LegacyStateError,
  type ImportBatch,
  type LeftOut,
  type LegacyState,
} from "./legacyImportContract";

const BATCH_SIZE = 1000;

function dated(time: string): Stamp {
  return { sequence: Date.parse(time), writer: IMPORT_WRITER };
}

function retained(stamp: MutationStampV2): Stamp {
  return { sequence: stamp.sequence, writer: stamp.deviceId };
}

function* batches<
  K extends "papers" | "collections" | "relationships" | "leftOut",
>(kind: K, rows: NonNullable<ImportBatch[K]>): Iterable<ImportBatch> {
  for (let offset = 0; offset < rows.length; offset += BATCH_SIZE)
    yield { [kind]: rows.slice(offset, offset + BATCH_SIZE) };
}

interface Ref {
  libraryID: number;
  key: string;
}
type LocalHistory = LocalCitationSeedValue & {
  seedOpenAlexId: string;
  zoteroItem: Ref;
};

/** The histories of this computer, one for each entry: the first format is read
 * before anything joins two entries of one item. */
function localHistories(content: string): {
  bound: LocalHistory[];
  unbound: string[];
  recoveryPending: boolean;
} {
  if (content && JSON.parse(content).version === 1) {
    const bound: LocalHistory[] = [];
    const unbound: string[] = [];
    for (const [seedOpenAlexId, seed] of Object.entries(
      parseLocalCitationState(content).seeds,
    ))
      if (seed.zoteroItem)
        bound.push({ ...seed, seedOpenAlexId, zoteroItem: seed.zoteroItem });
      else unbound.push(seedOpenAlexId);
    return { bound, unbound, recoveryPending: false };
  }
  const state = parseItemCitationState(content);
  return {
    bound: Object.values(state.items),
    unbound: Object.keys(state.unboundLegacySeeds),
    recoveryPending: state.recoveryPending,
  };
}

interface Decision {
  record: "paper" | "collection";
  libraryID: number;
  key: string;
  on: boolean;
}

/** The decisions of one backup, as 0.21.0 reads the file that it wrote: a value of
 * another version, or one that is no object, is empty. Anything else than its
 * envelope under the checksum of its text throws. */
function decisionsOf(path: string, text: string): Decision[] {
  if (
    path !== `migration/legacy-synced-monitoring/${sha256Hex(text)}/source.json`
  )
    throw new Error("A backup of the older setting is not under its checksum.");
  const envelope = JSON.parse(text) as {
    format?: unknown;
    version?: unknown;
    libraries?: unknown;
  } | null;
  if (
    envelope?.format !== "citation-tracker-legacy-synced-monitoring" ||
    envelope.version !== 1 ||
    !Array.isArray(envelope.libraries)
  )
    throw new Error("A backup of the older setting has another form.");
  const decisions: Decision[] = [];
  for (const library of envelope.libraries as {
    libraryID?: unknown;
    value?: unknown;
  }[]) {
    if (!Number.isSafeInteger(library?.libraryID))
      throw new Error("A backup of the older setting names no library.");
    const libraryID = library.libraryID as number;
    const value = library.value as Record<string, unknown> | null;
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      value.version !== 1
    )
      continue;
    for (const [record, entries] of [
      ["paper", value.papers],
      ["collection", value.collections],
    ] as const)
      if (entries && typeof entries === "object")
        for (const [key, entry] of Object.entries(entries))
          decisions.push({
            record,
            libraryID,
            key,
            on: Boolean((entry as { monitored?: unknown } | null)?.monitored),
          });
  }
  return decisions;
}

/** Validate and resolve all input before returning the first batch. */
export function* convertLegacyState(state: LegacyState): Iterable<ImportBatch> {
  const { payload } = state;
  let citationState: ReturnType<typeof localHistories>;
  let backups: [string, Decision[]][];
  try {
    validateLocalStatePayload(payload);
    citationState = localHistories(payload.citationState);
    backups = Object.entries(state.settingBackups ?? {})
      .sort(([one], [other]) => (one < other ? -1 : 1))
      .map(([path, text]) => [path, decisionsOf(path, text)]);
  } catch (cause) {
    throw new LegacyStateError(
      "invalid-state",
      "Old state failed validation.",
      { cause },
    );
  }
  if (
    citationState.recoveryPending ||
    (payload.syncCanonicalState &&
      (!payload.citationState ||
        JSON.parse(payload.citationState).version !== 2))
  )
    throw new LegacyStateError(
      "recovery-pending",
      "Restore citation history before import.",
    );

  const libraryPaths = Object.values(state.libraries);
  if (new Set(libraryPaths).size !== libraryPaths.length)
    throw new LegacyStateError(
      "unknown-library",
      "Two libraries have the same path.",
    );
  if (!libraryPaths.some((path) => path.startsWith("users/")))
    throw new LegacyStateError("unknown-library", "No library of the user.");

  const bundle = payload.syncCanonicalState
    ? parseSyncBundleV2(payload.syncCanonicalState)
    : undefined;
  const targets = bundle?.document.targets ?? {};
  const coverageRecords = bundle?.document.coverageRecords ?? {};
  const manifests = bundle?.document.citationManifests ?? {};

  const leftOut: LeftOut[] = [];
  const notInZotero = {
    items: new Set(state.notInZotero.items),
    collections: new Set(state.notInZotero.collections),
  };
  /** The path of a record of this computer, or its entry: a number alone does not
   * say which group it was. */
  const placed = (
    source: string,
    record: LeftOut["record"],
    ref: Ref,
    work?: string,
  ): string | undefined => {
    const kind = record === "collection" ? "collections" : "items";
    const key = `${ref.libraryID}:${ref.key}`;
    const library = state.libraries[ref.libraryID];
    const path = `${library}/${kind}/${ref.key}`;
    if (
      library &&
      (!notInZotero[kind].has(key) ||
        path in targets ||
        path in coverageRecords ||
        path in manifests)
    )
      return path;
    leftOut.push({
      source,
      record,
      key,
      ...(work && { work }),
      reason: "not-found",
    });
    return undefined;
  };

  const papers = new Map<string, PaperRecord>();
  const collections = new Map<string, CollectionRecord>();
  const relationships: RelationshipRecord[] = [];
  const paper = (path: string) => {
    let row = papers.get(path);
    if (!row) {
      row = { path };
      papers.set(path, row);
    }
    return row;
  };

  for (const [path, target] of Object.entries(targets)) {
    const monitored = {
      value: target.monitored,
      stamp: retained(target.stamp),
    };
    if (target.kind === "collection")
      collections.set(path, { path, monitored });
    else paper(path).monitored = monitored;
  }
  for (const entry of parseLocalMonitoringPreference(
    payload.monitoredPapers,
    "papers",
  )) {
    const path = placed("monitoredPapers", "paper", entry);
    if (!path) continue;
    const row = paper(path);
    if (!row.monitored?.value)
      row.monitored = { value: true, stamp: dated(entry.addedAt) };
  }
  for (const entry of parseLocalMonitoringPreference(
    payload.monitoredCollections,
    "collections",
  )) {
    const path = placed("monitoredCollections", "collection", entry);
    if (path && !collections.get(path)?.monitored.value)
      collections.set(path, {
        path,
        monitored: { value: true, stamp: dated(entry.addedAt) },
      });
  }

  const histories = new Map<string, LocalHistory[]>();
  for (const history of citationState.bound) {
    const path = placed(
      "citationState",
      "history",
      history.zoteroItem,
      history.seedOpenAlexId,
    );
    if (!path) continue;
    const here = histories.get(path);
    if (here) here.push(history);
    else histories.set(path, [history]);
  }
  for (const work of citationState.unbound)
    leftOut.push({
      source: "citationState",
      record: "history",
      key: work,
      work,
      reason: "no-item",
    });
  const coverage = new Map<string, { key: string; value: Coverage }>();
  for (const { libraryID, key, ...value } of Object.values(
    parseCitationCoverageState(payload.citationCoverageState).entries,
  )) {
    const path = placed(
      "citationCoverageState",
      "coverage",
      { libraryID, key },
      value.seedOpenAlexId,
    );
    if (path) coverage.set(path, { key: `${libraryID}:${key}`, value });
  }

  // A paper with histories of more than one work: none of them is certain, nor is
  // a coverage record, which could name the wrong one. Only its monitoring stays.
  const twoWorks = new Set<string>();
  for (const [path, local] of histories) {
    const canonical = manifests[path];
    const works = new Set(local.map((history) => history.seedOpenAlexId));
    if (canonical) works.add(canonical.seedOpenAlexId);
    if (works.size < 2) continue;
    twoWorks.add(path);
    const reason = "other-work";
    for (const { zoteroItem, seedOpenAlexId } of local)
      leftOut.push({
        source: "citationState",
        record: "history",
        key: `${zoteroItem.libraryID}:${zoteroItem.key}`,
        work: seedOpenAlexId,
        reason,
      });
    if (canonical)
      leftOut.push({
        source: "syncCanonicalState",
        record: "history",
        key: path,
        work: canonical.seedOpenAlexId,
        reason,
      });
    const here = coverage.get(path);
    if (here)
      leftOut.push({
        source: "citationCoverageState",
        record: "coverage",
        key: here.key,
        ...(here.value.seedOpenAlexId && { work: here.value.seedOpenAlexId }),
        reason,
      });
    const there = coverageRecords[path];
    if (there)
      leftOut.push({
        source: "syncCanonicalState",
        record: "coverage",
        key: path,
        ...(there.seedOpenAlexId && { work: there.seedOpenAlexId }),
        reason,
      });
  }

  for (const [path, { stamp, ...value }] of Object.entries(coverageRecords))
    if (!twoWorks.has(path))
      paper(path).coverage = { value, stamp: retained(stamp) };
  for (const [path, { value }] of coverage) {
    if (twoWorks.has(path)) continue;
    const row = paper(path);
    if (!row.coverage || value.assessedAt > row.coverage.value.assessedAt)
      row.coverage = { value, stamp: dated(value.assessedAt) };
  }

  for (const path of new Set([
    ...histories.keys(),
    ...Object.keys(manifests),
  ])) {
    if (twoWorks.has(path)) continue;
    const local = histories.get(path)?.[0];
    const canonical = manifests[path];
    const row = paper(path);
    row.seed = (local ?? canonical).seedOpenAlexId;
    row.startedAt =
      local && (!canonical || local.initializedAt < canonical.initializedAt)
        ? local.initializedAt
        : canonical.initializedAt;
    const check =
      local && (!canonical || local.lastCheckedAt > canonical.lastCheckedAt)
        ? local
        : canonical;
    const known = new Map<string, boolean>();
    for (const work of local?.seenWorkIds ?? []) known.set(work, false);
    for (const work of local?.unreadWorkIds ?? []) known.set(work, true);
    for (const reference of canonical?.chunks ?? [])
      for (const [work, value] of Object.entries(
        bundle!.chunks[reference.hash].works,
      ))
        known.set(work, !!known.get(work) || !value.read.value);

    row.lastCheck = {
      value: {
        at: check.lastCheckedAt,
        totalCount: check.totalCount ?? known.size,
        missing: [],
      },
      stamp: dated(check.lastCheckedAt),
    };
    for (const [work, alert] of known)
      relationships.push({
        paper: path,
        work,
        firstSeen: row.startedAt,
        alert,
      });
  }

  // A decision of a backup that the rows do not have with the same value.
  for (const [source, decisions] of backups) {
    const listed = new Set<string>();
    for (const { record, libraryID, key, on } of decisions) {
      const library = state.libraries[libraryID];
      const taken =
        library &&
        (record === "paper"
          ? papers.get(`${library}/items/${key}`)?.monitored?.value
          : collections.get(`${library}/collections/${key}`)?.monitored.value);
      const entry = `${record} ${libraryID}:${key}`;
      if (taken === on || listed.has(entry)) continue;
      listed.add(entry);
      leftOut.push({
        source,
        record,
        key: `${libraryID}:${key}`,
        reason: "not-confirmed",
      });
    }
  }

  yield* batches("collections", [...collections.values()]);
  yield* batches("papers", [...papers.values()]);
  yield* batches("relationships", relationships);
  yield* batches("leftOut", leftOut);
}

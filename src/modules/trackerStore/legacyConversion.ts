import { parseCitationCoverageState } from "../citationCoverageState";
import { parseItemCitationState } from "../itemCitationState";
import { validateLocalStatePayload } from "../localStatePayloadValidation";
import { parseLocalMonitoringPreference } from "../localStateValidation";
import { parseSyncBundleV2 } from "../syncBundleV2";
import type { MutationStampV2 } from "../syncDocumentV2";
import type {
  CollectionRecord,
  PaperRecord,
  RecordBatch,
  RelationshipRecord,
  Stamp,
} from "./contract";
import {
  IMPORT_WRITER,
  LegacyStateError,
  type LegacyState,
} from "./legacyImportContract";

const BATCH_SIZE = 1000;

function dated(time: string): Stamp {
  return { sequence: Date.parse(time), writer: IMPORT_WRITER };
}

function retained(stamp: MutationStampV2): Stamp {
  return { sequence: stamp.sequence, writer: stamp.deviceId };
}

function* batches<K extends "papers" | "collections" | "relationships">(
  kind: K,
  rows: NonNullable<RecordBatch[K]>,
): Iterable<RecordBatch> {
  for (let offset = 0; offset < rows.length; offset += BATCH_SIZE)
    yield { [kind]: rows.slice(offset, offset + BATCH_SIZE) };
}

/** Validate and resolve all input before returning the first batch. */
export function* convertLegacyState(state: LegacyState): Iterable<RecordBatch> {
  const { payload } = state;
  let citationState;
  try {
    validateLocalStatePayload(payload);
    citationState = parseItemCitationState(payload.citationState);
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
  if (Object.keys(citationState.unboundLegacySeeds).length)
    throw new LegacyStateError(
      "unbound-history",
      "Citation history without an item.",
    );

  const libraryPaths = Object.values(state.libraries);
  if (new Set(libraryPaths).size !== libraryPaths.length)
    throw new LegacyStateError(
      "unknown-library",
      "Two libraries have the same path.",
    );

  const pathFor = (
    ref: { libraryID: number; key: string },
    kind: "items" | "collections",
  ) => {
    const library = state.libraries[ref.libraryID];
    if (!library)
      throw new LegacyStateError(
        "unknown-library",
        `No path for library ${ref.libraryID}.`,
      );
    return `${library}/${kind}/${ref.key}`;
  };

  const bundle = payload.syncCanonicalState
    ? parseSyncBundleV2(payload.syncCanonicalState)
    : undefined;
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

  for (const [path, target] of Object.entries(bundle?.document.targets ?? {})) {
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
    const row = paper(pathFor(entry, "items"));
    if (!row.monitored?.value)
      row.monitored = { value: true, stamp: dated(entry.addedAt) };
  }
  for (const entry of parseLocalMonitoringPreference(
    payload.monitoredCollections,
    "collections",
  )) {
    const path = pathFor(entry, "collections");
    if (!collections.get(path)?.monitored.value)
      collections.set(path, {
        path,
        monitored: { value: true, stamp: dated(entry.addedAt) },
      });
  }
  for (const [path, { stamp, ...value }] of Object.entries(
    bundle?.document.coverageRecords ?? {},
  ))
    paper(path).coverage = { value, stamp: retained(stamp) };
  for (const { libraryID, key, ...value } of Object.values(
    parseCitationCoverageState(payload.citationCoverageState).entries,
  )) {
    const row = paper(pathFor({ libraryID, key }, "items"));
    if (!row.coverage || value.assessedAt > row.coverage.value.assessedAt)
      row.coverage = { value, stamp: dated(value.assessedAt) };
  }

  const histories = new Map(
    Object.values(citationState.items).map((history) => [
      pathFor(history.zoteroItem, "items"),
      history,
    ]),
  );
  const manifests = bundle?.document.citationManifests ?? {};
  for (const path of new Set([
    ...histories.keys(),
    ...Object.keys(manifests),
  ])) {
    const local = histories.get(path);
    const canonical = manifests[path];
    if (local && canonical && local.seedOpenAlexId !== canonical.seedOpenAlexId)
      throw new LegacyStateError(
        "seed-conflict",
        `Conflicting seeds for ${path}.`,
      );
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

  yield* batches("collections", [...collections.values()]);
  yield* batches("papers", [...papers.values()]);
  yield* batches("relationships", relationships);
}

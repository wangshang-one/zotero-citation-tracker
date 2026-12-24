import { parseCitationCoverageState } from "../citationCoverageState";
import { parseItemCitationState } from "../itemCitationState";
import { parseLocalMonitoringPreference } from "../localStateValidation";
import { parseSyncBundleV2 } from "../syncBundleV2";
import { sortedJson } from "../syncPrimitives";
import type {
  Coverage,
  PaperRecord,
  RelationshipRecord,
  Stamped,
} from "./contract";
import {
  IMPORT_WRITER,
  type LegacyState,
  type StoredState,
} from "./legacyImportContract";

/** Re-read the sources by path, and check each field and view of the store.
 * Keep this independent of the conversion, including the selection of winners. */
export function compareWithLegacyState(
  state: LegacyState,
  stored: StoredState,
): string[] {
  const differences: string[] = [];
  function difference(message: string) {
    if (differences.length < 20) differences.push(message);
  }
  function equal(
    path: string,
    field: string,
    expected: unknown,
    actual: unknown,
  ) {
    if (
      JSON.stringify(sortedJson(expected)) !==
      JSON.stringify(sortedJson(actual))
    )
      difference(`${path}: different ${field}`);
  }

  const p = state.payload;
  const bundle = p.syncCanonicalState
    ? parseSyncBundleV2(p.syncCanonicalState)
    : undefined;
  const localPath = (libraryID: number, key: string, collection = false) =>
    `${state.libraries[libraryID]}/${collection ? "collections" : "items"}/${key}`;
  const histories = new Map(
    Object.values(parseItemCitationState(p.citationState).items).map((h) => [
      localPath(h.zoteroItem.libraryID, h.zoteroItem.key),
      h,
    ]),
  );
  const coverage = new Map<string, Coverage>();
  for (const entry of Object.values(
    parseCitationCoverageState(p.citationCoverageState).entries,
  )) {
    const { libraryID, key, ...value } = entry;
    coverage.set(localPath(libraryID, key), value);
  }
  const monitored = new Map<string, string>();
  for (const entry of parseLocalMonitoringPreference(
    p.monitoredPapers,
    "papers",
  ))
    monitored.set(localPath(entry.libraryID, entry.key), entry.addedAt);
  for (const entry of parseLocalMonitoringPreference(
    p.monitoredCollections,
    "collections",
  ))
    monitored.set(localPath(entry.libraryID, entry.key, true), entry.addedAt);

  // The store holds no U+0000 and no half surrogate pair (code points of one unit).
  const storable = (text: string) =>
    [...text]
      .filter((c) => c !== "\0" && !/^[\ud800-\udfff]$/.test(c))
      .join("");

  const targets = bundle?.document.targets ?? {};
  const canonicalCoverage = bundle?.document.coverageRecords ?? {};
  const manifests = bundle?.document.citationManifests ?? {};

  function flag(path: string): Stamped<boolean> | undefined {
    const local = monitored.get(path);
    const canonical = targets[path];
    if (canonical && (canonical.monitored || local === undefined))
      return {
        value: canonical.monitored,
        stamp: {
          writer: canonical.stamp.deviceId,
          sequence: canonical.stamp.sequence,
        },
      };
    if (local !== undefined)
      return {
        value: true,
        stamp: { writer: IMPORT_WRITER, sequence: new Date(local).getTime() },
      };
    return undefined;
  }

  const expectedPaths = new Set([
    ...histories.keys(),
    ...coverage.keys(),
    ...monitored.keys(),
    ...Object.keys(targets),
    ...Object.keys(canonicalCoverage),
    ...Object.keys(manifests),
  ]);
  const actualPapers = new Map<string, PaperRecord>();
  for (const row of stored.records.papers ?? []) {
    if (actualPapers.has(row.path)) difference(`${row.path}: duplicate paper`);
    actualPapers.set(row.path, row);
  }
  const actualCollections = new Map<string, Stamped<boolean>>();
  for (const row of stored.records.collections ?? []) {
    if (actualCollections.has(row.path))
      difference(`${row.path}: duplicate collection`);
    actualCollections.set(row.path, row.monitored);
  }
  const actualRelations = new Map<string, Map<string, RelationshipRecord>>();
  for (const row of stored.records.relationships ?? []) {
    let works = actualRelations.get(row.paper);
    if (!works) actualRelations.set(row.paper, (works = new Map()));
    if (works.has(row.work))
      difference(`${row.paper} ${row.work}: duplicate relationship`);
    works.set(row.work, row);
  }
  const actualCards = new Map<string, StoredState["cards"][number]>();
  for (const row of stored.cards) {
    if (actualCards.has(row.paper))
      difference(`${row.paper}: duplicate card list`);
    actualCards.set(row.paper, row);
  }

  for (const path of expectedPaths) {
    if (path.includes("/collections/")) {
      equal(path, "collection flag", flag(path), actualCollections.get(path));
      actualCollections.delete(path);
      continue;
    }

    const actual = actualPapers.get(path);
    if (!actual) difference(`${path}: missing paper`);
    actualPapers.delete(path);
    equal(path, "paper flag", flag(path), actual?.monitored);

    const localCoverage = coverage.get(path);
    const remoteCoverage = canonicalCoverage[path];
    let expectedCoverage: Stamped<Coverage> | undefined;
    if (
      remoteCoverage &&
      (!localCoverage || remoteCoverage.assessedAt >= localCoverage.assessedAt)
    ) {
      const { stamp, ...value } = remoteCoverage;
      expectedCoverage = {
        value,
        stamp: { writer: stamp.deviceId, sequence: stamp.sequence },
      };
    } else if (localCoverage) {
      expectedCoverage = {
        value: localCoverage,
        stamp: {
          writer: IMPORT_WRITER,
          sequence: new Date(localCoverage.assessedAt).getTime(),
        },
      };
    }
    if (expectedCoverage?.value.identifier) {
      const identifier = storable(expectedCoverage.value.identifier);
      expectedCoverage.value = { ...expectedCoverage.value, identifier };
    }
    equal(path, "coverage", expectedCoverage, actual?.coverage);

    const local = histories.get(path);
    const remote = manifests[path];
    const known = new Set(local?.seenWorkIds);
    const unread = new Set(local?.unreadWorkIds);
    if (remote)
      for (const chunk of remote.chunks)
        for (const work in bundle!.chunks[chunk.hash].works) {
          known.add(work);
          if (!bundle!.chunks[chunk.hash].works[work].read.value)
            unread.add(work);
        }

    const start = [local?.initializedAt, remote?.initializedAt]
      .filter((time): time is string => time !== undefined)
      .sort()[0];
    equal(path, "start", start, actual?.startedAt);
    equal(
      path,
      "seed",
      remote?.seedOpenAlexId ?? local?.seedOpenAlexId,
      actual?.seed,
    );
    const latest =
      remote && (!local || remote.lastCheckedAt >= local.lastCheckedAt)
        ? remote
        : local;
    equal(
      path,
      "last check",
      latest && {
        value: {
          at: latest.lastCheckedAt,
          totalCount: latest.totalCount ?? known.size,
          missing: [],
        },
        stamp: {
          writer: IMPORT_WRITER,
          sequence: new Date(latest.lastCheckedAt).getTime(),
        },
      },
      actual?.lastCheck,
    );

    const relationships = actualRelations.get(path);
    for (const work of known) {
      const row = relationships?.get(work);
      if (!row) difference(`${path} ${work}: missing relationship`);
      else {
        equal(`${path} ${work}`, "first seen", start, row.firstSeen);
        equal(`${path} ${work}`, "alert", unread.has(work), row.alert);
        relationships!.delete(work);
      }
    }
    for (const work of relationships?.keys() ?? [])
      difference(`${path} ${work}: extra relationship`);
    actualRelations.delete(path);

    const cards = actualCards.get(path);
    const shown = new Set(cards?.unread);
    for (const work of unread)
      if (!shown.delete(work))
        difference(`${path} ${work}: missing unread card`);
    for (const work of shown) difference(`${path} ${work}: extra unread card`);
    if (cards && new Set(cards.unread).size !== cards.unread.length)
      difference(`${path}: duplicate unread card`);
    for (const work of cards?.unlisted ?? [])
      difference(`${path} ${work}: unlisted card`);
    actualCards.delete(path);
    equal(path, "stored unread count", unread.size, stored.unreadCounts[path]);
  }

  for (const path of actualPapers.keys()) difference(`${path}: extra paper`);
  for (const path of actualCollections.keys())
    difference(`${path}: extra collection`);
  for (const [path, works] of actualRelations)
    for (const work of works.keys())
      difference(`${path} ${work}: extra relationship`);
  for (const [path, cards] of actualCards)
    if (cards.unread.length || cards.unlisted.length)
      difference(`${path}: extra cards`);
  for (const path of Object.keys(stored.unreadCounts))
    if (!expectedPaths.has(path) || path.includes("/collections/"))
      difference(`${path}: extra stored unread count`);
  for (const row of stored.records.works ?? [])
    difference(`${row.id}: unexpected work record`);
  return differences;
}

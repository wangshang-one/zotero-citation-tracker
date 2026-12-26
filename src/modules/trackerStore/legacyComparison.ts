import { parseCitationCoverageState } from "../citationCoverageState";
import { parseItemCitationState } from "../itemCitationState";
import {
  parseLocalCitationState,
  parseLocalMonitoringPreference,
  type LocalCitationSeedValue,
} from "../localStateValidation";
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
  type LeftOut,
  type LegacyState,
  type StoredState,
} from "./legacyImportContract";

type Listed = Omit<LeftOut, "title">;
const entryName = ({ source, record, key, work, reason }: Listed) =>
  JSON.stringify([key, record, source, work ?? null, reason]);

/** Re-read the sources by path, and check each field and view of the store and
 * each entry of the list. Keep this independent of the conversion, including the
 * selection of winners and of what is left out. */
export function compareWithLegacyState(
  state: LegacyState,
  stored: StoredState,
  leftOut: readonly LeftOut[],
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
  const targets = bundle?.document.targets ?? {};
  const allCanonicalCoverage = bundle?.document.coverageRecords ?? {};
  const allManifests = bundle?.document.citationManifests ?? {};

  /** What has to be on the list, by the state alone. */
  const expectedList: Listed[] = [];

  // Every record of this computer, with the path under which it is certain.
  // Without one it has to be listed: its number has no library, or Zotero does
  // not have its key there and the document does not name that path either.
  const absent = new Set([
    ...state.notInZotero.items.map((key) => `items ${key}`),
    ...state.notInZotero.collections.map((key) => `collections ${key}`),
  ]);
  const certainPath = (
    libraryID: number,
    key: string,
    kind: "items" | "collections",
    entry: Pick<Listed, "source" | "record" | "work">,
  ): string | undefined => {
    const library = state.libraries[libraryID];
    const path = `${library}/${kind}/${key}`;
    const named =
      path in targets || path in allCanonicalCoverage || path in allManifests;
    if (library && (named || !absent.has(`${kind} ${libraryID}:${key}`)))
      return path;
    expectedList.push({
      ...entry,
      key: `${libraryID}:${key}`,
      reason: "not-found",
    });
    return undefined;
  };

  const monitored = new Map<string, string>();
  for (const entry of parseLocalMonitoringPreference(
    p.monitoredPapers,
    "papers",
  )) {
    const path = certainPath(entry.libraryID, entry.key, "items", {
      source: "monitoredPapers",
      record: "paper",
    });
    if (path) monitored.set(path, entry.addedAt);
  }
  for (const entry of parseLocalMonitoringPreference(
    p.monitoredCollections,
    "collections",
  )) {
    const path = certainPath(entry.libraryID, entry.key, "collections", {
      source: "monitoredCollections",
      record: "collection",
    });
    if (path) monitored.set(path, entry.addedAt);
  }

  // The histories, each entry by itself: the first format has them by work, and
  // can have two of one item.
  type Local = LocalCitationSeedValue & { seedOpenAlexId: string };
  const firstFormat =
    !!p.citationState && JSON.parse(p.citationState).version === 1;
  const withItem: Local[] = [];
  const withoutItem: string[] = [];
  if (firstFormat)
    for (const [work, seed] of Object.entries(
      parseLocalCitationState(p.citationState).seeds,
    ))
      if (seed.zoteroItem) withItem.push({ ...seed, seedOpenAlexId: work });
      else withoutItem.push(work);
  else {
    const read = parseItemCitationState(p.citationState);
    withItem.push(...Object.values(read.items));
    withoutItem.push(...Object.keys(read.unboundLegacySeeds));
  }
  for (const work of withoutItem)
    expectedList.push({
      source: "citationState",
      record: "history",
      key: work,
      work,
      reason: "no-item",
    });
  const historiesAt = new Map<string, Local[]>();
  for (const history of withItem) {
    const { libraryID, key } = history.zoteroItem!;
    const path = certainPath(libraryID, key, "items", {
      source: "citationState",
      record: "history",
      work: history.seedOpenAlexId,
    });
    if (path)
      historiesAt.set(path, [...(historiesAt.get(path) ?? []), history]);
  }
  const coverageAt = new Map<string, { key: string; value: Coverage }>();
  for (const entry of Object.values(
    parseCitationCoverageState(p.citationCoverageState).entries,
  )) {
    const { libraryID, key, ...value } = entry;
    const path = certainPath(libraryID, key, "items", {
      source: "citationCoverageState",
      record: "coverage",
      ...(value.seedOpenAlexId && { work: value.seedOpenAlexId }),
    });
    if (path) coverageAt.set(path, { key: `${libraryID}:${key}`, value });
  }

  // A paper whose histories name more than one work has none of them in the
  // store, and no coverage; all of these are on the list.
  const histories = new Map<string, Local>();
  const coverage = new Map<string, Coverage>();
  const canonicalCoverage = { ...allCanonicalCoverage };
  const manifests = { ...allManifests };
  for (const [path, { value }] of coverageAt) coverage.set(path, value);
  for (const [path, here] of historiesAt) {
    const there = allManifests[path];
    const works = [
      ...here.map((history) => history.seedOpenAlexId),
      ...(there ? [there.seedOpenAlexId] : []),
    ];
    if (works.every((work) => work === works[0])) {
      histories.set(path, here[0]);
      continue;
    }
    const reason = "other-work";
    const number = coverageAt.get(path)?.key;
    for (const { zoteroItem, seedOpenAlexId: work } of here)
      expectedList.push({
        source: "citationState",
        record: "history",
        key: `${zoteroItem!.libraryID}:${zoteroItem!.key}`,
        work,
        reason,
      });
    if (there)
      expectedList.push({
        source: "syncCanonicalState",
        record: "history",
        key: path,
        work: there.seedOpenAlexId,
        reason,
      });
    if (number !== undefined) {
      const work = coverage.get(path)!.seedOpenAlexId;
      expectedList.push({
        source: "citationCoverageState",
        record: "coverage",
        key: number,
        ...(work && { work }),
        reason,
      });
    }
    if (path in allCanonicalCoverage) {
      const work = allCanonicalCoverage[path].seedOpenAlexId;
      expectedList.push({
        source: "syncCanonicalState",
        record: "coverage",
        key: path,
        ...(work && { work }),
        reason,
      });
    }
    coverage.delete(path);
    delete canonicalCoverage[path];
    delete manifests[path];
  }

  // The store holds no U+0000 and no half surrogate pair (code points of one unit).
  const storable = (text: string) =>
    [...text]
      .filter((c) => c !== "\0" && !/^[\ud800-\udfff]$/.test(c))
      .join("");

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

  // The decisions of the backups: listed unless the flag that the store has to
  // hold is the same. The values are read as 0.21.0 reads them.
  for (const [source, text] of Object.entries(state.settingBackups ?? {})) {
    const unconfirmed = new Map<string, Listed>();
    const { libraries } = JSON.parse(text) as {
      libraries: { libraryID: number; value: unknown }[];
    };
    for (const { libraryID, value } of libraries) {
      const decided = value as Record<string, unknown> | null;
      if (typeof decided !== "object" || decided?.version !== 1) continue;
      for (const kind of ["papers", "collections"] as const) {
        const entries = decided[kind];
        if (!entries || typeof entries !== "object") continue;
        for (const key of Object.keys(entries)) {
          const wanted = !!(entries as Record<string, { monitored?: unknown }>)[
            key
          ]?.monitored;
          const library = state.libraries[libraryID];
          const folder = kind === "papers" ? "items" : kind;
          if (library && flag(`${library}/${folder}/${key}`)?.value === wanted)
            continue;
          const record = kind === "papers" ? "paper" : "collection";
          unconfirmed.set(`${record} ${libraryID}:${key}`, {
            source,
            record,
            key: `${libraryID}:${key}`,
            reason: "not-confirmed",
          });
        }
      }
    }
    expectedList.push(...unconfirmed.values());
  }

  // The list against what it has to be, entry by entry and in both directions.
  const given = new Set(leftOut.map(entryName));
  const wanted = new Set<string>();
  for (const entry of expectedList) {
    wanted.add(entryName(entry));
    if (!given.has(entryName(entry)))
      difference(`${entry.key}: ${entry.record} not listed as ${entry.reason}`);
  }
  const seen = new Set<string>();
  for (const entry of leftOut) {
    const name = entryName(entry);
    const told = `${entry.key}: ${entry.record} listed as ${entry.reason}`;
    if (!wanted.has(name)) difference(`${told} without a reason in the state`);
    else if (seen.has(name)) difference(`${told} twice`);
    seen.add(name);
  }
  return differences;
}

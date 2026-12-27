/**
 * The store, the device marker and the import on a first start, when the paths
 * they are given do not exist yet (T1), and their claims on such paths (T2).
 * See src/modules/trackerStore/contract.ts.
 *
 * Each test checks first that its target is absent. On Windows the native path
 * functions accept absent paths; on Linux and macOS they need not, so these
 * tests fail there on code that resolves such a path through the file system
 * before it has created it.
 */
import { assert } from "chai";
import type {
  StoreEnvironment,
  StoreOpening,
  TrackerStore,
} from "../src/modules/trackerStore/contract";
import { claimKey } from "../src/modules/trackerStore/claimKey";
import { readDeviceId } from "../src/modules/trackerStore/deviceMarker";
import {
  COLLECTION_A,
  UUID,
  cleanUp,
  environment,
  expectOpen,
  expectStopped,
  open,
  openStore,
  pathOf,
  recordsOf,
  temporaryFolder,
  type TestEnvironment,
} from "./trackerStoreFixtures";

const SEPARATOR = Zotero.isWin ? "\\" : "/";

/** The same directory, spelled with a separator at its end. */
const withTrailingSeparator = (path: string): string => path + SEPARATOR;

/** The same path with its last part in upper case: one target on Windows. */
const inOtherCase = (path: string): string =>
  PathUtils.join(
    PathUtils.parent(path)!,
    PathUtils.filename(path).toUpperCase(),
  );

/** The test's environment with `change` applied to its store's directory. */
const spelled = (
  env: TestEnvironment,
  change: (path: string) => string,
): StoreEnvironment => ({ ...env, directory: change(env.directory) });

async function assertAbsent(path: string, what: string): Promise<void> {
  assert.isFalse(await IOUtils.exists(path), `${what} does not exist yet`);
}

/** Waits for every call and fails with the first rejection, so that no store
 * opened by another of them is left open behind a failure. */
async function settled<T>(calls: Promise<T>[]): Promise<T[]> {
  const results = await Promise.allSettled(calls);
  const failure = results.find((result) => result.status === "rejected");
  if (failure) throw (failure as PromiseRejectedResult).reason;
  return results.map((result) => (result as PromiseFulfilledResult<T>).value);
}

const outcomeOf = (opening: StoreOpening): string =>
  opening.kind === "stopped" ? `stopped: ${opening.reason}` : opening.kind;

/**
 * Opens all of `envs` at once, each a spelling of one store's directory, and
 * requires that exactly one opening holds the store and the other stops with
 * `already-open`. Returns the store that is open.
 */
async function oneOfTwoOpens(envs: StoreEnvironment[]): Promise<TrackerStore> {
  const openings = await settled(envs.map((env) => open(env)));
  assert.deepEqual(
    openings.map(outcomeOf).sort(),
    ["open", "stopped: already-open"],
    "one opening holds the store, the other stops",
  );
  return expectOpen(openings.find((opening) => opening.kind === "open")!).store;
}

/** The one write of `assertHeldAgainst`, as the store must show it. */
const HELD = [{ path: COLLECTION_A, monitored: true }];

/** While `store` holds the directory, no spelling of it opens a second store;
 * once it is closed, the store opens again with exactly what was written. */
async function assertHeldAgainst(
  env: TestEnvironment,
  store: TrackerStore,
  spellings: StoreEnvironment[],
): Promise<void> {
  await store.write({ collections: HELD });
  // Every record with its stamps, taken before any competing opening.
  const records = await recordsOf(store);
  for (const spelling of spellings)
    expectStopped(await open(spelling), "already-open");
  assert.deepEqual(await store.collections(), HELD, "the store that holds");
  assert.deepEqual(await recordsOf(store), records, "the records it holds");
  await store.close();
  const again = await openStore(env, { expectExisting: true });
  assert.deepEqual(await again.collections(), HELD, "the store again");
  assert.deepEqual(await recordsOf(again), records, "its records again");
  await again.close();
}

async function assertPersisted(
  env: StoreEnvironment,
  device: string,
): Promise<void> {
  assert.match(device, UUID);
  assert.equal(
    (await IOUtils.readUTF8(env.deviceMarker)).trim(),
    device,
    "the marker holds the ID that was returned",
  );
  assert.equal(await readDeviceId(env), device, "a later call keeps it");
}

describe("tracker store on first use, when its paths do not exist yet", function () {
  this.timeout(60_000);

  afterEach(cleanUp);

  describe("T1: first use", function () {
    it("T1: opens a new store in a directory that does not exist yet, also below folders that do not", async function () {
      const folder = await temporaryFolder();
      for (const directory of [
        PathUtils.join(folder, "citation-tracker"),
        PathUtils.join(folder, "not", "yet", "citation-tracker"),
      ]) {
        await assertAbsent(directory, directory);
        const env = await environment(directory);
        const store = await openStore(env);
        assert.isTrue(
          await IOUtils.exists(pathOf(env, "database")),
          `${directory}: the database is created`,
        );
        await assertHeldAgainst(env, store, [env]);
      }
    });

    it("T1: reads a device ID whose marker lies below folders that do not exist yet, and keeps it", async function () {
      const env = await environment();
      env.deviceMarker = PathUtils.join(
        await temporaryFolder(),
        "not",
        "yet",
        "device-id",
      );
      await assertAbsent(PathUtils.parent(env.deviceMarker)!, "its folder");
      await assertPersisted(env, await readDeviceId(env));
    });
  });

  describe("T2: claims on targets that do not exist yet", function () {
    it("T2: opens one store and stops the other of two openings of a directory that does not exist yet, and holds the claim once it exists", async function () {
      const env = await environment();
      await assertAbsent(env.directory, "the directory");
      const store = await oneOfTwoOpens([env, env]);
      await assertHeldAgainst(env, store, [env]);
    });

    it("T2: gives two reads of a marker that does not exist yet one ID, the one it keeps", async function () {
      const env = await environment();
      env.deviceMarker = PathUtils.join(
        await temporaryFolder(),
        "not",
        "yet",
        "device-id",
      );
      await assertAbsent(env.deviceMarker, "the marker");
      const [first, second] = await settled([
        readDeviceId(env),
        readDeviceId(env),
      ]);
      assert.equal(second, first, "both reads give one ID");
      await assertPersisted(env, first);
    });

    it("T2: counts a directory spelled with a separator at its end as the same claim", async function () {
      const env = await environment();
      const trailing = spelled(env, withTrailingSeparator);
      await assertAbsent(env.directory, "the directory");
      const store = await oneOfTwoOpens([env, trailing]);
      await assertHeldAgainst(env, store, [env, trailing]);
    });

    it("T2: counts spellings that differ only in case as the same claim on Windows", async function () {
      if (!Zotero.isWin) this.skip();

      const env = await environment();
      const other = spelled(env, inOtherCase);
      await assertAbsent(env.directory, "the directory");
      const store = await oneOfTwoOpens([env, other]);
      await assertHeldAgainst(env, store, [env, other]);

      const marked = await environment();
      marked.deviceMarker = PathUtils.join(
        await temporaryFolder(),
        "not",
        "yet",
        "device-id",
      );
      const markedOther = {
        ...marked,
        deviceMarker: inOtherCase(marked.deviceMarker),
      };
      await assertAbsent(marked.deviceMarker, "the marker");
      const [first, second] = await settled([
        readDeviceId(marked),
        readDeviceId(markedOther),
      ]);
      assert.equal(second, first, "both reads give one ID");
      await assertPersisted(marked, first);
    });
  });

  describe("the claim key", function () {
    const same = (paths: string[]): void => {
      for (const path of paths)
        assert.equal(claimKey(path), claimKey(paths[0]), path);
    };
    const different = (paths: string[]): void =>
      assert.lengthOf(new Set(paths.map(claimKey)), paths.length);

    it("joins the spellings of one path and keeps others apart on Windows", function () {
      if (!Zotero.isWin) this.skip();
      same([
        "C:\\Data\\x",
        "c:/data/X/",
        "C:\\\\Data\\\\x",
        "C:\\Data\\.\\x",
        "C:\\Data\\y\\..\\x",
        "C:\\..\\Data\\x",
      ]);
      same([
        "\\\\Server\\Share\\x",
        "//server/share/X/",
        "\\\\server\\share\\y\\..\\x",
        "\\\\server\\share\\..\\x",
      ]);
      same(["C:\\", "c:/"]);
      same(["\\\\?\\C:\\Data\\x", "\\\\?\\c:\\data\\X"]);
      different([
        "C:\\x",
        "D:\\x",
        "C:x",
        "C:\\",
        "C:\\server\\share\\x",
        "\\\\server\\share\\x",
        "\\\\server\\other\\x",
        "\\server\\share\\x",
        "\\\\?\\C:\\x\\..\\y",
        "\\\\?\\C:\\y",
      ]);
    });

    it("joins the spellings of one path and keeps others apart on Linux and macOS", function () {
      if (Zotero.isWin) this.skip();
      same(["/data/x", "/data/x/", "/data//x", "/data/./x", "/data/y/../x"]);
      same(["/x", "/../x"]);
      different(["/", "/data/x", "/data/X", "/data\\x", "data/x", "../x"]);
    });
  });
});

/// <reference types="mocha" />
import { assert } from "chai";
import { fixture } from "../artifacts/local-state-stage-a/fixture";
import { LOCAL_STATE_COMPONENT_KEYS } from "../src/modules/localStateWorkerProtocol";
import type {
  LocalStateComponentKey,
  LocalStatePayload,
} from "../src/modules/localStateFiles";
import {
  LocalStateWorkerClient,
  LocalStateWorkerClosedError,
  readCurrentLocalStateWithWorker,
} from "../src/modules/localStateWorkerClient";
import { publishLocalStateGeneration } from "../src/modules/localStateGenerationStore";
import { zoteroLocalStateGenerationIo } from "../src/modules/localStateGenerationIo";
import { openLocalStateRuntime } from "../src/modules/localStateRuntime";
import { parseSyncBundleV2 } from "../src/modules/syncBundleV2";

const TEST_WORKER_URL =
  "chrome://zotero-plugin-scaffold-test-runner/content/local-state-worker.js";

async function installProductionWorker(
  win: any,
  profile: nsIFile,
): Promise<void> {
  const scaffoldRoot = profile.parent!.parent!.path;
  const workerSource = await win.IOUtils.readUTF8(
    win.PathUtils.join(
      scaffoldRoot,
      "build",
      "addon",
      "content",
      "scripts",
      "local-state-worker.js",
    ),
  );
  await win.IOUtils.writeUTF8(
    win.PathUtils.join(
      scaffoldRoot,
      "test",
      "resource",
      "content",
      "local-state-worker.js",
    ),
    workerSource,
  );
}

async function rejected(
  promise: Promise<unknown>,
  expected: string | (new (...args: never[]) => Error),
): Promise<void> {
  try {
    await promise;
  } catch (error) {
    const actual = error as { name?: unknown; message?: unknown };
    const actualName = String(actual?.name ?? "");
    const actualMessage = String(actual?.message ?? "");
    if (typeof expected === "string") {
      if (!actualMessage.includes(expected)) {
        throw new Error(
          `Expected rejection message to include '${expected}', received '${actualMessage}'.`,
          { cause: error },
        );
      }
    } else if (actualName !== expected.name) {
      throw new Error(
        `Expected rejection '${expected.name}', received '${actualName}'.`,
        { cause: error },
      );
    }
    return;
  }
  assert.fail("Expected the operation to reject.");
}

describe("production local state worker", function () {
  this.timeout(30_000);

  it("prepares, verifies, and reloads exact components off the UI thread", async function () {
    const win = Zotero.getMainWindow() as any;
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile);
    assert.equal(profile.leafName, "profile");
    assert.equal(profile.parent!.leafName, "test");
    assert.equal(profile.parent!.parent!.leafName, ".scaffold");
    await installProductionWorker(win, profile);
    const payload = fixture(2);
    let client: LocalStateWorkerClient | undefined;
    let step = "construct";
    try {
      client = new LocalStateWorkerClient(win, TEST_WORKER_URL);
      step = "ping";
      await client.ping();
      step = "upgrade item citation history in worker";
      const upgraded = await client.upgradeCitations(payload, { "users/1": 1 });
      const upgradedState = JSON.parse(upgraded.citationState);
      assert.equal(upgradedState.version, 2);
      assert.isTrue(upgradedState.recoveryPending);
      assert.equal(Object.keys(upgradedState.items).length, 2);
      assert.equal(upgraded.syncCanonicalState, payload.syncCanonicalState);
      assert.deepEqual(
        await client.upgradeCitations(upgraded, { "users/1": 1 }),
        upgraded,
      );
      step = "prepare";
      const prepared = await client.prepare(payload);
      assert.equal(prepared.summary.monitoredPapers, 2);
      const changed = prepared.components.monitoredPapers.bytes.slice();
      step = "verify prepared components";
      for (const key of LOCAL_STATE_COMPONENT_KEYS) {
        const component = prepared.components[key];
        await client.verifyComponent(key, component.bytes, {
          file: key,
          bytes: component.bytes.byteLength,
          sha256: component.sha256,
        });
      }

      changed[0] ^= 1;
      step = "reject damaged component";
      await rejected(
        client.verifyComponent("monitoredPapers", changed, {
          file: "monitored-papers.json",
          bytes: changed.byteLength,
          sha256: prepared.components.monitoredPapers.sha256,
        }),
        "failed SHA-256 verification",
      );

      step = "prepare reload";
      const reloaded = await client.prepare(payload);
      step = "begin reload";
      await client.beginLoad();
      step = "load components";
      for (const key of LOCAL_STATE_COMPONENT_KEYS) {
        const component = reloaded.components[key];
        await client.loadComponent(key, component.bytes, {
          file: key,
          bytes: component.bytes.byteLength,
          sha256: component.sha256,
        });
      }
      step = "finish reload";
      const loaded = await client.finishLoad();
      assert.deepEqual(loaded.payload, payload);
      assert.deepEqual(loaded.summary, reloaded.summary);

      step = "generation publish";
      const generationPayload = await client.prepare(payload);
      const generationId = "11111111-1111-4111-8111-111111111111";
      const root = win.PathUtils.join(
        profile.path,
        `citationtracker-worker-generation-${Date.now()}`,
      );
      const published = await publishLocalStateGeneration(
        {
          root,
          generationId,
          revision: 1,
          committedAt: "2026-09-06T00:00:00.000Z",
          parentGenerationId: null,
          migrationSourceHash: null,
          components: generationPayload.components,
        },
        zoteroLocalStateGenerationIo,
        client.componentVerifier(),
      );
      assert.equal(published.pointer.currentGenerationId, generationId);
      step = "generation reload";
      const generation = await readCurrentLocalStateWithWorker(
        root,
        zoteroLocalStateGenerationIo,
        client,
      );
      assert.deepEqual(generation.payload, payload);
      assert.deepEqual(generation.summary, generationPayload.summary);
      assert.equal(generation.generation.pointer.currentRevision, 1);

      step = "reject invalid payload";
      await rejected(
        client.prepare({ ...payload, syncDocumentId: "INVALID" }),
        "document ID is invalid",
      );
      step = "close";
      client.close();
      step = "reject after close";
      await rejected(client.ping(), LocalStateWorkerClosedError);
    } catch (error) {
      const actual = error as { name?: unknown; message?: unknown };
      throw new Error(
        `Production local state worker failed during '${step}': ${String(actual?.name ?? "unknown")}: ${String(actual?.message ?? error)}`,
        { cause: error },
      );
    } finally {
      client?.close();
    }
  });

  it("opens, migrates, transacts, and closes one owned runtime", async function () {
    const win = Zotero.getMainWindow() as any;
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile);
    const root = win.PathUtils.join(
      profile.path,
      `citationtracker-worker-runtime-${Date.now()}`,
    );
    const payload = fixture(2);
    const values: LocalStatePayload = { ...payload };
    const userValues = new Set<LocalStateComponentKey>(
      LOCAL_STATE_COMPONENT_KEYS,
    );
    let client: LocalStateWorkerClient | undefined;
    let id = 0;
    let step = "construct";
    try {
      client = new LocalStateWorkerClient(win, TEST_WORKER_URL);
      step = "open";
      const runtime = await openLocalStateRuntime({
        root,
        io: zoteroLocalStateGenerationIo,
        legacy: {
          read: (key) => values[key],
          hasUserValue: (key) => userValues.has(key),
          clear(key) {
            userValues.delete(key);
            values[key] = "";
          },
        },
        worker: client,
        createGenerationId: () =>
          id++ === 0
            ? "33333333-3333-4333-8333-333333333333"
            : "44444444-4444-4444-8444-444444444444",
        now: () => `2026-09-06T00:00:0${id}.000Z`,
      });

      step = "assert migration";
      assert.equal(runtime.migration.status, "imported");
      assert.deepEqual(runtime.readSnapshot().payload, payload);
      assert.equal(userValues.size, 0);
      step = "no-op transaction";
      const noChange = await runtime.transact((current) => ({
        ...current.payload,
      }));
      assert.isFalse(noChange.changed);
      assert.equal(noChange.snapshot.revision, 1);
      step = "changed transaction";
      const nextObservedSequence =
        parseSyncBundleV2(payload.syncCanonicalState).document.maxSequence + 1;
      const changed = await runtime.transact((current) => ({
        ...current.payload,
        syncLogicalClockState: JSON.stringify({
          version: 1,
          observedSequence: nextObservedSequence,
        }),
      }));
      assert.isTrue(changed.changed);
      assert.equal(changed.snapshot.revision, 2);

      step = "close";
      await runtime.close();
      await runtime.close();
      step = "verify closed";
      await rejected(client.ping(), LocalStateWorkerClosedError);
    } catch (error) {
      const actual = error as { name?: unknown; message?: unknown };
      throw new Error(
        `Local state runtime failed during '${step}': ${String(actual?.name ?? "unknown")}: ${String(actual?.message ?? error)}`,
        { cause: error },
      );
    } finally {
      client?.close();
    }
  });
});

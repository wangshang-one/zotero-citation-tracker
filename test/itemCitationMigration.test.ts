import { assert } from "chai";
import { fixture } from "../artifacts/local-state-stage-a/fixture";
import { prepareItemCitationUpgrade } from "../src/modules/itemCitationUpgrade";
import { upgradeItemCitationStorage } from "../src/modules/itemCitationMigration";
import {
  LOCAL_STATE_COMPONENT_KEYS,
  type LocalStatePayload,
} from "../src/modules/localStateFiles";
import { validateLocalStatePayload } from "../src/modules/localStatePayloadValidation";
import { sha256Hex } from "../src/modules/syncHash";
import type {
  LocalStateGenerationIo,
  PreparedLocalStateComponents,
} from "../src/modules/localStateGenerationStore";
import type { LocalStateSnapshot } from "../src/modules/localStateStore";

const libraries = { "users/1": 1 };
function harness() {
  let snapshot: LocalStateSnapshot = {
    revision: 1,
    generationId: "11111111-1111-4111-8111-111111111111",
    payload: fixture(1),
  };
  let writes = 0,
    fail = false;
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const encoder = new TextEncoder(),
    decoder = new TextDecoder();
  const runtime = {
    readSnapshot: () => snapshot,
    async transact(
      mutator: (
        current: LocalStateSnapshot,
      ) => LocalStatePayload | Promise<LocalStatePayload>,
      revision?: number,
    ) {
      assert.equal(revision, snapshot.revision);
      const payload = await mutator(snapshot);
      writes++;
      snapshot = { ...snapshot, revision: snapshot.revision + 1, payload };
      return { changed: true, snapshot };
    },
  };
  const worker = {
    async upgradeCitations(
      payload: LocalStatePayload,
      mapping: Record<string, number>,
    ) {
      return prepareItemCitationUpgrade(payload, mapping);
    },
    async prepare(payload: LocalStatePayload) {
      const summary = validateLocalStatePayload(payload);
      return {
        summary,
        components: Object.fromEntries(
          LOCAL_STATE_COMPONENT_KEYS.map((key) => [
            key,
            {
              bytes: encoder.encode(payload[key]),
              sha256: sha256Hex(payload[key]),
            },
          ]),
        ) as PreparedLocalStateComponents,
      };
    },
    async verifyComponent(
      _key: unknown,
      bytes: Uint8Array<ArrayBuffer>,
      expected: { sha256: string },
    ) {
      assert.equal(sha256Hex(decoder.decode(bytes)), expected.sha256);
    },
  };
  const io: LocalStateGenerationIo = {
    join: (...parts) => parts.join("/"),
    exists: async (path) => files.has(path),
    makeDirectory: async () => {},
    read: async (path) => files.get(path)!.slice(),
    write: async (path, bytes) => {
      if (fail) throw new Error("backup failure");
      files.set(path, bytes.slice());
    },
    availableBytes: async () => 1e9,
  };
  return {
    runtime,
    worker,
    io,
    files,
    get writes() {
      return writes;
    },
    set fail(value: boolean) {
      fail = value;
    },
  };
}

describe("item citation migration transaction", function () {
  it("rejects insufficient disk space before writing a backup", async function () {
    const h = harness();
    h.io.availableBytes = async () => 0;
    try {
      await upgradeItemCitationStorage(
        h.runtime,
        h.worker,
        "root",
        h.io,
        libraries,
      );
      assert.fail("expected rejection");
    } catch (error) {
      assert.include(String(error), "Insufficient space");
    }
    assert.equal(h.files.size, 0);
    assert.equal(h.writes, 0);
  });

  it("does not publish when an existing backup has been damaged", async function () {
    const h = harness();
    const path =
      "root/item-citation-v2-backups/11111111-1111-4111-8111-111111111111/citation-state.json";
    h.files.set(path, new TextEncoder().encode("damaged"));
    try {
      await upgradeItemCitationStorage(
        h.runtime,
        h.worker,
        "root",
        h.io,
        libraries,
      );
      assert.fail("expected rejection");
    } catch (error) {
      assert.include(String(error), "backup length differs");
    }
    assert.equal(h.writes, 0);
  });

  it("preserves canonical history, logical clocks and a persistent recovery gate", function () {
    const source = fixture(1);
    const next = prepareItemCitationUpgrade(source, libraries);
    const state = JSON.parse(next.citationState);
    assert.isTrue(state.recoveryPending);
    assert.equal(Object.keys(state.items).length, 1);
    assert.equal(next.syncCanonicalState, source.syncCanonicalState);
    assert.equal(next.syncLogicalClockState, source.syncLogicalClockState);
    assert.deepEqual(prepareItemCitationUpgrade(next, libraries), next);
  });

  it("rejects incompatible local and canonical history without picking the newest timestamp", function () {
    const source = fixture(1),
      state = JSON.parse(source.citationState);
    Object.values<any>(state.seeds)[0].unreadWorkIds = [];
    source.citationState = JSON.stringify(state);
    assert.throws(
      () => prepareItemCitationUpgrade(source, libraries),
      "disagree",
    );
  });

  it("retains unbound history and does not require hosted recovery for local-only data", function () {
    const source = fixture(0);
    source.syncCanonicalState = "";
    source.syncDocumentId = "";
    source.citationState = JSON.stringify({
      version: 1,
      seeds: {
        W123: {
          seenWorkIds: ["W456"],
          unreadWorkIds: ["W456"],
          initializedAt: "2026-09-15T00:00:00.000Z",
          lastCheckedAt: "2026-09-15T00:00:00.000Z",
        },
      },
    });
    const state = JSON.parse(
      prepareItemCitationUpgrade(source, {}).citationState,
    );
    assert.isFalse(state.recoveryPending);
    assert.deepEqual(state.unboundLegacySeeds.W123.unreadWorkIds, ["W456"]);
  });

  it("verifies the backup before publishing, and repeated startup does not write again", async function () {
    const h = harness();
    const source = h.runtime.readSnapshot().payload.citationState;
    await upgradeItemCitationStorage(
      h.runtime,
      h.worker,
      "root",
      h.io,
      libraries,
    );
    assert.equal(h.writes, 1);
    const file = [...h.files].find(([path]) =>
      path.endsWith("/citation-state.json"),
    );
    assert.equal(new TextDecoder().decode(file![1]), source);
    await upgradeItemCitationStorage(
      h.runtime,
      h.worker,
      "root",
      h.io,
      libraries,
    );
    assert.equal(h.writes, 1);
  });

  it("backup failure never publishes the new component", async function () {
    const h = harness();
    h.fail = true;
    try {
      await upgradeItemCitationStorage(
        h.runtime,
        h.worker,
        "root",
        h.io,
        libraries,
      );
      assert.fail("expected failure");
    } catch (error) {
      assert.include(String(error), "backup failure");
    }
    assert.equal(h.writes, 0);
    assert.equal(
      JSON.parse(h.runtime.readSnapshot().payload.citationState).version,
      1,
    );
  });
});

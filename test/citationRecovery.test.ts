import { assert } from "chai";
import { fixture } from "../artifacts/local-state-stage-a/fixture";
import { prepareItemCitationUpgrade } from "../src/modules/itemCitationUpgrade";
import { finishCitationHistoryRecovery } from "../src/modules/citationRecovery";
import { assertCitationHistoryReady } from "../src/modules/citationState";
import {
  installLocalStateRuntime,
  uninstallLocalStateRuntime,
  localStateRuntimeEpoch,
} from "../src/modules/localStateAccess";
import type { LocalStateRuntime } from "../src/modules/localStateRuntime";

describe("citation recovery gate", function () {
  it("persists on failed publication, rejects stale callbacks, and releases idempotently", async function () {
    let payload = prepareItemCitationUpgrade(fixture(1), { "users/1": 1 });
    let fail = true;
    const snapshot = () => ({ revision: 1, generationId: null, payload });
    const runtime = {
      readSnapshot: snapshot,
      async transact(mutator: Parameters<LocalStateRuntime["transact"]>[0]) {
        const next = await mutator(snapshot());
        if (fail) throw new Error("publication failed");
        const changed = next !== payload;
        payload = next;
        return { changed, snapshot: snapshot() };
      },
    } as unknown as LocalStateRuntime;
    installLocalStateRuntime(runtime);
    try {
      assert.throws(assertCitationHistoryReady, "manual synchronization");
      try {
        await finishCitationHistoryRecovery();
        assert.fail("expected rejection");
      } catch (error) {
        assert.include(String(error), "publication failed");
      }
      assert.isTrue(JSON.parse(payload.citationState).recoveryPending);
      fail = false;
      try {
        await finishCitationHistoryRecovery(
          undefined,
          localStateRuntimeEpoch() - 1,
        );
        assert.fail("expected rejection");
      } catch (error) {
        assert.include(String(error), "runtime changed");
      }
      assert.isTrue(JSON.parse(payload.citationState).recoveryPending);
      try {
        await finishCitationHistoryRecovery({
          throwIfCancelled() {
            throw new Error("session changed");
          },
        });
        assert.fail("expected rejection");
      } catch (error) {
        assert.include(String(error), "session changed");
      }
      assert.isTrue(JSON.parse(payload.citationState).recoveryPending);
      const canonical = payload.syncCanonicalState;
      assert.isTrue(await finishCitationHistoryRecovery());
      assert.isFalse(await finishCitationHistoryRecovery());
      assert.doesNotThrow(assertCitationHistoryReady);
      assert.equal(payload.syncCanonicalState, canonical);
    } finally {
      uninstallLocalStateRuntime(runtime);
    }
  });
});

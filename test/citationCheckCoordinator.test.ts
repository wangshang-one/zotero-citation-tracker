import { assert } from "chai";
import { runExclusiveCitationChecks } from "../src/modules/citationCheckCoordinator";

describe("citation check coordinator", function () {
  it("serializes the same paper while allowing unrelated papers to run", async function () {
    const first = { libraryID: 1, key: "ITEM0001" };
    const second = { libraryID: 1, key: "ITEM0002" };
    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const firstRun = runExclusiveCitationChecks([first], async () => {
      events.push("first-start");
      await firstGate;
      events.push("first-end");
    });
    const queuedRun = runExclusiveCitationChecks([first], async () => {
      events.push("queued");
    });
    const unrelatedRun = runExclusiveCitationChecks([second], async () => {
      events.push("unrelated");
    });

    await unrelatedRun;
    assert.deepEqual(events, ["first-start", "unrelated"]);
    releaseFirst();
    await Promise.all([firstRun, queuedRun]);
    assert.deepEqual(events, [
      "first-start",
      "unrelated",
      "first-end",
      "queued",
    ]);
  });

  it("releases reservations after an operation fails", async function () {
    const target = { libraryID: 1, key: "ITEM0003" };
    let rejected = false;
    try {
      await runExclusiveCitationChecks([target], async () => {
        throw new Error("failed");
      });
    } catch {
      rejected = true;
    }
    assert.isTrue(rejected);

    const result = await runExclusiveCitationChecks([target], async () => 42);
    assert.equal(result, 42);
  });
});

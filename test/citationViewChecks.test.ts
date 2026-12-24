import { assert } from "chai";
import {
  CitationViewChecks,
  type CitationViewCheckProgress,
} from "../src/modules/citationViewChecks";
import { isOpenAlexRequestCancelled } from "../src/modules/openalex";
import { runExclusiveCitationChecks } from "../src/modules/citationCheckCoordinator";

describe("shared window citation refresh", function () {
  const controller = () => new (Zotero.getMainWindow().AbortController)();

  it("detaches cancelled views without releasing the underlying transaction reservation", async function () {
    const service = new CitationViewChecks<number>(controller);
    const first = controller();
    const target = { libraryID: 1, key: "LOCK2222" };
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let laterRan = false;
    const a = service
      .run(
        "1:LOCK2222",
        () =>
          runExclusiveCitationChecks([target], async () => {
            entered();
            await gate;
            return 1;
          }),
        () => {},
        first.signal,
      )
      .catch((error) => error);
    await started;
    first.abort();
    assert.isTrue(isOpenAlexRequestCancelled(await a));
    const b = service.run(
      "1:LOCK2222",
      () =>
        runExclusiveCitationChecks([target], async () => {
          laterRan = true;
          return 2;
        }),
      () => {},
      controller().signal,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.isFalse(laterRan);
    release();
    assert.equal(await b, 2);
  });

  it("shares an equivalent refresh and does not cancel another view's subscription", async function () {
    const service = new CitationViewChecks<number>(controller);
    const first = controller(),
      second = controller();
    let finish!: (value: number) => void;
    let runs = 0;
    let sharedSignal!: AbortSignal;
    const execute = async (_progress: unknown, signal: AbortSignal) => {
      runs++;
      sharedSignal = signal;
      return new Promise<number>((resolve) => {
        finish = resolve;
      });
    };
    const a = service
      .run("1:AAAA2222", execute, () => {}, first.signal)
      .catch((error) => error);
    const b = service.run("1:AAAA2222", execute, () => {}, second.signal);
    await Promise.resolve();
    first.abort();
    assert.isTrue(isOpenAlexRequestCancelled(await a));
    assert.isFalse(sharedSignal.aborted);
    finish(7);
    assert.equal(await b, 7);
    assert.equal(runs, 1);
  });

  it("skips work cancelled before admission and allows a fresh request", async function () {
    const service = new CitationViewChecks<number>(controller);
    const first = controller();
    let runs = 0;
    const execute = async () => ++runs;
    const a = service
      .run("1:AAAA2222", execute, () => {}, first.signal)
      .catch((error) => error);
    first.abort();
    const b = service.run("1:AAAA2222", execute, () => {}, controller().signal);
    assert.isTrue(isOpenAlexRequestCancelled(await a));
    assert.equal(await b, 1);
    assert.equal(runs, 1);
  });

  it("isolates progress errors and keeps different item identities separate", async function () {
    const service = new CitationViewChecks<number>(controller);
    let runs = 0;
    const execute = async (
      progress: (value: CitationViewCheckProgress) => void,
    ) => {
      runs++;
      progress({ page: 1, loaded: 1, total: 2 });
      return 1;
    };
    const results = await Promise.all([
      service.run(
        "1:AAAA2222",
        execute,
        () => {
          throw new Error("closed view");
        },
        controller().signal,
      ),
      service.run("1:BBBB2222", execute, () => {}, controller().signal),
    ]);
    assert.deepEqual(results, [1, 1]);
    assert.equal(runs, 2);
  });
});

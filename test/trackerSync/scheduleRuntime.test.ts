/** The runtime's side of the synchronization: which writes it tells the schedule of,
 * and when it begins and ends it. */
import { assert } from "chai";
import type { TrackerStore } from "../../src/modules/trackerStore/contract";
import { readDeviceId } from "../../src/modules/trackerStore/deviceMarker";
import {
  startTrackerRuntime,
  stopTrackerRuntime,
  trackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import type { TrackerRuntime } from "../../src/modules/trackerStore/runtimeContract";
import {
  cleanupRuntime,
  deferred,
  fixture,
  type Fixture,
  running,
  settledValue,
  until,
} from "../trackerStore/fixtures";
import {
  ACCOUNT,
  check,
  LOCAL_LIBRARY,
  LOCAL_PAPER,
  PAPER_A,
} from "../trackerStoreFixtures";
import { foreign, foreignWork } from "./fixtures";
import { own } from "./scheduleFixtures";

const monitor = (path: string) => ({ papers: [{ path, monitored: true }] });

describe("C11 the runtime and its synchronization", function () {
  this.timeout(60_000);

  let f: Fixture;
  let store: TrackerStore;
  const { logError } = Zotero;
  let logged: unknown[];

  beforeEach(async function () {
    f = await fixture();
    f.environment.onStoreOpened = (opened) => (store = opened);
    logged = [];
    Zotero.logError = ((error: unknown) => logged.push(error)) as never;
  });

  afterEach(async function () {
    Zotero.logError = logError;
    await cleanupRuntime();
  });

  // Faults: a click of one kind that waits for the regular cycle; a pull that asks for
  // a push, so that two computers wake each other for ever; a click that changed
  // nothing and costs a request.
  it("tells of the changes made here, and of nothing else", async function () {
    const runtime = await running(f);
    let told = 0;
    const end = runtime.onLocalChange(() => told++);
    const of = async (what: () => Promise<unknown>) => {
      told = 0;
      await what();
      return told;
    };
    const click = { paper: PAPER_A, work: "W2", read: true };
    const move = { from: LOCAL_LIBRARY, to: "users/7" };

    assert.equal(await of(() => runtime.write(monitor(own(1)))), 1);
    assert.equal(
      await of(() => runtime.write(monitor(own(1)))),
      0,
      "a write that changes no row",
    );
    f.files.time += 60_000;
    assert.equal(
      await of(() =>
        runtime.recordCheck(check(f.files, PAPER_A, ["W1", "W2", "W3"])),
      ),
      1,
      "a check",
    );
    assert.equal(await of(() => runtime.mark(click)), 1, "a click");
    assert.equal(await of(() => runtime.mark(click)), 0, "a late click");
    await runtime.write(monitor(LOCAL_PAPER));
    assert.equal(await of(() => runtime.moveLibrary(move)), 1, "a library");

    const others = await of(async () => {
      await runtime.setAccount(ACCOUNT);
      await runtime.apply(foreign(1), "5");
      await runtime.recountUnread();
      await runtime.rejoin();
      const waiting = await runtime.outbox(1000);
      await runtime.acknowledge(waiting.map((entry) => entry.operationId));
      await runtime.renewCopy();
    });
    assert.equal(others, 0, "the client's own calls");
    assert.exists(
      (await store.citations(foreign(1).relationships![0].paper)).find(
        ({ work }) => work === foreignWork(1),
      ),
      "although they changed the store",
    );

    end();
    assert.equal(await of(() => runtime.write(monitor(own(2)))), 0, "ended");
  });

  // Faults: a signal that hangs on the reread, so that a change the store holds waits
  // 15 min; one that comes for a change the store does not hold.
  it("tells when the change is durable, whatever becomes of the reread", async function () {
    const runtime = await running(f);
    const summaries = store.summaries.bind(store);
    const reread = deferred();
    let told = 0;
    let settled = false;
    runtime.onLocalChange(() => told++);

    store.summaries = async () => {
      await reread.promise;
      throw new Error("The reread fails");
    };
    const write = runtime.write(monitor(own(1))).then(
      () => assert.fail("The write tells the failure of the reread"),
      () => (settled = true),
    );
    await until(() => told === 1, "the signal comes before the reread ends");
    assert.isFalse(settled);
    reread.resolve();
    await write;
    assert.equal(told, 1, "once");
    store.summaries = summaries;
    assert.exists(await store.paper(own(1)), "the store holds it");

    told = 0;
    f.files.onStep = async (step) => {
      if (step === "before-log") throw new Error("The disk is full");
    };
    await runtime.write(monitor(own(2))).then(
      () => assert.fail("A write that failed resolves"),
      () => {},
    );
    f.files.onStep = undefined;
    assert.equal(told, 0, "nothing was changed");
  });

  /** Counts what `synchronize` began and has not ended. */
  const synchronized = (stop: () => void = () => {}) => {
    const seen = {
      begun: [] as TrackerRuntime[],
      devices: [] as string[],
      ended: 0,
    };
    f.environment.synchronize = (runtime: TrackerRuntime, deviceId: string) => {
      assert.strictEqual(trackerRuntime(), runtime, "the active runtime");
      settledValue(runtime.projection.summaries());
      seen.begun.push(runtime);
      seen.devices.push(deviceId);
      return {
        stop: () => {
          seen.ended++;
          stop();
        },
      };
    };
    return seen;
  };

  // Faults: a synchronization on a runtime that is not ready, or without the ID of this
  // computer; one that is ended only when the store already refuses its last write, or
  // that is ended twice.
  it("begins the synchronization last and ends it before the store closes", async function () {
    let last: Promise<void> | undefined;
    const seen = synchronized(() => {
      last = trackerRuntime()!.write(monitor(own(1)));
      last.catch(() => {});
    });
    const runtime = await running(f);
    assert.deepEqual(seen.begun, [runtime]);
    assert.deepEqual(seen.devices, [await readDeviceId(f.files)]);
    await Promise.all([stopTrackerRuntime(), stopTrackerRuntime()]);
    assert.equal(seen.ended, 1);
    await last;
    await running(f);
    assert.exists(await store.paper(own(1)), "the last write is durable");
  });

  // Fault: a synchronization that cannot begin takes the user's lists with it.
  it("runs without a synchronization that fails to begin", async function () {
    const failure = new Error("No synchronization here");
    f.environment.synchronize = () => {
      throw failure;
    };
    const runtime = await running(f);
    assert.include(logged, failure);
    await runtime.write(monitor(own(1)));
    assert.exists(await store.paper(own(1)));
    await stopTrackerRuntime();
  });

  // Faults: a marker that cannot be read or made anew takes the user's lists with it;
  // a synchronization without the ID of this computer; a failure that nobody can find.
  it("runs without a synchronization when the ID of this computer cannot be read", async function () {
    const seen = synchronized();
    const file = PathUtils.join(f.files.root, "a-file");
    await IOUtils.writeUTF8(file, "not a folder");
    f.files.deviceMarker = PathUtils.join(file, "device-marker");
    const failure = await readDeviceId(f.files).then(
      () => assert.fail("The marker can be read"),
      (error: unknown) => error,
    );
    const runtime = await running(f);
    assert.isEmpty(seen.begun);
    assert.deepEqual(logged.map(String), [String(failure)]);
    await runtime.write(monitor(own(1)));
    assert.exists(await store.paper(own(1)));
    await stopTrackerRuntime();
  });

  // Fault: a plugin that is switched off while it starts leaves timers and a
  // connection behind.
  it("leaves no synchronization behind a start that ends early", async function () {
    const seen = synchronized();
    const { deviceMarker } = f.files;
    let stopping: Promise<void> | undefined;
    // From this object the start reads the marker for the synchronization alone; the
    // import has its own.
    f.environment.store = Object.create(f.files, {
      deviceMarker: {
        get: () => {
          stopping ??= stopTrackerRuntime();
          return deviceMarker;
        },
      },
    });
    await startTrackerRuntime(f.environment);
    assert.exists(stopping, "the start reads the ID");
    await stopping;
    assert.equal(seen.ended, seen.begun.length, "stopped during the start");

    f.environment.onStoreOpened = () => {
      throw new Error("The start fails");
    };
    assert.equal((await startTrackerRuntime(f.environment)).kind, "inert");
    assert.equal(seen.ended, seen.begun.length, "a start that fails");
  });
});

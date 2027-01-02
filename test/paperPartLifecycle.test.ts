import { assert } from "chai";
import { PAPER_FILES } from "../src/modules/paperData/contract";
import type {
  PaperPart,
  PaperPartParts,
  PaperPartState,
  CreatePaperPart,
  PaperService,
  StartPaperService,
} from "../src/modules/paperData/serviceContract";
import { PaperServiceStopped } from "../src/modules/paperData/serviceContract";
import { createPaperKeys } from "../src/modules/paperData/paperKeys";
import { createPaperPart } from "../src/modules/paperData/paperPart";
import {
  paperDesk,
  papers,
  quitting,
  startPapers,
  stopPapers,
  type QuitStep,
} from "../src/modules/paperData/paperPlugin";
import {
  A,
  close,
  copyDirectory,
  environment,
  file,
  open,
  prepared,
  rejection,
  savePoint,
  addressLook,
} from "./paperDataFixtures";
import {
  noPictures,
  cleanupService,
  fixturePlaces,
  gate,
  keyStorage,
  stopPaperOpening,
  rpc,
  serviceFixture,
  start,
  within,
  wire,
} from "./paperServiceFixtures";

const { AsyncShutdown } = ChromeUtils.importESModule(
  "resource://gre/modules/AsyncShutdown.sys.mjs",
) as unknown as {
  AsyncShutdown: {
    Barrier: new (name: string) => {
      client: QuitStep;
      wait(): Promise<void>;
    };
  };
};

const parts = new Set<PaperPart>();
const listeners = new Set<PaperService>();

async function partFixture(startService: StartPaperService = start) {
  const env = await environment();
  const settings = { enabled: false, service: false, port: 0 };
  const keys = createPaperKeys(keyStorage());
  const key = await keys.create("Fixture");
  const dependencies: PaperPartParts = {
    environment: env,
    keys,
    settings: {
      enabled: () => settings.enabled,
      service: () => settings.service,
      port: () => settings.port,
    },
    library: {
      paper: async () => null,
      still: () => false,
      look: (paths) => addressLook(fixturePlaces(paths, () => false)),
    },
    text: { md5: async () => null, read: async () => null },
    pictures: noPictures,
    startService,
  };
  const make: CreatePaperPart = createPaperPart;
  const part = make(dependencies);
  parts.add(part);
  return { env, settings, key, part };
}

function occupied() {
  const listener = Cc["@mozilla.org/network/server-socket;1"].createInstance(
    Ci.nsIServerSocket,
  );
  listener.init(-1, true, -1);
  return listener;
}

async function systemOutput(
  command: string,
  ...args: string[]
): Promise<string> {
  const { Subprocess } = ChromeUtils.importESModule(
    "resource://gre/modules/Subprocess.sys.mjs",
  ) as unknown as {
    Subprocess: {
      call(options: { command: string; arguments: string[] }): Promise<{
        stdout: { readString(): Promise<string> };
        wait(): Promise<{ exitCode: number }>;
      }>;
    };
  };
  const process = await Subprocess.call({ command, arguments: args });
  let table = "";
  for (
    let chunk = await process.stdout.readString();
    chunk;
    chunk = await process.stdout.readString()
  )
    table += chunk;
  assert.equal((await process.wait()).exitCode, 0);
  return table;
}

/** Read the OS listener table without sending to any address beyond 127.0.0.1. */
async function listeningAddresses(port: number): Promise<string[]> {
  const addresses: string[] = [];
  if (Zotero.isLinux) {
    for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
      if (file.endsWith("tcp6") && !(await IOUtils.exists(file))) continue;
      // Proc files report a size of zero. Read the stream through EOF.
      const table = await systemOutput("/bin/cat", file);
      for (const row of table.trim().split("\n").slice(1)) {
        const [, local, , state] = row.trim().split(/\s+/);
        const [address, number] = local.split(":");
        if (state === "0A" && parseInt(number, 16) === port)
          addresses.push(address === "0100007F" ? "127.0.0.1" : address);
      }
    }
    return addresses;
  }
  const table = Zotero.isWin
    ? await systemOutput(
        PathUtils.join(
          Services.env.get("SystemRoot"),
          "System32",
          "netstat.exe",
        ),
        "-an",
      )
    : await systemOutput("/usr/sbin/netstat", "-an", "-p", "tcp");
  for (const row of table.split("\n")) {
    const columns = row.trim().split(/\s+/);
    if (!/^tcp[46]?$/i.test(columns[0])) continue;
    const [local, remote, state] = Zotero.isWin
      ? columns.slice(1, 4)
      : columns.slice(3, 6);
    const listening = Zotero.isWin
      ? remote === "0.0.0.0:0" || remote === "[::]:0"
      : state === "LISTEN";
    const suffix = (Zotero.isWin ? ":" : ".") + port;
    if (listening && local.endsWith(suffix))
      addresses.push(local.slice(0, -suffix.length));
  }
  return addresses;
}

async function storeFree(env: Awaited<ReturnType<typeof environment>>) {
  await close(await open(env));
}

describe("Paper part: independent store and service lifetime", function () {
  this.timeout(90_000);

  afterEach(async function () {
    const errors: unknown[] = [];
    for (const part of parts) {
      try {
        assert.equal(await part.close(), "closed");
      } catch (error) {
        errors.push(error);
      }
    }
    for (const listener of listeners) {
      try {
        assert.equal(await listener.close(), "closed");
      } catch (error) {
        errors.push(error);
      }
    }
    parts.clear();
    listeners.clear();
    try {
      await cleanupService();
    } catch (error) {
      errors.push(error);
    }
    if (errors.length) throw new AggregateError(errors, "Paper part cleanup");
  });

  it("owns one desk across store openings and drops it when the part ends", async function () {
    const { part, settings } = await partFixture();
    try {
      startPapers(() => part);
      assert.strictEqual(papers(), part);
      assert.isNull(paperDesk());
      settings.enabled = true;
      await part.apply();
      const desk = paperDesk()!;
      desk.openCard({ paper: A, object: null });
      await desk.settled();
      desk.typeName(desk.shown().card!, "Draft point");
      desk.openCard(null);
      assert.strictEqual(paperDesk(), desk);
      assert.equal(paperDesk()?.shown().drafts[0]?.name, "Draft point");
      await part.reopen();
      await desk.settled();
      assert.strictEqual(paperDesk(), desk);
      assert.equal(desk.shown().drafts[0]?.name, "Draft point");
      settings.enabled = false;
      await part.apply();
      assert.isNull(paperDesk());
      settings.enabled = true;
      await part.apply();
      assert.isNotNull(paperDesk());
      assert.notStrictEqual(paperDesk(), desk);
      assert.isEmpty(paperDesk()!.shown().drafts);
      assert.deepEqual(desk.shown().part, { state: "off" });
    } finally {
      await stopPapers();
    }
    assert.isNull(paperDesk());
    assert.isNull(papers());
  });

  // A test cannot quit the Zotero in which it runs. It uses a barrier of Zotero's own module in
  // place of the step of the quit; that Zotero ends in time then was measured with real quits.
  describe("when Zotero quits", function () {
    const { step } = quitting;
    let barrier: InstanceType<typeof AsyncShutdown.Barrier>;

    beforeEach(function () {
      barrier = new AsyncShutdown.Barrier("Zotero Craft test: quit");
      quitting.step = barrier.client;
    });

    afterEach(async function () {
      await stopPapers();
      quitting.step = step;
    });

    it("gives back the store and the port", async function () {
      const { env, part, settings } = await partFixture();
      settings.enabled = settings.service = true;
      startPapers(() => part);
      await part.apply();
      const state = part.state();
      assert(state.state === "running" && state.service.state === "running");
      const { port } = state.service;
      assert.deepEqual(await listeningAddresses(port), ["127.0.0.1"]);
      await within(barrier.wait(), "quit", 5000);
      assert.isNull(papers());
      assert.deepEqual(part.state(), { state: "off" });
      assert.isEmpty(await listeningAddresses(port));
      await storeFree(env);
    });

    it("waits for a store that is being opened, also when an end under way has given up", async function () {
      const { env, part, settings } = await partFixture();
      const pause = gate();
      const seed = await environment();
      await close((await prepared(seed)).store);
      await copyDirectory(seed.directory, env.directory);
      await IOUtils.remove(file(env, "database"));
      env.onStep = async (at) => {
        if (at === "before-repair") await pause.hold();
      };
      settings.enabled = true;
      startPapers(() => part);
      await pause.entered();
      const disabled = stopPapers();
      let quit = false;
      const waiting = barrier.wait().then(() => {
        quit = true;
      });
      await disabled;
      assert.isFalse(quit, "the store is still being opened");
      pause.release();
      await within(waiting, "quit", 5000);
      await storeFree(env);
    });

    it("asks nothing any more of a part that has ended", async function () {
      const first = await partFixture();
      const second = await partFixture();
      second.settings.enabled = true;
      startPapers(() => first.part);
      const ended = stopPapers();
      startPapers(() => second.part);
      await ended;
      await second.part.apply();
      assert.equal(second.part.state().state, "running");
      await within(barrier.wait(), "quit", 5000);
      assert.deepEqual(second.part.state(), { state: "off" });
      await storeFree(second.env);
    });
  });

  it("reopens a stopped part and notifies watchers even when one throws", async function () {
    const f = await partFixture();
    const release = await stopPaperOpening(f.env, "locked");
    const states: string[] = [];
    const stopThrow = f.part.watch(() => {
      throw new Error("private path");
    });
    const stop = f.part.watch(() => states.push(f.part.state().state));
    try {
      f.settings.enabled = true;
      try {
        await f.part.apply();
        assert.deepEqual(f.part.state(), {
          state: "stopped",
          reason: "locked",
        });
      } finally {
        await release();
      }
      await f.part.reopen();
      const state = f.part.state();
      if (state.state !== "running")
        throw new Error("Expected recovered store");
      assert.lengthOf(await state.store.datasets(), 1);
      assert.includeOrderedMembers(states, [
        "starting",
        "stopped",
        "starting",
        "running",
      ]);
      stop();
      const count = states.length;
      f.settings.enabled = false;
      await f.part.reopen();
      assert.deepEqual(f.part.state(), { state: "off" });
      assert.lengthOf(states, count);
      await storeFree(f.env);
    } finally {
      stopThrow();
    }
  });

  it("shares one real opening across concurrent reopen calls", async function () {
    const f = await partFixture();
    f.settings.enabled = true;
    await f.part.apply();
    const before = f.part.state();
    if (before.state !== "running") throw new Error("Expected original store");
    const [row] = (await savePoint(before.store)).rows;
    f.env.onStep = async (step) => {
      if (step === "after-log")
        throw new DOMException("quota", "QuotaExceededError");
    };
    const view = await before.store.paper(A);
    await rejection(() =>
      before.store.saveResult({
        paper: A,
        state: view.state,
        object: row.object,
        snapshot: row.snapshot,
        point: "removed",
      }),
    );
    const pause = gate();
    const running: PaperPartState[] = [];
    const unsubscribe = f.part.watch(() => {
      const state = f.part.state();
      if (state.state === "running") running.push(state);
    });
    f.env.onStep = async (step) => {
      if (step === "before-repair") await pause.hold();
    };
    const first = f.part.reopen();
    let second: Promise<void> | undefined;
    try {
      await pause.entered();
      second = f.part.reopen();
    } finally {
      pause.release();
      await Promise.allSettled([first, second]);
      delete f.env.onStep;
      unsubscribe();
    }
    await first;
    await second;
    const after = f.part.state();
    if (after.state !== "running") throw new Error("Expected recovered store");
    assert.notStrictEqual(after.store, before.store);
    assert.lengthOf(running, 1);
    assert.isEmpty((await after.store.paper(A)).rows);
    assert.lengthOf(await after.store.history(row.object), 2);
  });

  it("opens no store or listener with the part off, and only the store with the service off", async function () {
    let starts = 0;
    const f = await partFixture((...args) => {
      starts++;
      return start(...args);
    });
    const probe = occupied();
    f.settings.port = probe.port;
    probe.close();
    f.settings.service = true;
    await f.part.apply();
    assert.deepEqual(f.part.state(), { state: "off" });
    assert.isEmpty(await IOUtils.getChildren(f.env.directory));
    assert.deepEqual(await listeningAddresses(f.settings.port), []);
    f.settings.enabled = true;
    f.settings.service = false;
    await f.part.apply();
    const state = f.part.state();
    assert.equal(state.state, "running");
    if (state.state !== "running") throw new Error("No paper store");
    assert.deepEqual(state.service, { state: "off" });
    assert.isNotEmpty(await state.store.fields());
    assert.equal(starts, 0);
    assert.deepEqual(await listeningAddresses(f.settings.port), []);
  });

  it("reports a busy port, never picks a substitute, and recovers when the setting changes", async function () {
    const otherServer = occupied();
    try {
      assert.deepEqual(await listeningAddresses(otherServer.port), [
        "127.0.0.1",
      ]);
      const f = await partFixture();
      Object.assign(f.settings, {
        enabled: true,
        service: true,
        port: otherServer.port,
      });
      await f.part.apply();
      const state = f.part.state();
      assert.equal(state.state, "running");
      if (state.state !== "running") throw new Error("No paper store");
      assert.deepEqual(state.service, {
        state: "stopped",
        reason: "port-in-use",
      });
      assert.isNotEmpty(await state.store.fields());
      f.settings.port = 0;
      await f.part.apply();
      const next = f.part.state();
      if (next.state !== "running" || next.service.state !== "running")
        throw new Error("Service did not recover");
      const port = next.service.port;
      assert.notEqual(port, otherServer.port);
      assert.equal((await wire(port, f.key, rpc("ping"))).status, 200);
      f.settings.service = false;
      await f.part.apply();
      assert.deepInclude(f.part.state(), {
        state: "running",
        service: { state: "off" },
      });
      assert.deepEqual(await listeningAddresses(port), []);
    } finally {
      otherServer.close();
    }
  });

  it("listens on IPv4 loopback alone", async function () {
    const f = await serviceFixture();
    assert.equal((await f.send(rpc("ping"))).status, 200);
    assert.deepEqual(await listeningAddresses(f.service.port), ["127.0.0.1"]);
  });

  it("never listens when start receives an aborted signal", async function () {
    const abort = new AbortController();
    const probe = occupied();
    const port = probe.port;
    probe.close();
    abort.abort();
    const error = await rejection(async () => {
      const listener = await start(
        {
          port,
          keys: createPaperKeys(keyStorage()),
          readings: () => {
            throw new Error("A pre-aborted service cannot dispatch");
          },
          library: {
            paper: async () => null,
            still: () => false,
            look: (paths) => addressLook(fixturePlaces(paths, () => false)),
          },
          text: { md5: async () => null, read: async () => null },
          pictures: noPictures,
          note() {},
        },
        abort.signal,
      );
      listeners.add(listener);
    });
    assert.instanceOf(error, PaperServiceStopped);
    assert.equal((error as PaperServiceStopped).reason, "failed");
    assert.deepEqual(await listeningAddresses(port), []);
  });

  for (const stop of [
    "locked",
    "damaged",
    "newer",
    "no-access",
    "disk-full",
  ] as const) {
    it(
      "keeps the service off when the real store stops for " + stop,
      async function () {
        let started = false;
        const f = await partFixture(async (...args) => {
          started = true;
          return start(...args);
        });
        Object.assign(f.settings, { enabled: true, service: true });
        const restore = await stopPaperOpening(f.env, stop);
        try {
          await f.part.apply();
          assert.deepEqual(f.part.state(), { state: "stopped", reason: stop });
          assert.isFalse(started);
        } finally {
          await restore();
        }
      },
    );
  }

  for (const ending of ["off", "close"] as const) {
    it(
      "abandons an opening blocked in real repair when asked to " + ending,
      async function () {
        const f = await partFixture();
        const seed = await environment();
        await close((await prepared(seed)).store);
        await copyDirectory(seed.directory, f.env.directory);
        await IOUtils.remove(file(f.env, "database"));
        const pause = gate();
        f.env.onStep = async (step) => {
          if (step === "before-repair") await pause.hold();
        };
        f.settings.enabled = true;
        const applying = f.part.apply();
        void applying.catch(() => {});
        let ended: Promise<unknown> | undefined;
        try {
          await pause.entered();
          assert.equal(f.part.state().state, "starting");
          f.settings.enabled = false;
          const endingNow = ending === "off" ? f.part.apply() : f.part.close();
          ended = endingNow;
          assert.deepEqual(f.part.state(), { state: "off" });
          if (ending === "off")
            await within<unknown>(
              endingNow,
              "off while store is opening",
              2000,
            );
          else
            assert.equal(
              await within<unknown>(endingNow, "bounded close", 7000),
              "given-up",
            );
        } finally {
          pause.release();
          await Promise.allSettled([applying, ended]);
          delete f.env.onStep;
        }
        assert.deepEqual(f.part.state(), { state: "off" });
        await storeFree(f.env);
        if (ending === "close") {
          Object.assign(f.settings, { enabled: true, service: true });
          await f.part.apply();
          assert.deepEqual(f.part.state(), { state: "off" });
        }
      },
    );
  }

  for (const change of [
    "switch only the service off",
    "change its port",
  ] as const) {
    it(
      "aborts a hanging listener start when settings " + change,
      async function () {
        const firstPort = occupied();
        const secondPort = occupied();
        const oldPort = firstPort.port;
        const newPort = secondPort.port;
        firstPort.close();
        secondPort.close();
        const pause = gate();
        let signal: AbortSignal | undefined;
        let atLateClose: PaperPartState | undefined;
        const f = await partFixture(async (supplied, abortSignal) => {
          if (supplied.port !== oldPort) return start(supplied, abortSignal);
          signal = abortSignal;
          await pause.hold();
          // Model a listener whose startup result arrives after cancellation.
          const late = await start(supplied);
          listeners.add(late);
          return {
            port: late.port,
            close(limit) {
              atLateClose = f.part.state();
              return late.close(limit);
            },
          };
        });
        f.settings.enabled = true;
        await f.part.apply();
        const before = f.part.state();
        if (before.state !== "running")
          throw new Error("The store has not opened");
        const store = before.store;
        Object.assign(f.settings, { service: true, port: oldPort });
        const opening = f.part.apply();
        void opening.catch(() => {});
        let next: Promise<void> | undefined;
        try {
          await pause.entered();
          if (change === "switch only the service off")
            f.settings.service = false;
          else f.settings.port = newPort;
          const applying = f.part.apply();
          next = applying;
          void applying.catch(() => {});
          assert.isTrue(
            signal?.aborted,
            "the settings call aborts the old start immediately",
          );
          const during = f.part.state();
          if (during.state === "running")
            assert.strictEqual(during.store, store);
          assert.isNotEmpty(await store.fields());
          if (change === "switch only the service off")
            await within(
              applying,
              "service switches off while its start is blocked",
              2000,
            );
        } finally {
          pause.release();
          await Promise.allSettled([opening, next]);
        }
        await opening;
        await next;
        const after = f.part.state();
        if (after.state !== "running") throw new Error("The store stopped");
        assert.strictEqual(after.store, store);
        assert.deepEqual(
          after.service,
          change === "switch only the service off"
            ? { state: "off" }
            : { state: "running", port: newPort },
        );
        assert.isDefined(atLateClose);
        if (
          atLateClose?.state === "running" &&
          atLateClose.service.state === "running"
        )
          assert.notEqual(atLateClose.service.port, oldPort);
        assert.deepEqual(await listeningAddresses(oldPort), []);
        if (change === "change its port")
          assert.equal((await wire(newPort, f.key, rpc("ping"))).status, 200);
      },
    );
  }

  for (const setting of ["enabled", "service", "port"] as const) {
    it(
      "keeps the running part and recovers when reading " + setting + " throws",
      async function () {
        const f = await partFixture();
        Object.assign(f.settings, { enabled: true, service: true });
        await f.part.apply();
        const before = f.part.state();
        if (before.state !== "running" || before.service.state !== "running")
          throw new Error("Expected a running service");
        const previousPort = before.service.port;
        const probe = occupied();
        const nextPort = probe.port;
        probe.close();
        f.settings.port = nextPort;
        const settingValue = Object.getOwnPropertyDescriptor(
          f.settings,
          setting,
        )!;
        Object.defineProperty(f.settings, setting, {
          configurable: true,
          get() {
            throw new Error("Unreadable setting");
          },
        });
        let outcome: unknown;
        try {
          outcome = await Promise.resolve()
            .then(() => f.part.apply())
            .then(
              () => "fulfilled",
              (error: unknown) => error,
            );
          const during = f.part.state();
          assert.equal(
            during.state === "running" && during.store,
            before.store,
          );
          assert.equal(
            (await wire(previousPort, f.key, rpc("ping"))).status,
            200,
          );
          assert.deepInclude(during, {
            service: { state: "running", port: previousPort },
          });
        } finally {
          Object.defineProperty(f.settings, setting, settingValue);
        }
        const recovery = await f.part.apply().then(
          () => "fulfilled",
          (error: unknown) => error,
        );
        assert.equal(outcome, "fulfilled");
        assert.equal(recovery, "fulfilled");
        const recovered = f.part.state();
        assert.equal(
          recovered.state === "running" && recovered.store,
          before.store,
        );
        assert.deepInclude(recovered, {
          service: { state: "running", port: nextPort },
        });
        assert.equal((await wire(nextPort, f.key, rpc("ping"))).status, 200);
      },
    );
  }

  for (const [desired, settingsStayReadable] of [
    ["off", true],
    ["third port", true],
    ["off", false],
    ["third port", false],
  ] as const) {
    it(
      "skips the superseded port when settings choose " +
        desired +
        " during listener close" +
        (settingsStayReadable ? "" : " and then become unreadable"),
      async function () {
        const first = occupied();
        const second = occupied();
        const third = occupied();
        const [portA, portB, portC] = [first.port, second.port, third.port];
        for (const reservation of [first, second, third]) reservation.close();
        const pause = gate();
        const requested: number[] = [];
        const f = await partFixture(async (supplied, signal) => {
          requested.push(supplied.port);
          const listener = await start(supplied, signal);
          listeners.add(listener);
          if (supplied.port !== portA) return listener;
          return {
            port: listener.port,
            async close(limit) {
              await pause.hold();
              return listener.close(limit);
            },
          };
        });
        Object.assign(f.settings, {
          enabled: true,
          service: true,
          port: portA,
        });
        await f.part.apply();
        const before = f.part.state();
        if (before.state !== "running")
          throw new Error("Expected an open paper store");
        assert.deepEqual(before.service, { state: "running", port: portA });
        assert.equal((await wire(portA, f.key, rpc("ping"))).status, 200);

        f.settings.port = portB;
        const changePort = f.part.apply();
        void changePort.catch(() => {});
        let latest: Promise<void> | undefined;
        try {
          await pause.entered();
          if (desired === "off") f.settings.service = false;
          else f.settings.port = portC;
          latest = f.part.apply();
          void latest.catch(() => {});
          if (!settingsStayReadable) {
            for (const setting of ["enabled", "service", "port"]) {
              Object.defineProperty(f.settings, setting, {
                get() {
                  throw new Error("Settings became unreadable");
                },
              });
            }
          }
          pause.release();
          await within(
            latest,
            "apply the latest setting after allowing the old listener to close",
          );
        } finally {
          pause.release();
          await Promise.allSettled([changePort, latest]);
        }
        await changePort;
        assert.deepEqual(
          requested,
          desired === "off" ? [portA] : [portA, portC],
        );
        const after = f.part.state();
        if (after.state !== "running")
          throw new Error("The paper store stopped");
        assert.strictEqual(after.store, before.store);
        assert.isNotEmpty(await after.store.fields());
        assert.deepEqual(
          after.service,
          desired === "off"
            ? { state: "off" }
            : { state: "running", port: portC },
        );
        assert.deepEqual(await listeningAddresses(portA), []);
        if (desired === "third port")
          assert.equal((await wire(portC, f.key, rpc("ping"))).status, 200);
      },
    );
  }

  it("invalidates a hanging service start and closes the late listener while applying newer settings", async function () {
    const pause = gate();
    let signal: AbortSignal | undefined;
    let latePort = 0;
    const f = await partFixture(async (supplied, abortSignal) => {
      signal = abortSignal;
      await pause.hold();
      // Model a late result that was already produced while cancellation was in flight.
      const listener = await start(supplied);
      latePort = listener.port;
      listeners.add(listener);
      return listener;
    });
    Object.assign(f.settings, { enabled: true, service: true });
    const applying = f.part.apply();
    void applying.catch(() => {});
    let off: Promise<void> | undefined;
    let on: Promise<void> | undefined;
    try {
      await pause.entered();
      f.settings.enabled = false;
      const switchingOff = f.part.apply();
      off = switchingOff;
      assert.isTrue(signal?.aborted);
      assert.deepEqual(f.part.state(), { state: "off" });
      await within(switchingOff, "off while service is starting", 2000);
      Object.assign(f.settings, { enabled: true, service: false });
      on = f.part.apply();
    } finally {
      pause.release();
      await Promise.allSettled([applying, off, on]);
    }
    await on;
    assert.deepInclude(f.part.state(), {
      state: "running",
      service: { state: "off" },
    });
    assert.isAbove(latePort, 0);
    assert.deepEqual(await listeningAddresses(latePort), []);
    assert.include(
      await IOUtils.getChildren(f.env.directory),
      PathUtils.join(f.env.directory, PAPER_FILES.database),
    );
  });
});

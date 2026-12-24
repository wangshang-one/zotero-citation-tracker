/**
 * The connection to Realtime that the notices and the present synchronization share,
 * through the real library. The other end is made up (realtimeServer.ts).
 */
import { assert } from "chai";
import {
  createRealtimeChannel,
  noticedRevision,
} from "../src/modules/realtimeChannel";
import { SupabaseSyncError } from "../src/modules/supabaseSyncTypes";
import type {
  RealtimeChannelHandle,
  RealtimeChannelOptions,
} from "../src/modules/trackerStore/scheduleContract";
import { RealtimeServer } from "./realtimeServer";
import { Clock } from "./testClock";

const SECOND = 1000;
const TABLE = "citation_tracker_sync_accounts";
const revision = (value: unknown) =>
  [{ revision: value }, { revision: "int8" }] as const;

describe("a table over Realtime", function () {
  let clock: Clock;
  let server: RealtimeServer;
  let channel: RealtimeChannelHandle;
  /** What the channel has called, in order. */
  let calls: unknown[];
  let origin: number;
  /** When it asked for the connection, in seconds, and whether with a new token. */
  let asked: [at: number, renew: boolean][];

  const create = (options: Partial<RealtimeChannelOptions> = {}) => {
    origin = clock.now();
    channel = createRealtimeChannel({
      table: TABLE,
      event: "UPDATE",
      name: () => "accounts",
      connection: async (renew = false) => {
        asked.push([(clock.now() - origin) / SECOND, renew]);
        return {
          projectUrl: "https://project.test",
          publishableKey: "sb_publishable_for_the_tests_only",
          accessToken: "the user's token",
        };
      },
      message: (payload: { new?: unknown }) =>
        calls.push(noticedRevision(payload)),
      connected: () => calls.push("connected"),
      wanted: () => true,
      ...options,
    });
  };

  beforeEach(function () {
    calls = [];
    asked = [];
    clock = new Clock();
    // Its waiting times, and those of the library.
    clock.install(100);
    server = new RealtimeServer(clock);
  });

  afterEach(async function () {
    channel?.stop();
    await clock.settle();
    clock.restore();
    server.remove();
  });

  // Faults: a subscription to other rows, or as nobody; a revision that stays text or
  // is rounded, so that the client takes a new one for the present one.
  it("joins for its table and gives the revision as a safe number", async function () {
    create();
    channel.start();
    await clock.settle();
    assert.deepEqual(server.last.joined, [
      {
        topic: "realtime:accounts",
        accessToken: "the user's token",
        changes: [{ event: "UPDATE", schema: "public", table: TABLE }],
      },
    ]);
    assert.deepEqual(calls, ["connected"]);

    calls = [];
    // PostgreSQL's `int8` as text and as a number of JSON.
    server.last.change(...revision("12"));
    server.last.change(...revision(13));
    server.last.change(...revision("9007199254740993"));
    server.last.change(...revision(0));
    server.last.change(...revision("-1"));
    server.last.change(...revision(null));
    server.last.change(...revision("soon"));
    server.last.change({ document_id: "x" }, { document_id: "uuid" });
    assert.deepEqual(calls, [12, 13, null, null, null, null, null, null]);
    for (const payload of [{}, { new: null }, { new: { revision: 1.5 } }])
      assert.isNull(noticedRevision(payload));
  });

  // Fault: a message, an answer or a timer of a connection that was given up starts a
  // cycle after the plugin has stopped, or for the user who has signed out.
  it("calls nothing any more once it is stopped", async function () {
    create();
    channel.start();
    await clock.settle();
    const [socket] = server.sockets;
    calls = [];
    channel.stop();
    socket.change(...revision("12"));
    await clock.settle();
    let tries = asked.length;
    socket.change(...revision("13"));
    socket.lose();
    await clock.pass(10 * 60 * SECOND);
    assert.deepEqual(calls, [], "connected before");
    assert.lengthOf(asked, tries, "it never connects again");

    server.holdJoins = true;
    channel.start();
    await clock.settle();
    channel.stop();
    tries = asked.length;
    server.last.answer();
    await clock.pass(10 * 60 * SECOND);
    assert.deepEqual(calls, [], "while it joined");
    assert.lengthOf(asked, tries, "it never connects again");
  });

  // Fault: a stop that comes before the token leaves a connection open for ever.
  it("opens nothing when it is stopped before it knows the user", async function () {
    let give!: () => void;
    const token = new Promise<void>((resolve) => (give = resolve));
    create({
      connection: async () => {
        await token;
        return {
          projectUrl: "https://project.test",
          publishableKey: "sb_publishable_for_the_tests_only",
          accessToken: "too late",
        };
      },
    });
    channel.start();
    channel.stop();
    give();
    await clock.pass(10 * 60 * SECOND);
    assert.isTrue(
      server.sockets.every(({ joined }) => !joined.length),
      "nobody joins",
    );
    assert.deepEqual(calls, []);
  });

  // Fault: the connection of before, which another one has replaced, still speaks.
  it("hears only the last connection", async function () {
    create();
    channel.start();
    await clock.settle();
    const [first] = server.sockets;
    channel.start();
    first.change(...revision("12"));
    await clock.settle();
    first.change(...revision("13"));
    assert.deepEqual(calls, ["connected", "connected"]);
    assert.notStrictEqual(server.last, first);
    server.last.change(...revision("14"));
    assert.deepEqual(calls, ["connected", "connected", 14]);
  });

  // Faults: a broken connection that is never made again, or whose return nobody is
  // told of, so that what came between waits for the regular cycle; one that is made
  // again without a pause.
  it("connects again after a break, in growing steps", async function () {
    let refuse = false;
    create();
    channel.start();
    await clock.settle();
    calls = [];
    server.last.lose();
    await clock.pass(20 * SECOND);
    assert.include(calls, "connected", "back");
    channel.stop();

    create({
      connection: async (renew = false) => {
        asked.push([(clock.now() - origin) / SECOND, renew]);
        if (refuse) throw new SupabaseSyncError("network", "No connection");
        return {
          projectUrl: "https://project.test",
          publishableKey: "sb_publishable_for_the_tests_only",
          accessToken: "the user's token",
        };
      },
    });
    asked = [];
    calls = [];
    refuse = true;
    channel.start();
    await clock.pass(400 * SECOND);
    assert.deepEqual(asked, [
      [0, false],
      [5, true],
      [20, true],
      [80, true],
      [380, true],
    ]);
    refuse = false;
    await clock.pass(300 * SECOND);
    assert.deepEqual(calls, ["connected"]);
  });

  // Fault: "connected" closes the gap before the subscription by a cycle, so when it
  // comes before the server listens to the table, a change in between waits for the
  // regular cycle.
  it("is connected only when the server listens to the table", async function () {
    server.slowSubscription = true;
    create();
    channel.start();
    await clock.pass(10 * SECOND);
    assert.lengthOf(server.last.joined, 1);
    assert.deepEqual(calls, []);
    server.last.answer();
    await clock.settle();
    assert.deepEqual(calls, ["connected"]);
  });

  // Fault: each return counts as a success and the library makes its own at once, so
  // that a connection which drops after every join asks for a cycle each second.
  for (const drops of ["connection", "channel"] as const)
    it(`takes growing steps when the ${drops} drops after every join`, async function () {
      // The library asks too, without a new token.
      const renewed = () =>
        asked.filter(([, renew]) => renew).map(([at]) => at);
      server.drops = drops;
      create();
      channel.start();
      await clock.pass(30 * SECOND);
      assert.lengthOf(calls, 3, "connections in half a minute");
      await clock.pass(570 * SECOND);
      assert.deepEqual(renewed(), [5, 20, 80, 380]);
      assert.deepEqual(calls, Array(5).fill("connected"));
      assert.lengthOf(server.sockets, 5, "none by the library itself");
      assert.lengthOf(
        server.sockets.flatMap(({ joined }) => joined),
        5,
      );

      // The step of 300 s that is under way, then a connection that lasts.
      server.drops = undefined;
      await clock.pass(200 * SECOND);
      assert.lengthOf(calls, 6);
      calls = [];
      asked = [];
      server.last.lose();
      await clock.pass(3 * SECOND);
      assert.deepEqual(calls, ["connected"], "back at once");
      assert.deepEqual(renewed(), [], "by the library itself");

      await clock.pass(100 * SECOND);
      server.drops = drops;
      server.last.lose();
      await clock.pass(20 * SECOND);
      assert.lengthOf(renewed(), 1, "the steps begin anew: 15 s, not 300");
    });

  // Fault: the library notices a silent network by its heartbeat and makes a connection
  // of its own after ours was given up. Nobody listens to it and no stop reaches it.
  it("leaves no connection behind when the network goes silent", async function () {
    create();
    channel.start();
    await clock.settle();
    server.silent = true;
    // It asks after 25 s and gives up after 25 more: before the minute.
    await clock.pass(52 * SECOND);
    server.silent = false;
    assert.lengthOf(server.sockets, 1);
    await clock.pass(10 * SECOND);
    assert.deepEqual(
      asked.filter(([, renew]) => renew).map(([at]) => Math.round(at)),
      [55],
    );
    assert.lengthOf(server.sockets, 2);
    assert.deepEqual(calls, ["connected", "connected"]);

    // The same when it is stopped while the library still says goodbye, at 105 s.
    server.silent = true;
    await clock.pass(43.3 * SECOND);
    channel.stop();
    server.silent = false;
    await clock.pass(600 * SECOND);
    assert.lengthOf(server.sockets, 2);
  });

  // Fault: a user who has to sign in again, or who has turned it off, is asked for ever.
  it("does not connect again when that cannot help or is not wanted", async function () {
    let wanted = true;
    let kind: "authentication" | "network" = "authentication";
    let tries = 0;
    create({
      wanted: () => wanted,
      connection: async () => {
        tries++;
        if (kind === "network") wanted = false;
        throw new SupabaseSyncError(kind, "No");
      },
    });
    channel.start();
    await clock.pass(10 * 60 * SECOND);
    assert.equal(tries, 1, "a session that no longer holds");
    kind = "network";
    channel.start();
    await clock.pass(10 * 60 * SECOND);
    assert.equal(tries, 2, "not wanted");
  });
});

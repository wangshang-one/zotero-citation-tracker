import { until } from "./trackerStore/fixtures";
import { anotherWindow } from "./libraryTabs";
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
const TABLE = "zotero_craft_sync_accounts";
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

  it("reconnects through the surviving main window when the lending window closes", async function () {
    this.timeout(30000);
    server.remove();
    clock.restore();
    const survivor = Zotero.getMainWindow();
    const owner = await anotherWindow();
    const endpoint = loopback();
    try {
      assert.strictEqual<unknown>(Zotero.getMainWindow(), owner);
      create({
        connection: async () => ({
          projectUrl: "http://127.0.0.1:" + endpoint.port,
          publishableKey: "sb_publishable_test",
          accessToken: "local-fixture",
        }),
      });
      channel.start();
      await until(() => calls.length === 1, "first native subscription");
      assert.equal(endpoint.joins.length, 1);
      assert.strictEqual<unknown>(Zotero.getMainWindow(), owner);
      owner.close();
      const deadline = Date.now() + 18000;
      while (calls.length < 2 && Date.now() < deadline)
        await Zotero.Promise.delay(35);
      assert.isTrue(owner.closed);
      assert.lengthOf(
        calls,
        2,
        "closing the lending window triggers a second subscription",
      );
      assert.strictEqual<unknown>(Zotero.getMainWindow(), survivor);
      assert.lengthOf(endpoint.joins, 2);
      assert.notStrictEqual(endpoint.joins[0], endpoint.joins[1]);
      endpoint.change();
      await until(
        () => calls.length === 3,
        "a change through the surviving window",
      );
      assert.deepEqual(calls, ["connected", "connected", 121]);
    } finally {
      channel.stop();
      endpoint.stop();
      if (!owner.closed) owner.close();
      clock.install(100);
    }
  });

  it("subscribes at the next start after the last lending window closed", async function () {
    const getWindow = Zotero.getMainWindow;
    const main = getWindow.call(Zotero);
    // Keep the test runner alive. Only the channel sees the last window unload.
    const owner = main.document.createDocumentFragment();
    const lending = {
      WebSocket: (main as unknown as { WebSocket: unknown }).WebSocket,
      addEventListener: owner.addEventListener.bind(owner),
      removeEventListener: owner.removeEventListener.bind(owner),
    };
    let unavailable = false;
    create({
      status: (_status, reason) => {
        if (reason === "transport-unavailable") unavailable = true;
      },
    });
    try {
      Zotero.getMainWindow = (() => lending) as unknown as typeof getWindow;
      channel.start();
      await clock.settle();
      assert.deepEqual(calls, ["connected"]);
      const first = server.last;
      Zotero.getMainWindow = (() => undefined) as unknown as typeof getWindow;
      owner.dispatchEvent(new main.Event("unload"));
      await clock.pass(20 * SECOND);
      assert.isTrue(unavailable, "the retry found no window");
      assert.lengthOf(server.sockets, 1);
      assert.deepEqual(calls, ["connected"]);
      Zotero.getMainWindow = getWindow;
      channel.start();
      await clock.settle();
      assert.notStrictEqual(server.last, first);
      first.change(...revision("120"));
      server.last.change(...revision("121"));
      assert.deepEqual(calls, ["connected", "connected", 121]);
    } finally {
      Zotero.getMainWindow = getWindow;
    }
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

// Only the offline service is synthetic. The browser owns the client, all
// frames, and the timing of the disconnect when its window is destroyed.
function loopback() {
  const server = Cc["@mozilla.org/network/server-socket;1"].createInstance(
    Ci.nsIServerSocket,
  );
  server.init(-1, true, 4);
  const sockets: nsISocketTransport[] = [];
  const joins: nsISocketTransport[] = [];
  let change: () => void = () => {
    throw new Error("no subscription");
  };
  server.asyncListen({
    onStopListening() {},
    onSocketAccepted(_, transport) {
      sockets.push(transport);
      const input = transport.openInputStream(0, 0, 0).QueryInterface!(
        Ci.nsIAsyncInputStream,
      );
      const output = transport.openOutputStream(0, 0, 0);
      const stream = Cc["@mozilla.org/scriptableinputstream;1"].createInstance(
        Ci.nsIScriptableInputStream,
      );
      stream.init(input);
      let data = "",
        handshake = false;
      const send = (text: string) => {
        const bytes =
          String.fromCharCode(
            129,
            ...(text.length < 126
              ? [text.length]
              : [126, text.length >> 8, text.length & 255]),
          ) + text;
        assert.equal(output.write(bytes, bytes.length), bytes.length);
      };
      const handle = (text: string) => {
        const [join, ref, topic, event, payload] = JSON.parse(text) as [
          string,
          string,
          string,
          string,
          { config: { postgres_changes: Record<string, string>[] } },
        ];
        const changes =
          event === "phx_join"
            ? payload.config.postgres_changes.map((row) => ({ ...row, id: 1 }))
            : [];
        if (event === "phx_join") {
          joins.push(transport);
          change = () => {
            send(
              JSON.stringify([
                null,
                null,
                topic,
                "postgres_changes",
                {
                  ids: [1],
                  data: {
                    schema: "public",
                    table: TABLE,
                    type: "UPDATE",
                    columns: [{ name: "revision", type: "int8" }],
                    record: { revision: 121 },
                    old_record: {},
                    errors: null,
                  },
                },
              ]),
            );
          };
        }
        send(
          JSON.stringify([
            join,
            ref,
            topic,
            "phx_reply",
            { status: "ok", response: { postgres_changes: changes } },
          ]),
        );
      };
      const read = () => {
        let available;
        try {
          available = input.available();
        } catch {
          return;
        }
        if (!available) return;
        data += stream.readBytes(available);
        if (!handshake && data.includes("\r\n\r\n")) {
          const key = /Sec-WebSocket-Key:\s*(\S+)/i.exec(data)![1];
          const hash = Cc["@mozilla.org/security/hash;1"].createInstance(
            Ci.nsICryptoHash,
          );
          hash.initWithString("sha1");
          const bytes = new TextEncoder().encode(
            key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
          );
          hash.update(bytes, bytes.length);
          const answer =
            "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
            hash.finish(true) +
            "\r\n\r\n";
          output.write(answer, answer.length);
          handshake = true;
          data = data.slice(data.indexOf("\r\n\r\n") + 4);
        }
        while (handshake && data.length >= 6) {
          const size = data.charCodeAt(1) & 127;
          const start = size === 126 ? 4 : 2;
          const length =
            start === 4 ? data.charCodeAt(2) * 256 + data.charCodeAt(3) : size;
          if (data.length < start + 4 + length) break;
          const opcode = data.charCodeAt(0) & 15;
          const text = Array.from(
            data.slice(start + 4, start + 4 + length),
            (ch, i) =>
              String.fromCharCode(
                ch.charCodeAt(0) ^ data.charCodeAt(start + (i % 4)),
              ),
          ).join("");
          data = data.slice(start + 4 + length);
          if (opcode === 1) handle(text);
        }
        input.asyncWait(
          { onInputStreamReady: read },
          0,
          0,
          Services.tm.mainThread,
        );
      };
      input.asyncWait(
        { onInputStreamReady: read },
        0,
        0,
        Services.tm.mainThread,
      );
    },
  });
  return {
    port: server.port,
    joins,
    change: () => change(),
    stop() {
      server.close();
      for (const socket of sockets) socket.close(Cr.NS_BINDING_ABORTED);
    },
  };
}

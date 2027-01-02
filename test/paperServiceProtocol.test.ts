import { assert } from "chai";
import {
  LABEL_LENGTH,
  PaperInputError,
} from "../src/modules/paperData/contract";
import {
  REQUEST_BYTES,
  MCP_VERSIONS,
  type GuideAnswer,
} from "../src/modules/paperData/serviceContract";
import { createPaperKeys } from "../src/modules/paperData/paperKeys";
import { hash, rejection } from "./paperDataFixtures";
import {
  call,
  cleanupService,
  gate,
  keyStorage,
  rpc,
  serviceFixture,
  tool,
} from "./paperServiceFixtures";

describe("Paper MCP: keys and wire protocol", function () {
  this.timeout(90_000);

  afterEach(cleanupService);

  it("names in the current guide what a reader sends and what comes back", async function () {
    const f = await serviceFixture();
    const { guide, version } = tool<GuideAnswer>(
      await f.send(call("get_guide")),
    );
    assert.equal(version, hash(guide).slice(0, 12));
    // Every word of the service that a reader has to send or to understand.
    for (const word of [
      ...[
        "get_guide",
        "list_papers",
        "read_paper",
        "submit_readings",
        "see_page",
      ],
      ...["count", "seen", "sources", "points", "additions", "noLaserResult"],
      ...["published", "accepted", "preprint", "supplement"],
      ...["highest-power", "shortest-pulse", "both", "other"],
      ...["text", "table", "caption", "figure", "not-reported", "sign", "to"],
      ...["taken", "waits", "other-pdfs", "read-again", "basis not stated"],
    ])
      assert.match(guide, new RegExp(`\\b${word}\\b`));
  });

  it("explains dataset-scoped calls, additions, to-complete and excluded papers in the guide", async function () {
    const f = await serviceFixture();
    const { guide } = tool<GuideAnswer>(
      await f.send(call("get_guide", { dataset: f.dataset })),
    );
    assert.match(
      guide,
      /\b(?:each|every|all)\b[^.!?\n]*\bdataset\b|\bdataset\b[^.!?\n]*\b(?:each|every|all)\b/i,
    );
    assert.match(guide, /\badditions\b/i);
    assert.include(guide, "to-complete");
    assert.include(guide, "list_papers");
    assert.match(
      guide,
      /\bleftOut\b|\bleft out\b|\b(?:omit|exclude|skip)\w*\b[^.!?\n]*\bpapers\b|\bpapers\b[^.!?\n]*\b(?:omitted|excluded|skipped)\b/i,
    );
  });

  it("stores digests, rejects damaged storage as a whole, and revokes loaded keys", async function () {
    const storage = keyStorage();
    const initial = createPaperKeys(storage);
    const key = await initial.create("Claude");
    const other = await initial.create("Codex");
    for (const value of [key, other]) {
      assert.match(value, /^[A-Za-z0-9_-]{43}$/);
      assert.notInclude(storage.read(), value);
      const digest = hash(value);
      const digest64 = btoa(
        String.fromCharCode(
          ...digest.match(/../g)!.map((byte) => parseInt(byte, 16)),
        ),
      );
      assert.isTrue(
        [
          digest,
          digest.toUpperCase(),
          digest64,
          digest64.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, ""),
        ].some((encoded) => storage.read().includes(encoded)),
        "storage includes a SHA-256 digest",
      );
    }
    assert.notEqual(key, other);
    const reopened = createPaperKeys(storage);
    assert.sameMembers(reopened.clients(), ["Claude", "Codex"]);
    assert.equal(reopened.clientOf(key), "Claude");
    assert.equal(reopened.clientOf(other), "Codex");
    for (const bad of ["Claude", "", "x".repeat(LABEL_LENGTH + 1)])
      assert.instanceOf(
        await rejection(() => reopened.create(bad)),
        PaperInputError,
      );
    reopened.revoke("Claude");
    assert.isNull(reopened.clientOf(key));
    assert.isNull(createPaperKeys(storage).clientOf(key));
    assert.equal(reopened.clientOf(other), "Codex");
    const replacement = await reopened.create("Claude");
    assert.notEqual(replacement, key);
    assert.equal(reopened.clientOf(replacement), "Claude");
    assert.isNull(reopened.clientOf(key));
    // A torn write includes a valid client's real digest. It cannot recover access.
    storage.write(storage.read().slice(0, -1) + "{");
    assert.notInclude(storage.read(), other);
    const damaged = createPaperKeys(storage);
    assert.deepEqual(damaged.clients(), []);
    assert.isNull(damaged.clientOf(other));
    const recovered = await damaged.create("New client");
    assert.sameMembers(createPaperKeys(storage).clients(), ["New client"]);
    assert.equal(createPaperKeys(storage).clientOf(recovered), "New client");
    assert.isNull(createPaperKeys(storage).clientOf(other));
  });

  it("enforces the order of the wire gates and never dispatches failures", async function () {
    const f = await serviceFixture(({ parts }) => {
      parts.readings = () => {
        throw new Error("must not dispatch");
      };
    });
    const { send, key, keys, notes } = f;
    const incompatible = {
      "MCP-Protocol-Version": "2026-07-28",
      "Content-Type": "text/plain",
    };
    const cases = [
      {
        status: [404],
        token: null,
        path: "/other",
        verb: "GET",
        headers: { ...incompatible, Origin: "http://127.0.0.1" },
      },
      {
        status: [400, 403],
        token: null,
        headers: { Host: "localhost:" + f.service.port },
      },
      {
        status: [400, 403],
        token: key,
        headers: { Host: "foreign.invalid:" + f.service.port },
      },
      {
        status: [400, 403],
        token: key,
        headers: {
          Host:
            "127.0.0.1:" +
            (f.service.port === 65535 ? 65534 : f.service.port + 1),
        },
      },
      {
        status: [403],
        token: null,
        headers: { Origin: "http://127.0.0.1:" + f.service.port },
      },
      { status: [403], token: key, headers: { Origin: "null" } },
      { status: [401], token: null, verb: "GET", headers: incompatible },
      { status: [401], token: "wrong", headers: incompatible },
      { status: [405], token: key, verb: "GET", headers: incompatible },
      { status: [415], token: key, headers: incompatible },
      {
        status: [401],
        token: null,
        rawBody: "é".repeat(REQUEST_BYTES / 2 + 1),
      },
      {
        status: [413],
        token: key,
        headers: { "MCP-Protocol-Version": "2026-07-28" },
        rawBody: "é".repeat(REQUEST_BYTES / 2 + 1),
      },
      {
        status: [400],
        token: key,
        headers: { "MCP-Protocol-Version": "2026-07-28" },
      },
    ];
    for (const { status, token, ...options } of cases) {
      const response = await send(
        call("list_papers"),
        token,
        options as Parameters<typeof send>[2],
      );
      assert.include(status, response.status);
      // Gecko may itself return its own generic HTML for a rejected Host.
      if (response.status !== 400 || status.length === 1)
        assert.equal(response.body, "");
      assert.notInclude(response.raw, key);
    }
    keys.revoke("Claude");
    const revoked = await send(rpc("ping"));
    assert.equal(revoked.status, 401);
    assert.equal(revoked.body, "");
    assert.isFalse(
      notes.some(
        ({ outcome }) => outcome === "failed" || outcome === "answered",
      ),
    );
    assert.notInclude(JSON.stringify(notes), key);
  });

  it("notes authorized requests refused at the path, host and origin gates without naming the request", async function () {
    const f = await serviceFixture();
    const cases = [
      { status: 404, options: { path: "/other" } },
      {
        status: 403,
        options: { headers: { Host: "localhost:" + f.service.port } },
      },
      { status: 403, options: { headers: { Origin: "null" } } },
    ];
    for (const { status, options } of cases) {
      const before = f.notes.length;
      const answer = await f.send(
        call("list_papers"),
        f.key,
        options as Parameters<typeof f.send>[2],
      );
      assert.equal(answer.status, status);
      const notes = f.notes.slice(before);
      assert.lengthOf(notes, 1);
      assert.deepInclude(notes[0], {
        client: "Claude",
        what: "unknown",
        outcome: "refused",
      });
      assert.hasAllKeys(notes[0], ["at", "client", "what", "outcome"]);
    }
    const before = f.notes.length;
    assert.equal((await f.send(call("list_papers"), "wrong-key")).status, 401);
    assert.lengthOf(f.notes, before);
  });

  it("logs a valid key on a late request while the listener is shutting down", async function () {
    const f = await serviceFixture();
    type Server = { identity: { primaryPort: number }; stop(): Promise<void> };
    const { HttpServer } = ChromeUtils.importESModule(
      "chrome://remote/content/server/httpd.sys.mjs",
    ) as unknown as { HttpServer: { prototype: Server } };
    const prototype = HttpServer.prototype;
    const stop = prototype.stop;
    const pause = gate();
    // Hold only this server's native stop. New requests still go through the
    // real socket and HTTP handler after PaperService.close marks it closed.
    prototype.stop = async function (this: Server) {
      if (this.identity.primaryPort === f.service.port) await pause.hold();
      return stop.call(this);
    };
    let closing: ReturnType<typeof f.service.close> | undefined;
    try {
      closing = f.service.close(30_000);
      await pause.entered();
      const before = f.notes.length;
      for (const key of [null, "wrong-key"]) {
        const reply = await f.send(rpc("ping"), key);
        assert.equal(reply.status, 503);
        assert.equal(reply.body, "");
        assert.lengthOf(f.notes, before);
      }
      const authorized = await f.send(rpc("ping"), f.otherKey);
      assert.equal(authorized.status, 503);
      assert.equal(authorized.body, "");
      const notes = f.notes.slice(before);
      assert.lengthOf(notes, 1);
      assert.deepInclude(notes[0], { client: "Codex", outcome: "taken-back" });
    } finally {
      prototype.stop = stop;
      pause.release();
      if (closing) assert.equal(await closing, "closed");
    }
  });

  // initialize requests recorded by mcp-trial/clients/requests.jsonl, 2026-12-30.
  // Authorization uses the disposable fixture key. The trial logged no secret.
  for (const client of [
    {
      label: "Claude Code",
      agent: "claude-code/2.1.358 (claude-vscode, agent-sdk/0.3.358)",
      accept: "application/json, text/event-stream",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {
          roots: { listChanged: true },
          elicitation: { form: {}, url: {} },
        },
        clientInfo: {
          name: "claude-code",
          title: "Claude Code",
          version: "2.1.358",
          description: "Anthropic's agentic coding tool",
          websiteUrl: "https://claude.com/claude-code",
        },
      },
      list: { _meta: { "com.anthropic/tool-search": {} } },
    },
    {
      label: "Codex",
      agent: "codex-mcp-client/0.180.0-alpha.5.1",
      accept: "text/event-stream, application/json",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: { elicitation: { form: {}, url: {} } },
        clientInfo: {
          name: "codex-mcp-client",
          title: "Codex",
          version: "0.180.0-alpha.5.1",
        },
      },
      list: { _meta: { progressToken: 0 } },
    },
  ]) {
    const { label } = client;
    it("answers the recorded handshake for " + label, async function () {
      const f = await serviceFixture();
      const headers: Record<string, string> = {
        "User-Agent": client.agent,
        Accept: client.accept,
      };
      if (client.params.clientInfo.name === "claude-code") {
        const discovery = await f.send(rpc("server/discover"), f.key, {
          headers: {
            ...headers,
            "MCP-Protocol-Version": "2026-07-28",
            "Mcp-Method": "server/discover",
          },
        });
        assert.equal(discovery.status, 400);
        assert.equal(discovery.body, "");
      }
      const init = await f.send(rpc("initialize", client.params), f.key, {
        headers,
      });
      assert.equal(init.status, 200);
      assert.deepInclude(JSON.parse(init.body), { jsonrpc: "2.0", id: 0 });
      assert.equal(
        JSON.parse(init.body).result.protocolVersion,
        client.params.protocolVersion,
      );
      assert.property(JSON.parse(init.body).result.capabilities, "tools");
      assert.notMatch(init.raw, /\r\nmcp-session-id:/i);
      headers["MCP-Protocol-Version"] = client.params.protocolVersion;
      const ready = await f.send(
        { jsonrpc: "2.0", method: "notifications/initialized" },
        f.key,
        { headers },
      );
      assert.equal(ready.status, 202);
      assert.equal(ready.body, "");
      if (client.params.clientInfo.name === "claude-code") {
        const stream = await f.send(rpc("ping"), f.key, {
          verb: "GET",
          headers: { ...headers, Accept: "text/event-stream" },
        });
        assert.equal(stream.status, 405);
        assert.equal(stream.body, "");
      }
      const list = await f.send(rpc("tools/list", client.list, 1), f.key, {
        headers,
      });
      assert.equal(list.status, 200);
      const reply = JSON.parse(list.body);
      assert.equal(reply.id, 1);
      assert.sameMembers(
        reply.result.tools.map(({ name }: { name: string }) => name),
        [
          "get_guide",
          "list_papers",
          "read_paper",
          "submit_readings",
          "see_page",
        ],
      );
      assert.sameMembers(
        reply.result.tools
          .filter(
            (entry: { annotations?: { readOnlyHint?: boolean } }) =>
              entry.annotations?.readOnlyHint,
          )
          .map(({ name }: { name: string }) => name),
        ["get_guide", "list_papers", "read_paper", "see_page"],
      );
    });
  }

  it("distinguishes invalid HTTP protocol, invalid JSON and invalid RPC calls", async function () {
    const { send, key } = await serviceFixture();
    for (const version of [...MCP_VERSIONS, "2099-01-01"]) {
      const result = await send(
        rpc("initialize", {
          protocolVersion: version,
          capabilities: {},
          clientInfo: { name: "fixture", version: "1" },
        }),
      );
      assert.equal(result.status, 200);
      assert.equal(
        JSON.parse(result.body).result.protocolVersion,
        version === "2099-01-01" ? MCP_VERSIONS[0] : version,
      );
    }
    const ping = await send(rpc("ping", {}, 9));
    assert.equal(ping.status, 200);
    assert.deepEqual(JSON.parse(ping.body), {
      jsonrpc: "2.0",
      id: 9,
      result: {},
    });
    assert.equal((await send([rpc("ping")])).status, 400);
    const parse = await send(null, key, { rawBody: "{" });
    assert.equal(parse.status, 400);
    assert.equal(JSON.parse(parse.body).error.code, -32700);
    for (const [request, code] of [
      [rpc("unknown"), -32601],
      [call("unknown"), -32602],
      [call("read_paper", { pages: "one" }), -32602],
    ] as const) {
      const bad = await send(request);
      assert.equal(JSON.parse(bad.body).error.code, code);
    }
  });

  it("bounds UTF-8 request bytes and does not treat bytes beyond HTTP framing as a request", async function () {
    const { send, key } = await serviceFixture();
    const ping = JSON.stringify(rpc("ping"));
    const atLimit = ping.padEnd(REQUEST_BYTES, " ");
    const accepted = await send(null, key, { rawBody: atLimit });
    assert.equal(accepted.status, 200);
    assert.deepEqual(JSON.parse(accepted.body).result, {});
    const mismatched = await send(null, key, {
      rawBody: ping,
      headers: { "Content-Length": "0" },
    });
    assert.equal(mismatched.status, 400);
  });
});

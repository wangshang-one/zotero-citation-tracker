import { assert } from "chai";
import {
  appendOpenAlexCursor,
  batchOpenAlexWorkIds,
  checkOpenAlexConnection,
  classifyOpenAlexError,
  getCitingWorks,
  getOpenAlexWorksByIds,
  isOpenAlexRequestCancelled,
  normalizeOpenAlexWorkIds,
  openAlexConnectionStatusFromResponse,
  openAlexErrorMessage,
  openAlexRetryDelay,
  parseOpenAlexRetryAfter,
  shouldRetryOpenAlexError,
  setOpenAlexRequestObserver,
  requestOpenAlexRelationshipData,
  clearOpenAlexRequestAdmission,
} from "../src/modules/openalex";
import {
  clearOpenAlexCredentialCache,
  initializeOpenAlexCredential,
  type OpenAlexCredentialStore,
} from "../src/modules/openAlexCredentialStore";
import { createZoteroAbortController } from "../src/modules/zoteroRuntime";

describe("OpenAlex", function () {
  const formatErrorMessage = (id: string, args: Record<string, unknown> = {}) =>
    `${id} ${JSON.stringify(args)}`;
  let originalRequest: typeof Zotero.HTTP.request;
  const credentialStore: OpenAlexCredentialStore = {
    load: async () => "test-api-key",
    save: async () => undefined,
    remove: async () => undefined,
  };

  beforeEach(async function () {
    clearOpenAlexRequestAdmission();
    originalRequest = Zotero.HTTP.request;
    await initializeOpenAlexCredential(credentialStore, "");
  });

  afterEach(function () {
    clearOpenAlexRequestAdmission();
    Zotero.HTTP.request = originalRequest;
    setOpenAlexRequestObserver(undefined);
    clearOpenAlexCredentialCache();
  });

  it("shares rate-limit admission between browsing and monitoring while allowing a health recheck", async function () {
    let calls = 0;
    Zotero.HTTP.request = (async (_method, url) => {
      calls++;
      if (calls === 1)
        throw { status: 429, xmlhttp: { getResponseHeader: () => "60" } };
      if (url.endsWith("rate-limit"))
        return {
          response: { rate_limit: { credits_remaining: 10 } },
        } as XMLHttpRequest;
      return {
        response: { meta: { count: 0, next_cursor: null }, results: [] },
      } as XMLHttpRequest;
    }) as typeof Zotero.HTTP.request;
    const first = await Promise.allSettled([
      requestOpenAlexRelationshipData({
        kind: "batch",
        ids: ["W1"],
        profile: "metadata",
      }),
    ]);
    assert.equal(first[0].status, "rejected");
    const monitoring = await Promise.allSettled([getCitingWorks("W1")]);
    assert.equal(monitoring[0].status, "rejected");
    assert.equal(calls, 1);
    await checkOpenAlexConnection("test-api-key");
    await getCitingWorks("W1");
    assert.equal(calls, 3);
  });

  it("routes relationship reads through authenticated cancellable transport without enlarging monitoring fields", async function () {
    const urls: string[] = [];
    const controller = new AbortController();
    Zotero.HTTP.request = (async (_method, url, options) => {
      urls.push(url);
      assert.equal(options?.headers?.Authorization, "Bearer test-api-key");
      assert.notInclude(url, "test-api-key");
      return {
        response: { meta: { count: 0 }, results: [] },
      } as XMLHttpRequest;
    }) as typeof Zotero.HTTP.request;
    await requestOpenAlexRelationshipData(
      {
        kind: "work",
        target: { kind: "id", value: "W1" },
        profile: "references",
      },
      controller.signal,
    );
    await getOpenAlexWorksByIds(["W1"]);
    assert.include(urls[0], "referenced_works");
    assert.notInclude(urls[1], "referenced_works");
  });

  it("normalizes URLs and removes duplicate IDs", function () {
    assert.deepEqual(
      normalizeOpenAlexWorkIds(["W100", "https://openalex.org/W101", " w100 "]),
      ["W100", "W101"],
    );
  });

  it("returns an empty list for an empty input", function () {
    assert.deepEqual(normalizeOpenAlexWorkIds([]), []);
  });

  it("rejects invalid work IDs", function () {
    assert.throws(
      () => normalizeOpenAlexWorkIds(["not-a-work-id"]),
      "Invalid OpenAlex work ID",
    );
  });

  it("batches at most 100 unique IDs per request", function () {
    const workIds = Array.from({ length: 101 }, (_, index) => `W${index + 1}`);
    workIds.push("W1");

    const batches = batchOpenAlexWorkIds(workIds);

    assert.lengthOf(batches, 2);
    assert.lengthOf(batches[0], 100);
    assert.deepEqual(batches[1], ["W101"]);
  });

  it("does not create a batch for an empty input", function () {
    assert.deepEqual(batchOpenAlexWorkIds([]), []);
  });

  it("reports cumulative progress while restoring work metadata in batches", async function () {
    const progress: Array<{ page: number; loaded: number; total: number }> = [];
    let requests = 0;
    Zotero.HTTP.request = (async () => {
      requests += 1;
      return {
        response: { meta: { count: 0 }, results: [] },
      } as XMLHttpRequest;
    }) as typeof Zotero.HTTP.request;
    const workIds = Array.from({ length: 101 }, (_, index) => `W${index + 1}`);

    await getOpenAlexWorksByIds(workIds, (value) => progress.push(value));

    assert.equal(requests, 2);
    assert.deepEqual(progress, [
      { page: 1, loaded: 100, total: 101 },
      { page: 2, loaded: 101, total: 101 },
    ]);
  });

  it("cancels metadata restoration before starting another batch", async function () {
    const controller = new AbortController();
    let requests = 0;
    Zotero.HTTP.request = (async () => {
      requests += 1;
      return {
        response: { meta: { count: 0 }, results: [] },
      } as XMLHttpRequest;
    }) as typeof Zotero.HTTP.request;
    const workIds = Array.from({ length: 101 }, (_, index) => `W${index + 1}`);

    try {
      await getOpenAlexWorksByIds(
        workIds,
        () => controller.abort(),
        controller.signal,
      );
      assert.fail("Expected metadata restoration to be cancelled.");
    } catch (error) {
      assert.isTrue(isOpenAlexRequestCancelled(error));
    }
    assert.equal(requests, 1);
  });

  it("shares identical signal-less requests only while they are in flight", async function () {
    let requests = 0;
    let resolveRequest!: (response: XMLHttpRequest) => void;
    Zotero.HTTP.request = (() => {
      requests += 1;
      return new Promise<XMLHttpRequest>((resolve) => {
        resolveRequest = resolve;
      });
    }) as typeof Zotero.HTTP.request;

    const first = getOpenAlexWorksByIds(["W100"]);
    const second = getOpenAlexWorksByIds(["W100"]);
    await Promise.resolve();
    assert.equal(requests, 1);
    resolveRequest({
      response: {
        meta: { count: 1 },
        results: [
          {
            id: "https://openalex.org/W100",
            title: "Shared response",
            publication_date: "2026-08-31",
            doi: "https://doi.org/10.1000/shared",
            primary_location: null,
            best_oa_location: null,
          },
        ],
      },
    } as XMLHttpRequest);

    const [firstWorks, secondWorks] = await Promise.all([first, second]);
    assert.equal(firstWorks[0].id, "https://openalex.org/W100");
    assert.deepEqual(secondWorks, firstWorks);

    Zotero.HTTP.request = (async () => {
      requests += 1;
      return {
        response: { meta: { count: 0 }, results: [] },
      } as XMLHttpRequest;
    }) as typeof Zotero.HTTP.request;
    await getOpenAlexWorksByIds(["W100"]);
    assert.equal(requests, 2);
  });

  it("appends an encoded paging cursor to OpenAlex URLs", function () {
    assert.equal(
      appendOpenAlexCursor(
        "https://api.openalex.org/works?per_page=100",
        "next+page=2",
      ),
      "https://api.openalex.org/works?per_page=100&cursor=next%2Bpage%3D2",
    );
  });

  it("checks the configured key and returns OpenAlex quota headers", async function () {
    let requestedUrl = "";
    let authorization = "";
    Zotero.HTTP.request = (async (_method, url, options) => {
      requestedUrl = url;
      authorization = String(options?.headers?.Authorization || "");
      return {
        getResponseHeader(name: string) {
          if (name === "X-RateLimit-Limit") return "10000";
          if (name === "X-RateLimit-Remaining") return "8766";
          if (name === "X-RateLimit-Reset") return "43200";
          return null;
        },
      } as XMLHttpRequest;
    }) as typeof Zotero.HTTP.request;

    const status = await checkOpenAlexConnection(" key+value ");

    assert.equal(requestedUrl, "https://api.openalex.org/rate-limit");
    assert.equal(authorization, "Bearer key+value");
    assert.deepEqual(status, {
      limit: 10000,
      remaining: 8766,
      resetAfterSeconds: 43200,
    });
  });

  it("reads quota details from the rate-limit response body", async function () {
    Zotero.HTTP.request = (async () => {
      return {
        response: {
          rate_limit: {
            credits_limit: 100000,
            credits_remaining: 98766,
            resets_in_seconds: 43200,
          },
        },
        getResponseHeader: () => null,
      } as unknown as XMLHttpRequest;
    }) as typeof Zotero.HTTP.request;

    assert.deepEqual(await checkOpenAlexConnection("key"), {
      limit: 100000,
      remaining: 98766,
      resetAfterSeconds: 43200,
    });
  });

  it("uses the rate-limit response body before fallback headers", function () {
    const response = {
      response: {
        rate_limit: {
          credits_limit: 100000,
          credits_remaining: 98766,
          resets_in_seconds: 43200,
        },
      },
      getResponseHeader: () => "1",
    } as unknown as XMLHttpRequest;

    assert.deepEqual(openAlexConnectionStatusFromResponse(response), {
      limit: 100000,
      remaining: 98766,
      resetAfterSeconds: 43200,
    });
  });

  it("distinguishes missing quota headers from a real zero balance", async function () {
    Zotero.HTTP.request = (async () => {
      return {
        getResponseHeader(name: string) {
          return name === "X-RateLimit-Remaining" ? "0" : null;
        },
      } as XMLHttpRequest;
    }) as typeof Zotero.HTTP.request;

    const status = await checkOpenAlexConnection("key");

    assert.isUndefined(status.limit);
    assert.equal(status.remaining, 0);
    assert.isUndefined(status.resetAfterSeconds);
  });

  it("rejects an empty key before checking OpenAlex", async function () {
    let requested = false;
    Zotero.HTTP.request = (async () => {
      requested = true;
      return {} as XMLHttpRequest;
    }) as typeof Zotero.HTTP.request;

    try {
      await checkOpenAlexConnection("  ");
      assert.fail("Expected the empty API key to be rejected.");
    } catch (error) {
      assert.equal(classifyOpenAlexError(error).kind, "authentication");
    }
    assert.isFalse(requested);
  });

  it("reports real request health without letting observers break requests", async function () {
    let observed = false;
    Zotero.HTTP.request = (async () => {
      return {
        response: { meta: { count: 0 }, results: [] },
      } as XMLHttpRequest;
    }) as typeof Zotero.HTTP.request;
    setOpenAlexRequestObserver((observation) => {
      observed = Boolean(observation.response);
      throw new Error("Auxiliary observer failure");
    });

    assert.deepEqual(await getOpenAlexWorksByIds(["W100"]), []);
    assert.isTrue(observed);
  });

  it("reports classified transport failures to the health observer", async function () {
    let observedKind = "";
    Zotero.HTTP.request = (async () => {
      throw { status: 401 };
    }) as typeof Zotero.HTTP.request;
    setOpenAlexRequestObserver((observation) => {
      observedKind = observation.error?.kind || "";
    });

    try {
      await getOpenAlexWorksByIds(["W100"]);
      assert.fail("Expected authentication failure.");
    } catch (error) {
      assert.equal(classifyOpenAlexError(error).kind, "authentication");
    }
    assert.equal(observedKind, "authentication");
  });

  it("loads every cursor page and reports cumulative progress", async function () {
    const urls: string[] = [];
    const authorizations: string[] = [];
    const progress: Array<{ page: number; loaded: number; total: number }> = [];
    const pages = [
      {
        meta: { count: 2, next_cursor: "next-page" },
        results: [
          {
            id: "https://openalex.org/W1",
            title: "First",
            publication_date: "2026-08-22",
            doi: "https://doi.org/10.1000/first",
            primary_location: null,
            best_oa_location: null,
          },
        ],
      },
      {
        meta: { count: 2, next_cursor: null },
        results: [
          {
            id: "https://openalex.org/W2",
            title: "Second",
            publication_date: "2026-08-23",
            doi: "https://doi.org/10.1000/second",
            primary_location: null,
            best_oa_location: null,
          },
        ],
      },
    ];
    Zotero.HTTP.request = (async (_method, url, options) => {
      urls.push(url);
      authorizations.push(String(options?.headers?.Authorization || ""));
      return { response: pages[urls.length - 1] } as XMLHttpRequest;
    }) as typeof Zotero.HTTP.request;

    const response = await getCitingWorks("https://openalex.org/W100", (page) =>
      progress.push(page),
    );

    assert.deepEqual(
      response.results.map((work) => work.id),
      ["https://openalex.org/W1", "https://openalex.org/W2"],
    );
    assert.deepEqual(progress, [
      { page: 1, loaded: 1, total: 2 },
      { page: 2, loaded: 2, total: 2 },
    ]);
    assert.include(urls[0], "cursor=*");
    assert.include(urls[1], "cursor=next-page");
    assert.notInclude(urls[0], "api_key=");
    assert.deepEqual(authorizations, [
      "Bearer test-api-key",
      "Bearer test-api-key",
    ]);
    assert.include(urls[0], "best_oa_location");
  });

  it("stops an in-flight request when the caller cancels", async function () {
    const controller = new AbortController();
    let requestCancelled = false;
    Zotero.HTTP.request = ((_method, _url, options) =>
      new Promise<XMLHttpRequest>((_resolve, reject) => {
        options?.cancellerReceiver?.(() => {
          requestCancelled = true;
          reject(new Error("request cancelled"));
        });
        controller.abort();
      })) as typeof Zotero.HTTP.request;

    try {
      await getCitingWorks("W100", undefined, controller.signal);
      assert.fail("Expected the OpenAlex request to be cancelled.");
    } catch (error) {
      assert.isTrue(isOpenAlexRequestCancelled(error));
      assert.isTrue(requestCancelled);
    }
  });

  it("rejects repeated pagination cursors", async function () {
    Zotero.HTTP.request = (async () =>
      ({
        response: {
          meta: { count: 1, next_cursor: "*" },
          results: [],
        },
      }) as XMLHttpRequest) as typeof Zotero.HTTP.request;

    try {
      await getCitingWorks("W100");
      assert.fail("Expected a repeated cursor error.");
    } catch (error) {
      assert.match((error as Error).message, /repeated cursor/i);
    }
  });

  describe("errors", function () {
    it("recognizes authentication errors from nested HTTP status fields", function () {
      const error = classifyOpenAlexError({ xmlhttp: { status: 401 } });

      assert.equal(error.kind, "authentication");
      assert.equal(error.status, 401);
      assert.include(
        openAlexErrorMessage(error, formatErrorMessage),
        "openalex-error-authentication",
      );
    });

    it("recognizes API key errors returned with a generic HTTP status", function () {
      const error = classifyOpenAlexError({
        status: 400,
        responseText: '{"code":"api_key_required"}',
      });

      assert.equal(error.kind, "authentication");
      assert.equal(error.status, 400);
    });

    it("recognizes rate limits", function () {
      assert.equal(classifyOpenAlexError({ status: 429 }).kind, "rate-limit");
    });

    it("preserves numeric and HTTP-date Retry-After delays", function () {
      assert.equal(parseOpenAlexRetryAfter("42", 0), 42_000);
      assert.equal(
        parseOpenAlexRetryAfter("Sat, 22 Aug 2026 00:01:00 GMT", 0),
        Date.parse("2026-08-22T00:01:00.000Z"),
      );
      const error = classifyOpenAlexError({
        status: 429,
        xmlhttp: {
          getResponseHeader: () => "15",
        },
      });
      assert.equal(error.retryAfterMs, 15_000);
    });

    it("retries short server failures but defers rate limits to the scheduler", function () {
      assert.isFalse(shouldRetryOpenAlexError({ status: 429 }));
      assert.isTrue(shouldRetryOpenAlexError({ status: 503 }));
      assert.isFalse(shouldRetryOpenAlexError({ status: 401 }));
      assert.isFalse(shouldRetryOpenAlexError({ status: 404 }));
      assert.isFalse(shouldRetryOpenAlexError({ status: 0 }));
    });

    it("uses bounded exponential retry delays", function () {
      assert.equal(openAlexRetryDelay(1), 1000);
      assert.equal(openAlexRetryDelay(2), 2000);
    });

    it("recognizes offline and timeout failures", function () {
      assert.equal(classifyOpenAlexError({ status: 0 }).kind, "network");
      assert.equal(
        classifyOpenAlexError(new Error("Request timed out")).kind,
        "network",
      );
    });

    it("recognizes the real errors of a JSON request without a network or an answer", async function () {
      this.timeout(30_000);
      const silent = Cc["@mozilla.org/network/server-socket;1"].createInstance(
        Ci.nsIServerSocket,
      );
      silent.init(-1, true, -1); // Takes the connection and never answers.
      const url = `http://127.0.0.1:${silent.port}/`;
      const failure = (timeout: number) =>
        Zotero.HTTP.request("GET", url, {
          responseType: "json",
          errorDelayMax: 0,
          timeout,
        }).then(
          () => assert.fail("The request should fail"),
          (error: unknown) => error,
        );
      let timedOut: unknown;
      try {
        timedOut = await failure(300);
      } finally {
        silent.close();
      }
      const refused = await failure(10_000);

      assert.equal(classifyOpenAlexError(timedOut).kind, "network");
      assert.equal(classifyOpenAlexError(refused).kind, "network");
    });

    /** A real server that answers every request with `head` and no works. */
    function answering(head: string): nsIServerSocket {
      const server = Cc["@mozilla.org/network/server-socket;1"].createInstance(
        Ci.nsIServerSocket,
      );
      server.init(-1, true, -1);
      server.asyncListen({
        onSocketAccepted: (_socket, transport) => {
          const input = transport.openInputStream(0, 0, 0).QueryInterface!(
            Ci.nsIAsyncInputStream,
          );
          const output = transport.openOutputStream(0, 0, 0);
          const answer =
            `HTTP/1.1 ${head}\r\nContent-Type: application/json\r\n` +
            "Content-Length: 2\r\nConnection: close\r\n\r\n{}";
          // The answer follows the request, or the connection is reset.
          input.asyncWait(
            {
              onInputStreamReady: () => {
                output.write(answer, answer.length);
                output.close();
              },
            },
            0,
            0,
            Services.tm.currentThread,
          );
        },
        onStopListening: () => undefined,
      });
      return server;
    }

    it("does not take a refused request for a missing network because of its address", async function () {
      this.timeout(30_000);
      const server = answering("400 Bad Request");
      let refused: unknown;
      try {
        refused = await Zotero.HTTP.request(
          "GET",
          `http://127.0.0.1:${server.port}/works/doi:10.3390%2Fnetwork1`,
          { responseType: "json", errorDelayMax: 0, timeout: 10_000 },
        ).then(
          () => assert.fail("The request should fail"),
          (error: unknown) => error,
        );
      } finally {
        server.close();
      }

      const error = classifyOpenAlexError(refused);
      assert.equal(error.status, 400);
      assert.equal(error.kind, "unexpected");
    });

    for (const [status, kind] of [
      [429, "rate-limit"],
      [503, "server"],
    ] as const) {
      it(`ends a real ${status} that asks to wait, and leaves the waiting to the plugin`, async function () {
        this.timeout(30_000);
        const server = answering(`${status} Wait\r\nRetry-After: 3600`);
        const signal = createZoteroAbortController();
        let late: ReturnType<typeof setTimeout> | undefined;
        // Only the address changes: the options are those of the plugin.
        Zotero.HTTP.request = ((method, _url, options) =>
          originalRequest.call(
            Zotero.HTTP,
            method,
            `http://127.0.0.1:${server.port}/`,
            options,
          )) as typeof Zotero.HTTP.request;
        try {
          const failure = await Promise.race([
            checkOpenAlexConnection("test-api-key", signal.signal).then(
              () => assert.fail("The request should fail"),
              (error: unknown) => classifyOpenAlexError(error),
            ),
            new Promise<undefined>((resolve) => {
              late = setTimeout(() => resolve(undefined), 15_000);
            }),
          ]);
          assert.isDefined(failure, "the request ends without waiting an hour");
          assert.equal(failure!.kind, kind);
          assert.equal(failure!.status, status);
          if (status === 429) assert.equal(failure!.retryAfterMs, 3_600_000);
        } finally {
          clearTimeout(late);
          signal.abort();
          server.close();
        }
      });
    }

    it("distinguishes unexpected OpenAlex response formats", function () {
      const error = classifyOpenAlexError(
        new Error("OpenAlex returned an unexpected response."),
      );

      assert.equal(error.kind, "response");
    });

    it("includes safe HTTP status details for unclassified responses", function () {
      const message = openAlexErrorMessage({ status: 422 }, formatErrorMessage);

      assert.include(message, "openalex-error-http");
      assert.include(message, '"status":422');
    });

    it("does not expose the original request URL or API key", function () {
      const original = new Error(
        "Failed https://api.openalex.org/works?api_key=secret-value",
      );
      const safeError = classifyOpenAlexError(original);

      assert.notInclude(safeError.message, "secret-value");
      assert.notInclude(
        openAlexErrorMessage(safeError, formatErrorMessage),
        "secret-value",
      );
    });
  });
});

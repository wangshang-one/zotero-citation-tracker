import { assert } from "chai";
import {
  clearOpenAlexConnectionState,
  isOpenAlexConnectionStateFresh,
  openAlexApiKeyFingerprint,
  parseOpenAlexConnectionState,
  readOpenAlexConnectionState,
  saveOpenAlexConnectedState,
  saveOpenAlexFailedState,
  type OpenAlexConnectionStateStore,
} from "../src/modules/openAlexConnectionState";
import { OpenAlexRequestError } from "../src/modules/openalex";

describe("OpenAlex connection state", function () {
  let content = "";
  const store: OpenAlexConnectionStateStore = {
    read: () => content,
    write: (next) => {
      content = next;
    },
    clear: () => {
      content = "";
    },
  };

  beforeEach(function () {
    clearOpenAlexConnectionState(store);
  });

  afterEach(function () {
    clearOpenAlexConnectionState(store);
  });

  it("stores a successful check without duplicating the API key", function () {
    const state = saveOpenAlexConnectedState(
      "private-api-key",
      { limit: 100_000, remaining: 99_999 },
      "2026-08-31T00:00:00.000Z",
      store,
    );

    assert.equal(
      state.keyFingerprint,
      openAlexApiKeyFingerprint("private-api-key"),
    );
    assert.notInclude(content, "private-api-key");
    assert.deepEqual(
      readOpenAlexConnectionState("private-api-key", store),
      state,
    );
  });

  it("does not reuse a status saved for a different API key", function () {
    saveOpenAlexConnectedState("first-key", {}, undefined, store);

    assert.isUndefined(readOpenAlexConnectionState("second-key", store));
  });

  it("stores a classified failure for later presentation", function () {
    const state = saveOpenAlexFailedState(
      "private-api-key",
      new OpenAlexRequestError("authentication", 401),
      "2026-08-31T00:00:00.000Z",
      store,
    );

    assert.equal(state.errorKind, "authentication");
    assert.equal(state.errorStatus, 401);
    assert.deepEqual(
      readOpenAlexConnectionState("private-api-key", store),
      state,
    );
  });

  it("uses longer freshness for successful checks than transient failures", function () {
    const checkedAt = "2026-08-31T00:00:00.000Z";
    const success = saveOpenAlexConnectedState(
      "private-api-key",
      {},
      checkedAt,
      store,
    );
    const transientFailure = saveOpenAlexFailedState(
      "private-api-key",
      new OpenAlexRequestError("network"),
      checkedAt,
      store,
    );

    assert.isTrue(
      isOpenAlexConnectionStateFresh(
        success,
        Date.parse(checkedAt) + 60 * 60 * 1000,
      ),
    );
    assert.isFalse(
      isOpenAlexConnectionStateFresh(
        transientFailure,
        Date.parse(checkedAt) + 60 * 60 * 1000,
      ),
    );
  });

  it("rejects malformed or future-dated state", function () {
    assert.isUndefined(parseOpenAlexConnectionState("not json"));
    assert.isUndefined(
      parseOpenAlexConnectionState(
        JSON.stringify({ version: 1, outcome: "connected" }),
      ),
    );

    const future = saveOpenAlexConnectedState(
      "private-api-key",
      {},
      "2026-09-01T00:00:00.000Z",
      store,
    );
    assert.isFalse(
      isOpenAlexConnectionStateFresh(
        future,
        Date.parse("2026-08-31T00:00:00.000Z"),
      ),
    );
  });
});

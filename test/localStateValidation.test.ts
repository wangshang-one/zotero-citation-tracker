import { assert } from "chai";
import {
  LocalStateValidationError,
  parseLocalCitationState,
  parseLocalMonitoringPreference,
} from "../src/modules/localStateValidation";

describe("local synchronized-state validation", function () {
  it("accepts canonical monitoring and citation preferences", function () {
    assert.deepEqual(
      parseLocalMonitoringPreference(
        JSON.stringify({
          papers: [
            {
              libraryID: 1,
              key: "ABCD2345",
              title: "Paper",
              addedAt: "2026-08-31T00:00:00.000Z",
            },
          ],
        }),
        "papers",
      ),
      [
        {
          libraryID: 1,
          key: "ABCD2345",
          title: "Paper",
          addedAt: "2026-08-31T00:00:00.000Z",
        },
      ],
    );
    assert.deepEqual(
      parseLocalCitationState(
        JSON.stringify({
          version: 1,
          seeds: {
            W100: {
              seenWorkIds: ["W200"],
              unreadWorkIds: ["W200"],
              initializedAt: "2026-08-30T00:00:00.000Z",
              lastCheckedAt: "2026-08-31T00:00:00.000Z",
            },
          },
        }),
      ).seeds.W100.unreadWorkIds,
      ["W200"],
    );
  });

  it("rejects parseable monitoring JSON with malformed entries", function () {
    for (const value of [
      { papers: [{ libraryID: "1", key: "ABCD2345" }] },
      {
        papers: [
          {
            libraryID: 1,
            key: "abcd2345",
            title: "Paper",
            addedAt: "yesterday",
          },
        ],
      },
      { papers: [], unknown: true },
    ]) {
      assert.throws(
        () => parseLocalMonitoringPreference(JSON.stringify(value), "papers"),
        LocalStateValidationError,
      );
    }
  });

  it("rejects malformed citation arrays, timestamps, and unread membership", function () {
    const seed = {
      seenWorkIds: ["W200"],
      unreadWorkIds: ["W201"],
      initializedAt: "2026-08-31T00:00:00.000Z",
      lastCheckedAt: "2026-08-30T00:00:00.000Z",
    };
    assert.throws(
      () =>
        parseLocalCitationState(
          JSON.stringify({ version: 1, seeds: { W100: seed } }),
        ),
      LocalStateValidationError,
    );
    assert.throws(
      () =>
        parseLocalCitationState(
          JSON.stringify({
            version: 1,
            seeds: {
              W100: {
                ...seed,
                initializedAt: "2026-08-30T00:00:00.000Z",
                lastCheckedAt: "2026-08-31T00:00:00.000Z",
              },
            },
          }),
        ),
      /subset/,
    );
  });
});

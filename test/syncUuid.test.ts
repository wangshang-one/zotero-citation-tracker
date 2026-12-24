import { assert } from "chai";
import {
  createSyncUuid,
  isSyncUuid,
  normalizeSyncUuid,
} from "../src/modules/syncUuid";

const VALID_UUID = "11111111-1111-4111-8111-111111111111";

describe("synchronization UUIDs", function () {
  it("normalizes the one accepted UUID representation", function () {
    assert.equal(
      normalizeSyncUuid(`  ${VALID_UUID.toUpperCase()}  `),
      VALID_UUID,
    );
    assert.isTrue(isSyncUuid(VALID_UUID));
  });

  it("rejects UUID-shaped values without RFC version and variant bits", function () {
    assert.isUndefined(
      normalizeSyncUuid("00000000-0000-0000-0000-000000000000"),
    );
    assert.isFalse(isSyncUuid("11111111-1111-0111-7111-111111111111"));
  });

  it("validates UUIDs generated through Zotero", function () {
    assert.isTrue(isSyncUuid(createSyncUuid()));
  });
});

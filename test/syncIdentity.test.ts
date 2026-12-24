import { assert } from "chai";
import {
  currentSyncDeviceId,
  normalizeSyncDeviceId,
} from "../src/modules/syncIdentity";
import { getPref, setPref } from "../src/utils/prefs";

const VALID_DEVICE_ID = "11111111-1111-4111-8111-111111111111";

describe("sync device identity", function () {
  let previousDeviceId: string;

  beforeEach(function () {
    previousDeviceId = getPref("syncDeviceId");
  });

  afterEach(function () {
    setPref("syncDeviceId", previousDeviceId);
  });

  it("preserves an existing valid device ID", function () {
    setPref("syncDeviceId", VALID_DEVICE_ID.toUpperCase());

    assert.equal(currentSyncDeviceId(), VALID_DEVICE_ID);
    assert.equal(getPref("syncDeviceId"), VALID_DEVICE_ID);
  });

  it("replaces a malformed or non-RFC device ID", function () {
    setPref("syncDeviceId", "00000000-0000-0000-0000-000000000000");

    const generated = currentSyncDeviceId();

    assert.equal(normalizeSyncDeviceId(generated), generated);
    assert.notEqual(generated, "00000000-0000-0000-0000-000000000000");
    assert.equal(getPref("syncDeviceId"), generated);
  });

  it("normalizes valid IDs without accepting loose UUID-shaped values", function () {
    assert.equal(
      normalizeSyncDeviceId(`  ${VALID_DEVICE_ID.toUpperCase()}  `),
      VALID_DEVICE_ID,
    );
    assert.isUndefined(
      normalizeSyncDeviceId("00000000-0000-0000-0000-000000000000"),
    );
  });
});

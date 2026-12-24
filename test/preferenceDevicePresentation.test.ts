import { assert } from "chai";
import { renderHostedSyncDevices } from "../src/modules/preferenceDevicePresentation";
import type { SupabaseSyncDevice } from "../src/modules/supabaseSyncClient";

const CURRENT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "22222222-2222-4222-8222-222222222222";
const RETIRED_ID = "33333333-3333-4333-8333-333333333333";
const RETIRED_AT = "2026-08-31T01:00:00.000Z";

function device(
  deviceId: string,
  retiredAt: string | null = null,
): SupabaseSyncDevice {
  return {
    userId: "44444444-4444-4444-8444-444444444444",
    deviceId,
    displayName: retiredAt
      ? "Retired PC"
      : deviceId === CURRENT_ID
        ? "Current PC"
        : "Other PC",
    platform: "WINNT",
    appVersion: "0.16.43",
    lastSeenAt: "2026-08-31T00:00:00.000Z",
    createdAt: "2026-08-31T00:00:00.000Z",
    retiredAt,
    retiredByDeviceId: retiredAt ? CURRENT_ID : null,
  };
}

function renderDevices(
  devices: SupabaseSyncDevice[],
  existingContainer?: HTMLElement,
): HTMLElement {
  const doc = Zotero.getMainWindow().document;
  const container =
    existingContainer ??
    (doc.createElementNS("http://www.w3.org/1999/xhtml", "div") as HTMLElement);
  renderHostedSyncDevices(
    doc,
    container,
    devices,
    {
      currentDeviceId: CURRENT_ID,
      currentAppVersion: "0.16.49",
      currentConnectionStatus: "Real-time connection: Connected",
      currentLastSync: "8/31/2026, 10:00:00 AM",
    },
    {
      rename: () => undefined,
      retire: () => undefined,
    },
    (id, options) =>
      `${id}${options?.args ? `:${JSON.stringify(options.args)}` : ""}`,
  );
  return container;
}

describe("device preference presentation", function () {
  it("displays active installations directly and keeps their existing actions", function () {
    const container = renderDevices([device(OTHER_ID), device(CURRENT_ID)]);

    assert.isNull(container.querySelector("details"));
    assert.lengthOf(container.children, 2);
    const [current, other] = container.children;
    assert.include(current.textContent, "Current PC");
    assert.include(current.textContent, "0.16.49");
    assert.include(current.textContent, "Real-time connection: Connected");
    assert.include(current.textContent, "pref-sync-device-last-sync");
    assert.include(other.textContent, "pref-sync-device-last-seen");
    for (const row of [current, other]) {
      assert.isTrue(
        row.children[0].classList.contains("citationtracker-device-summary"),
      );
      assert.isTrue(
        row.children[1].classList.contains("citationtracker-device-actions"),
      );
      assert.lengthOf(row.querySelectorAll("button"), 2);
    }
    assert.equal(
      current
        .querySelector('[label="pref-sync-device-retire"]')
        ?.getAttribute("disabled"),
      "true",
    );
    assert.isFalse(
      other
        .querySelector('[label="pref-sync-device-retire"]')
        ?.hasAttribute("disabled"),
    );
  });

  it("renders no row, button, or group for a retired installation", function () {
    const container = renderDevices([
      device(RETIRED_ID, RETIRED_AT),
      device(OTHER_ID),
      device(CURRENT_ID),
    ]);

    assert.lengthOf(container.children, 2);
    assert.lengthOf(
      container.querySelectorAll(".citationtracker-device-row"),
      2,
    );
    assert.lengthOf(container.querySelectorAll("button"), 4);
    assert.isNull(container.querySelector("details, summary"));
    assert.include(container.textContent, CURRENT_ID);
    assert.include(container.textContent, OTHER_ID);
    assert.notInclude(container.textContent, RETIRED_ID);
    assert.notInclude(container.textContent, "Retired PC");
  });

  it("shows the current device alone when every other device is retired", function () {
    const current = device(CURRENT_ID);
    const container = renderDevices([device(OTHER_ID), current]);

    renderDevices(
      [device(OTHER_ID, RETIRED_AT), device(RETIRED_ID, RETIRED_AT), current],
      container,
    );

    const row = container.firstElementChild;
    assert.lengthOf(container.childNodes, 1);
    assert.isTrue(row?.classList.contains("citationtracker-device-row"));
    assert.include(row?.textContent, CURRENT_ID);
    assert.lengthOf(container.querySelectorAll("button"), 2);
  });
});

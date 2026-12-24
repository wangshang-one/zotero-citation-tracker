import { assert } from "chai";
import {
  showLocalStateDiskUsage,
  showHostedSyncStoragePlaceholder,
  showHostedSyncStorageSummary,
  showSyncSizeStatus,
  type SyncPreferenceLocalizer,
} from "../src/modules/preferenceSyncPresentation";

function preferenceDocument(): Document {
  return new DOMParser().parseFromString(
    `
      <div id="citationtracker-sync-storage-metrics" hidden="true">
        <span id="citationtracker-sync-storage-known-works-value"></span>
        <span id="citationtracker-local-state-stored-value"></span>
        <span id="citationtracker-local-state-available-value"></span>
        <span id="citationtracker-sync-storage-next-snapshot-value"></span>
        <span id="citationtracker-sync-storage-snapshot-status-value"></span>
      </div>
      <div id="citationtracker-sync-storage-hosted-metrics" hidden="true">
        <span id="citationtracker-sync-storage-hosted-total-value"></span>
        <span id="citationtracker-sync-storage-hosted-snapshots-value"></span>
        <span id="citationtracker-sync-storage-hosted-cleanup-value"></span>
      </div>
    `,
    "text/html",
  );
}

function displayed(doc: Document, id: string): string {
  return doc.querySelector<HTMLElement>(`#${id}`)?.textContent || "";
}

const localize: SyncPreferenceLocalizer = (id, options) =>
  options?.args ? `${id}:${JSON.stringify(options.args)}` : id;

describe("sync preference presentation", function () {
  it("shows local state files separately from available disk space", function () {
    const doc = preferenceDocument();
    showLocalStateDiskUsage(
      doc,
      { storedBytes: 1536, availableBytes: 10 * 1024 * 1024 },
      localize,
    );
    assert.equal(
      displayed(doc, "citationtracker-local-state-stored-value"),
      "1.5 KiB",
    );
    assert.equal(
      displayed(doc, "citationtracker-local-state-available-value"),
      "10 MiB",
    );
  });

  it("keeps local snapshot size and capacity status as separate values", function () {
    const doc = preferenceDocument();

    showSyncSizeStatus(
      doc,
      {
        works: 2351,
        envelope: {
          bytes: 1024,
          maxBytes: 25 * 1024 * 1024,
          ratio: 1024 / (25 * 1024 * 1024),
          pressure: "normal",
        },
      },
      localize,
    );

    assert.equal(
      displayed(doc, "citationtracker-sync-storage-known-works-value").replace(
        /\D/g,
        "",
      ),
      "2351",
    );
    assert.include(
      displayed(doc, "citationtracker-sync-storage-next-snapshot-value"),
      '"size":"1.0 KiB"',
    );
    assert.include(
      displayed(doc, "citationtracker-sync-storage-next-snapshot-value"),
      '"percent":"<1"',
    );
    assert.equal(
      displayed(doc, "citationtracker-sync-storage-snapshot-status-value"),
      "pref-sync-size-normal",
    );
    assert.isFalse(
      doc.querySelector<HTMLElement>("#citationtracker-sync-storage-metrics")!
        .hidden,
    );
  });

  it("shows complete cloud values, including the normal no-cleanup state", function () {
    const doc = preferenceDocument();

    showHostedSyncStorageSummary(
      doc,
      {
        retainedDeviceSnapshots: 2,
        totalPayloadBytes: 1024 * 1024,
        activeDeviceSnapshots: 2,
        retiredDeviceSnapshots: 0,
        eligibleRetiredSnapshots: 0,
        eligibleRetiredSnapshotPayloadBytes: 0,
        snapshotPayloadBytes: 2048,
        citationChunks: 4,
        citationChunkPayloadBytes: 1024 * 1024 - 2048,
      },
      localize,
    );

    assert.include(
      displayed(doc, "citationtracker-sync-storage-hosted-total-value"),
      '"size":"1.0 MiB"',
    );
    assert.include(
      displayed(doc, "citationtracker-sync-storage-hosted-snapshots-value"),
      '"active":2',
    );
    assert.equal(
      displayed(doc, "citationtracker-sync-storage-hosted-cleanup-value"),
      "pref-sync-storage-hosted-cleanup-none",
    );
  });

  it("keeps every cloud row visible while its state changes", function () {
    const doc = preferenceDocument();
    const ids = [
      "citationtracker-sync-storage-hosted-total-value",
      "citationtracker-sync-storage-hosted-snapshots-value",
      "citationtracker-sync-storage-hosted-cleanup-value",
    ];

    for (const state of ["sign-in", "loading", "unavailable"] as const) {
      showHostedSyncStoragePlaceholder(doc, state, localize);
      for (const id of ids) {
        assert.equal(
          displayed(doc, id),
          `pref-sync-storage-hosted-${state}-value`,
        );
      }
    }
    assert.isFalse(
      doc.querySelector<HTMLElement>(
        "#citationtracker-sync-storage-hosted-metrics",
      )!.hidden,
    );
  });
});

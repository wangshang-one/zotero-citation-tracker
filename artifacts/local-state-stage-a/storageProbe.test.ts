import { assert } from "chai";
import { parseSyncBundleV2 } from "../../src/modules/syncBundleV2";
import { sha256Hex } from "../../src/modules/syncHash";
import {
  parseLocalCitationState,
  parseLocalMonitoringPreference,
} from "../../src/modules/localStateValidation";
import {
  applySyncImportPreviewV2,
  type SyncApplyPlanV2,
  type SyncApplyPreferencesV2,
} from "../../src/modules/syncApplyV2";

import { fixture } from "./fixture";

describe("local state migration stage A (isolated native probe)", function () {
  this.timeout(300_000);

  it("measures real files, validators, no-op calls and shutdown capabilities", async function () {
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile);
    assert.equal(profile.leafName, "profile");
    assert.equal(profile.parent!.leafName, "test");
    assert.equal(profile.parent!.parent!.leafName, ".scaffold");
    const win = Zotero.getMainWindow() as any;
    const io = win.IOUtils;
    const path = win.PathUtils;
    const dir = path.join(profile.path, "citationtracker-stage-a");
    await io.makeDirectory(dir, { ignoreExisting: true });
    const output = path.join(
      profile.parent!.parent!.path,
      "local-state-stage-a-evidence.json",
    );
    const now = () => win.performance.now();
    const encode = (value: string): Uint8Array =>
      new win.TextEncoder().encode(value);
    const memory = Cc["@mozilla.org/memory-reporter-manager;1"].getService(
      Ci.nsIMemoryReporterManager,
    );
    const resident = () => {
      try {
        return memory.resident;
      } catch {
        return null;
      }
    };
    const pause = () =>
      new Promise<void>((resolve) => win.setTimeout(resolve, 0));
    const report: any = {
      zotero: Zotero.version,
      platform: Services.appinfo.OS,
      appVersion: Services.appinfo.platformVersion,
      generatedAt: new Date().toISOString(),
      repetitions: 5,
      scenarios: [],
      capabilities: {},
      caveats: [
        "OS page cache is not flushed; startup is reload cost, not cold OS boot.",
        "Memory is whole-process RSS sampled at phase boundaries, not an exact allocation peak.",
        "p95 with five samples is the maximum; these are exploratory measurements.",
        "Prototype full-file cycle, not the future production transaction service.",
      ],
    };
    report.capabilities = {
      readUTF8: typeof io.readUTF8,
      writeUTF8: typeof io.writeUTF8,
      move: typeof io.move,
      blockerAdd: typeof io.profileBeforeChange?.addBlocker,
      blockerRemove: typeof io.profileBeforeChange?.removeBlocker,
      savePrefFile: typeof Services.prefs.savePrefFile,
      shutdownListener: typeof Zotero.addShutdownListener,
      cryptoDigest: typeof win.crypto?.subtle?.digest,
    };
    assert.equal(report.capabilities.blockerAdd, "function");
    const cancelled = () => {
      throw new Error("Removed blocker must not execute");
    };
    io.profileBeforeChange.addBlocker(
      "Citation Tracker stage A removed blocker",
      cancelled,
    );
    report.capabilities.removeResult =
      io.profileBeforeChange.removeBlocker(cancelled);

    const small = fixture(1);
    let writes = 0,
      refreshes = 0;
    await applySyncImportPreviewV2({ preferences: small } as SyncApplyPlanV2, {
      read: (key) => small[key],
      write: () => {
        writes++;
      },
      refresh: async () => {
        refreshes++;
      },
      log: (error) => {
        throw error;
      },
    });
    report.currentNoOp = {
      adapterWriteCalls: writes,
      refreshCalls: refreshes,
      nativeDiskWrites: "not inferred from adapter calls",
    };
    assert.equal(writes, 7);

    const main = path.join(dir, "state.json");
    const previous = path.join(dir, "state.previous.json");
    const temp = path.join(dir, "state.tmp");
    const priorQuit = path.join(dir, "shutdown-proof.json");
    report.previousQuitProof = (await io.exists(priorQuit))
      ? JSON.parse(await io.readUTF8(priorQuit))
      : null;
    for (const targetMiB of [1, 5, 25]) {
      let papers = Math.ceil((targetMiB * 1024 * 1024) / 180000);
      let payload = fixture(papers);
      let text = JSON.stringify(payload);
      while (encode(text).length < targetMiB * 1024 * 1024) {
        payload = fixture(++papers);
        text = JSON.stringify(payload);
      }
      const metrics: any = {
        targetMiB,
        bytes: encode(text).length,
        papers,
        works: papers * 1000,
        samples: [],
      };
      await io.writeUTF8(main, text, { tmpPath: temp, flush: true });
      for (let repeat = 0; repeat < 5; repeat++) {
        await pause();
        const sample: any = { residentBefore: resident() };
        const start = now();
        let tickAt = 0;
        const tick = new Promise<void>((resolve) =>
          win.setTimeout(() => {
            tickAt = now();
            resolve();
          }, 0),
        );
        let t = now();
        const serialized = JSON.stringify(payload);
        sample.serializeMs = now() - t;
        t = now();
        const hash = sha256Hex(serialized);
        sample.javascriptHashMs = now() - t;
        t = now();
        parseLocalCitationState(payload.citationState);
        parseLocalMonitoringPreference(payload.monitoredPapers, "papers");
        parseSyncBundleV2(payload.syncCanonicalState);
        sample.validateMs = now() - t;
        sample.residentAfterValidation = resident();
        await tick;
        sample.synchronousTickDelayMs = tickAt - start;
        t = now();
        await io.writeUTF8(previous, await io.readUTF8(main), {
          tmpPath: previous + ".tmp",
          flush: true,
        });
        assert.equal(sha256Hex(await io.readUTF8(previous)), hash);
        sample.backupMs = now() - t;
        t = now();
        await io.writeUTF8(main, serialized, { tmpPath: temp, flush: true });
        sample.writeFlushMs = now() - t;
        t = now();
        const loaded = await io.readUTF8(main);
        assert.equal(sha256Hex(loaded), hash);
        sample.readVerifyMs = now() - t;
        sample.totalMs = now() - start;
        t = now();
        const nativeHash = new Uint8Array(
          await win.crypto.subtle.digest("SHA-256", encode(serialized)),
        );
        assert.equal(
          Array.from(nativeHash)
            .map((n) => n.toString(16).padStart(2, "0"))
            .join(""),
          hash,
        );
        sample.nativeHashMs = now() - t;
        t = now();
        const reload = JSON.parse(
          await io.readUTF8(main),
        ) as SyncApplyPreferencesV2;
        parseLocalCitationState(reload.citationState);
        parseSyncBundleV2(reload.syncCanonicalState);
        sample.reloadValidateMs = now() - t;
        sample.residentAfterReload = resident();
        metrics.samples.push(sample);
      }
      report.scenarios.push(metrics);
      await io.writeUTF8(output, JSON.stringify(report, null, 2), {
        flush: true,
      });
    }
    // Probe backupFile failure semantics with disposable files only.
    const probe = path.join(dir, "failure-probe.json");
    const backup = probe + ".backup";
    await io.writeUTF8(probe, "original", { flush: true });
    try {
      await io.writeUTF8(probe, "replacement", {
        backupFile: backup,
        tmpPath: dir,
        flush: true,
      });
    } catch (error) {
      report.backupFailure = {
        error: String(error),
        primaryExists: await io.exists(probe),
        backupExists: await io.exists(backup),
      };
    }
    assert.isObject(report.backupFailure);
    report.backupFailure.originalPreserved =
      ((await io.exists(probe)) && (await io.readUTF8(probe)) === "original") ||
      ((await io.exists(backup)) && (await io.readUTF8(backup)) === "original");
    assert.isTrue(report.backupFailure.originalPreserved);
    // Actual isolated-process exit must await this asynchronous blocker.
    const runId = report.generatedAt;
    io.profileBeforeChange.addBlocker(
      "Citation Tracker stage A file flush proof",
      async () => {
        await io.writeUTF8(
          priorQuit,
          JSON.stringify({ runId, completed: true }),
          { tmpPath: priorQuit + ".tmp", flush: true },
        );
      },
    );
    report.shutdownRunId = runId;
    await io.writeUTF8(output, JSON.stringify(report, null, 2), {
      flush: true,
    });
    Zotero.debug("LOCAL_STATE_STAGE_A " + output);
  });

  it("observes native savePrefFile completion for an isolated synthetic marker", async function () {
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile);
    assert.equal(profile.parent!.parent!.leafName, ".scaffold");
    assert.equal(profile.parent!.leafName, "test");
    assert.equal(profile.leafName, "profile");
    const win = Zotero.getMainWindow() as any;
    const key = "extensions.citationtracker-stage-a.backend";
    const prefsPath = win.PathUtils.join(profile.path, "prefs.js");
    const output = win.PathUtils.join(
      profile.parent!.parent!.path,
      "local-state-stage-a-evidence.json",
    );
    const marker = `user_pref("${key}", "file-v1-probe")`;
    const waitForDisk = async (present: boolean) => {
      const started = Date.now();
      while (
        (await win.IOUtils.readUTF8(prefsPath)).includes(marker) !== present
      ) {
        if (Date.now() - started > 5000)
          throw new Error(
            "Synthetic preference did not reach disk within probe deadline",
          );
        await new Promise((resolve) => win.setTimeout(resolve, 20));
      }
    };
    let immediatelyVisible: boolean;
    try {
      assert.isFalse(Services.prefs.prefHasUserValue(key));
      Services.prefs.setStringPref(key, "file-v1-probe");
      Services.prefs.savePrefFile(null);
      immediatelyVisible = (await win.IOUtils.readUTF8(prefsPath)).includes(
        marker,
      );
      await waitForDisk(true);
    } finally {
      Services.prefs.clearUserPref(key);
      Services.prefs.savePrefFile(null);
      await waitForDisk(false);
    }
    assert.isFalse(
      (await win.IOUtils.readUTF8(prefsPath)).includes(key),
      "Only report a boolean, never dump profile contents",
    );
    const report = JSON.parse(await win.IOUtils.readUTF8(output));
    report.markerFlush = {
      immediatelyVisible,
      savedOnDisk: true,
      clearedOnDisk: true,
      scope: "isolated synthetic key; not a migration restart test",
    };
    await win.IOUtils.writeUTF8(output, JSON.stringify(report, null, 2), {
      flush: true,
    });
  });
});

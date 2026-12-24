import { fixture } from "../../artifacts/local-state-stage-a/fixture";
import { parseSyncBundleV2 } from "../../src/modules/syncBundleV2";
import { assert } from "chai";

describe("isolated sync worker performance", function () {
  this.timeout(120000);

  it("compares shared and dedicated workers", async function () {
    const win = Zotero.getMainWindow() as any;
    const prof = Services.dirsvc.get("ProfD", Ci.nsIFile);
    assert.equal(prof.parent!.leafName, "test");
    const base = prof.parent!.parent!.path;
    const path = (...parts: string[]) => win.PathUtils.join(base, ...parts);
    for (const [source, name] of [
      [path("baselines", "beta6-worker.js"), "baseline-worker.js"],
      [
        path("build", "addon", "content", "scripts", "local-state-worker.js"),
        "storage-worker.js",
      ],
      [
        path("build", "addon", "content", "scripts", "sync-merge-worker.js"),
        "merge-worker.js",
      ],
    ]) {
      await win.IOUtils.writeUTF8(
        path("test", "resource", "content", name),
        await win.IOUtils.readUTF8(source),
      );
    }
    const output: any[] = [];
    for (let sample = 0; sample < 3; sample++)
      for (const papers of [3, 10])
        for (const mode of ["shared", "dedicated"]) {
          const payload = fixture(papers);
          const local = parseSyncBundleV2(payload.syncCanonicalState);
          const snapshot = {
            format: "citation-tracker-device-snapshot",
            schemaVersion: 2,
            deviceId: local.document.updatedBy,
            generation: 1,
            writtenAt: local.document.updatedAt,
            document: local.document,
          };
          const input = {
            local,
            lineage: local.document.documentId,
            snapshots: [snapshot, snapshot],
            chunks: Object.entries(local.chunks),
            deviceId: snapshot.deviceId,
            now: Date.now(),
          };
          const workers: any[] = [];
          const create = (file: string) => {
            const w = new win.ChromeWorker(
              "chrome://zotero-plugin-scaffold-test-runner/content/" + file,
            );
            workers.push(w);
            const pending = new Map();
            let seq = 0;
            w.onmessage = (e: any) => {
              const p = pending.get(e.data.id);
              if (!p) return;
              pending.delete(e.data.id);
              if (e.data.ok) p.resolve(e.data);
              else p.reject(new Error(e.data.error.message));
            };
            return (message: any) =>
              new Promise((resolve, reject) => {
                const id = ++seq;
                pending.set(id, { resolve, reject });
                w.postMessage({ ...message, id });
              });
          };
          const merge = create(
            mode === "shared" ? "baseline-worker.js" : "merge-worker.js",
          );
          const storage =
            mode === "shared" ? merge : create("storage-worker.js");
          // Dedicated merge accepts exactly one request; warm only storage.
          await storage({ operation: "ping" });
          let last = performance.now();
          let maxGap = 0;
          let ticks = 0;
          const timer = win.setInterval(() => {
            const t = performance.now();
            maxGap = Math.max(maxGap, t - last);
            last = t;
            ticks++;
          }, 10);
          const start = performance.now();
          let mergeMs = 0;
          let prepareMs = 0;
          try {
            await Promise.all([
              merge({ operation: "mergeHosted", input }).then(() => {
                mergeMs = performance.now() - start;
              }),
              storage({ operation: "prepare", payload }).then(() => {
                prepareMs = performance.now() - start;
              }),
            ]);
            maxGap = Math.max(maxGap, performance.now() - last);
            output.push({
              sample,
              papers,
              relationships: papers * 1000,
              mode,
              mergeMs: Math.round(mergeMs),
              prepareMs: Math.round(prepareMs),
              maxUiTimerGapMs: Math.round(maxGap),
              ticks,
            });
          } finally {
            win.clearInterval(timer);
            workers.forEach((w) => w.terminate());
          }
        }
    await win.IOUtils.writeUTF8(
      path("baselines", "worker-benchmark.json"),
      JSON.stringify(output, null, 2),
    );
  });
});

/// <reference types="mocha" />
import { assert } from "chai";
import { fixture } from "../local-state-stage-a/fixture";
import {
  serializeSyncBundleV2,
  SyncBundleV2ValidationError,
  validateSyncBundleV2,
} from "../../src/modules/syncBundleV2";
import { decodeSyncDocumentV2 } from "../../src/modules/syncDocumentV2";
import { sha256Hex } from "../../src/modules/syncHash";
import {
  LOCAL_STATE_COMPONENT_FILES,
  type LocalStateComponentKey,
} from "../../src/modules/localStateFiles";
import {
  publishLocalStateGeneration,
  LOCAL_STATE_CURRENT_FILE,
  readLocalStateGenerationFromPointerFile,
  type PreparedLocalStateComponents,
} from "../../src/modules/localStateGenerationStore";
import { zoteroLocalStateGenerationIo } from "../../src/modules/localStateGenerationIo";

// Reference the original non-consuming parse path for the allocation change.
// This deliberately uses public validation, which must not consume its input.
function referenceParse(content: string) {
  try {
    const raw = JSON.parse(content);
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      return validateSyncBundleV2(raw);
    return validateSyncBundleV2({
      ...raw,
      document: decodeSyncDocumentV2(raw.document).document,
    });
  } catch (error) {
    if (error instanceof SyncBundleV2ValidationError) throw error;
    throw new SyncBundleV2ValidationError(
      "The v2 canonical bundle contains invalid JSON.",
    );
  }
}

describe("local state worker feasibility (isolated)", function () {
  this.timeout(600_000);

  it("preserves v2 results and measures off-thread validation with real disk IO", async function () {
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile);
    assert.equal(profile.leafName, "profile");
    assert.equal(profile.parent!.leafName, "test");
    assert.equal(profile.parent!.parent!.leafName, ".scaffold");
    const win = Zotero.getMainWindow() as any;
    const io = win.IOUtils,
      paths = win.PathUtils;
    const root = profile.parent!.parent!.path;
    const workerSource = await io.readUTF8(
      paths.join(root, "local-state-worker.js"),
    );
    await io.writeUTF8(
      paths.join(root, "test", "resource", "content", "local-state-worker.js"),
      workerSource,
    );
    assert.equal(typeof win.ChromeWorker, "function");
    let worker: any;
    try {
      worker = new win.ChromeWorker(
        "chrome://zotero-plugin-scaffold-test-runner/content/local-state-worker.js",
      );
    } catch (error) {
      throw new Error(`Native worker creation failed: ${String(error)}`, {
        cause: error,
      });
    }
    let sequence = 0;
    const pending = new Map<
      number,
      {
        resolve: (value: any) => void;
        reject: (error: Error) => void;
        timer: number;
      }
    >();
    worker.onmessage = ({ data }: any) => {
      const request = pending.get(data.id);
      if (!request) return;
      win.clearTimeout(request.timer);
      pending.delete(data.id);
      if (data.error)
        request.reject(
          Object.assign(new Error(data.error.message), {
            name: data.error.name,
          }),
        );
      else request.resolve(data);
    };
    worker.onerror = (event: any) => {
      event.preventDefault();
      for (const request of pending.values()) {
        win.clearTimeout(request.timer);
        request.reject(new Error(event.message));
      }
      pending.clear();
    };
    const call = (
      operation: string,
      data: Record<string, unknown> = {},
      transfer: ArrayBuffer[] = [],
    ) =>
      new Promise<any>((resolve, reject) => {
        const id = ++sequence;
        const timer = win.setTimeout(() => {
          pending.delete(id);
          reject(new Error("Worker probe timed out"));
        }, 60_000);
        pending.set(id, { resolve, reject, timer });
        try {
          worker.postMessage({ id, operation, ...data }, transfer);
        } catch (error) {
          win.clearTimeout(timer);
          pending.delete(id);
          reject(error);
        }
      });
    const encoder = new win.TextEncoder();
    const memory = Cc["@mozilla.org/memory-reporter-manager;1"].getService(
      Ci.nsIMemoryReporterManager,
    );
    const now = () => win.performance.now();
    const reuseVerified =
      Services.env.get("CITATION_TRACKER_WORKER_BASELINE") !== "1";
    const rawReadback =
      reuseVerified &&
      Services.env.get("CITATION_TRACKER_WORKER_READBACK") !== "json";
    const attributionScope = Services.env.get(
      "CITATION_TRACKER_WORKER_ATTRIBUTION",
    );
    const generationLayout =
      Services.env.get("CITATION_TRACKER_WORKER_GENERATION_LAYOUT") === "1";
    assert.include(
      [
        "",
        "outer",
        "local",
        "canonical",
        "full",
        "payload-local",
        "payload-canonical",
        "payload-full",
      ],
      attributionScope,
      "Unknown attribution scope",
    );
    const report: any = {
      zotero: Zotero.version,
      gecko: Services.appinfo.platformVersion,
      generatedAt: new Date().toISOString(),
      workerSourceHash: sha256Hex(workerSource),
      parserAllocation: "consume-private-chunks",
      repetitions: 20,
      verificationMode: reuseVerified
        ? rawReadback
          ? "known-generation-byte-digest"
          : "known-generation-checksum"
        : "full-validation-every-read",
      equivalence: [],
      generationChecks: [],
      scenarios: [],
      caveats: [
        "Whole-process RSS sampled every 10 ms; sampling can miss short peaks.",
        "Fixture setup is excluded from per-transaction samples.",
        "Prototype keeps synthetic payload in worker; production UI/cache and mutation preparation not included.",
        "Timer delay measures event-loop responsiveness, not exact JS task duration.",
      ],
    };
    const dir = paths.join(profile.path, "citationtracker-worker-probe");
    await io.makeDirectory(dir, { ignoreExisting: true });
    const output = paths.join(root, "local-state-worker-evidence.json");
    try {
      const valid = fixture(2).syncCanonicalState;
      const cases: [string, string][] = [
        ["valid", valid],
        ["truncated", valid.slice(0, -10)],
      ];
      for (const [name, change] of [
        [
          "unknown field",
          (v: any) => {
            v.unexpected = true;
          },
        ],
        [
          "missing chunk",
          (v: any) => {
            delete v.chunks[Object.keys(v.chunks)[0]];
          },
        ],
        [
          "hash mismatch",
          (v: any) => {
            const chunk: any = Object.values(v.chunks)[0];
            chunk.works[Object.keys(chunk.works)[0]].firstSeenAt =
              "2026-09-07T00:00:00.000Z";
          },
        ],
        [
          "clock behind",
          (v: any) => {
            v.document.maxSequence = 0;
          },
        ],
        [
          "invalid uuid",
          (v: any) => {
            v.document.documentId = "invalid";
          },
        ],
      ] as [string, (value: any) => void][]) {
        const value = JSON.parse(valid);
        change(value);
        cases.push([name, JSON.stringify(value)]);
      }
      for (const [name, content] of cases) {
        let expected, failure: any;
        try {
          expected = serializeSyncBundleV2(referenceParse(content));
        } catch (error) {
          failure = error;
        }
        const bytes = encoder.encode(content).buffer;
        let actual, actualFailure: any;
        try {
          actual = await call("equivalence", { bytes }, [bytes]);
        } catch (error) {
          actualFailure = error;
        }
        assert.equal(bytes.byteLength, 0, "Buffer ownership must transfer");
        if (failure) {
          assert.equal(actualFailure?.name, failure.name);
          assert.equal(actualFailure?.message, failure.message);
        } else {
          assert.isUndefined(actualFailure);
          assert.equal(actual.serialized, expected);
          assert.equal(actual.hash, sha256Hex(expected!));
        }
        report.equivalence.push({
          name,
          matched: true,
          outcome: failure ? "rejected" : "accepted",
        });
      }
      await call("fixture", { papers: 1 });
      const known = await call("prepare", { revision: 1 });
      const goodBytes = new Uint8Array(known.bytes);
      const rejectPrepared = async (
        name: string,
        bytes: Uint8Array<ArrayBuffer>,
        expectedHash: string,
      ) => {
        let error: unknown;
        try {
          await call("verifyPrepared", { bytes: bytes.buffer, expectedHash }, [
            bytes.buffer,
          ]);
        } catch (cause) {
          error = cause;
        }
        assert.instanceOf(error, Error, name);
        report.generationChecks.push({ name, rejected: true });
      };
      await rejectPrepared(
        "wrong expected hash",
        goodBytes.slice(),
        "0".repeat(64),
      );
      const exact = goodBytes.slice();
      const accepted = await call(
        "verifyPrepared",
        { bytes: exact.buffer, expectedHash: known.hash },
        [exact.buffer],
      );
      assert.equal(accepted.revision, 1);
      assert.equal(accepted.hash, known.hash);
      await rejectPrepared(
        "trailing whitespace changes exact bytes",
        encoder.encode(new win.TextDecoder().decode(goodBytes) + " "),
        known.hash,
      );
      const trailingByte = new Uint8Array(goodBytes.length + 1);
      trailingByte.set(goodBytes);
      trailingByte[goodBytes.length] = 255;
      await rejectPrepared("trailing invalid byte", trailingByte, known.hash);
      await rejectPrepared(
        "truncated file",
        goodBytes.slice(0, -1),
        known.hash,
      );
      const alteredPayload = JSON.parse(
        new win.TextDecoder().decode(goodBytes),
      );
      alteredPayload.payload.monitoredPapers = "[]";
      await rejectPrepared(
        "payload altered with original checksum",
        encoder.encode(JSON.stringify(alteredPayload)),
        known.hash,
      );
      const altered = JSON.parse(new win.TextDecoder().decode(goodBytes));
      altered.revision = 999;
      await rejectPrepared(
        "revision altered",
        encoder.encode(JSON.stringify(altered)),
        known.hash,
      );
      const { checksum: _checksum, ...unsigned } = altered;
      const forgedHash = sha256Hex(JSON.stringify(unsigned));
      altered.checksum = forgedHash;
      await rejectPrepared(
        "self-consistent unknown generation",
        encoder.encode(JSON.stringify(altered)),
        forgedHash,
      );
      await call("prepare", { revision: 2 });
      await call("prepare", { revision: 3 });
      await rejectPrepared("evicted generation", goodBytes.slice(), known.hash);
      const beforeReset = await call("prepare", { revision: 4 });
      await call("fixture", { papers: 1 });
      await rejectPrepared(
        "cache reset requires full validation",
        new Uint8Array(beforeReset.bytes),
        beforeReset.hash,
      );
      known.bytes = undefined;
      const selectedPapers = Services.env.get("CITATION_TRACKER_WORKER_PAPERS");
      const sizes = selectedPapers ? [Number(selectedPapers)] : [6, 30, 146];
      assert.isTrue(
        sizes.every((value) => [6, 30, 146].includes(value)),
        "Only bounded synthetic sizes are allowed",
      );
      for (const papers of sizes) {
        const baselineResident = memory.resident;
        const baselineResidentUnique = memory.residentUnique;
        const baselineHeapAllocated = memory.heapAllocated;
        const baselineGcHeap = memory.JSMainRuntimeGCHeap;
        let peakResident = baselineResident,
          peakResidentUnique = baselineResidentUnique,
          peakHeapAllocated = baselineHeapAllocated,
          peakGcHeap = baselineGcHeap,
          longestDelay = 0,
          previousTick = now();
        let phase = "fixture-build";
        const phasePeaks: Record<string, number> = {};
        const phaseHeapPeaks: Record<string, number> = {};
        const timer = win.setInterval(() => {
          const time = now();
          longestDelay = Math.max(longestDelay, time - previousTick - 10);
          previousTick = time;
          peakResident = Math.max(peakResident, memory.resident);
          peakResidentUnique = Math.max(
            peakResidentUnique,
            memory.residentUnique,
          );
          peakHeapAllocated = Math.max(peakHeapAllocated, memory.heapAllocated);
          peakGcHeap = Math.max(peakGcHeap, memory.JSMainRuntimeGCHeap);
          phasePeaks[phase] = Math.max(phasePeaks[phase] || 0, memory.resident);
          phaseHeapPeaks[phase] = Math.max(
            phaseHeapPeaks[phase] || 0,
            memory.heapAllocated,
          );
        }, 10);
        try {
          const initialized = await call("fixture", {
            papers,
            nativeHash: reuseVerified,
            rawReadback,
          });
          report.nativeDigest = initialized.nativeDigest;
          const payloadBytes = initialized.bytes.byteLength;
          // Drop the returned fixture buffer before measured cycles.
          initialized.bytes = undefined;
          if (generationLayout) {
            phase = "generation-commit";
            longestDelay = 0;
            previousTick = now();
            const prepareComponentsStart = now();
            const preparedResult = await call("prepareComponents");
            const prepareComponentsMs = now() - prepareComponentsStart;
            const prepared = Object.fromEntries(
              Object.keys(LOCAL_STATE_COMPONENT_FILES).map((key) => {
                const component = preparedResult.components[key];
                return [
                  key,
                  {
                    bytes: new Uint8Array(component.bytes),
                    sha256: component.sha256,
                  },
                ];
              }),
            ) as PreparedLocalStateComponents;
            const root = paths.join(
              profile.path,
              `citationtracker-layout-${papers}-${Date.now()}`,
            );
            const digestVerifier = {
              async verify(
                key: LocalStateComponentKey,
                bytes: Uint8Array<ArrayBuffer>,
                expected: { sha256: string },
              ) {
                await call(
                  "verifyComponentDigest",
                  { key, bytes: bytes.buffer, expectedHash: expected.sha256 },
                  [bytes.buffer],
                );
              },
            };
            const commitStart = now();
            await publishLocalStateGeneration(
              {
                root,
                generationId: "11111111-1111-4111-8111-111111111111",
                revision: 1,
                committedAt: "2026-09-06T00:00:00.000Z",
                parentGenerationId: null,
                migrationSourceHash: "a".repeat(64),
                components: prepared,
              },
              zoteroLocalStateGenerationIo,
              digestVerifier,
            );
            const commitMs = now() - commitStart;
            const totalSaveMs = now() - prepareComponentsStart;
            const saveMaximumTimerDelayMs = longestDelay;

            // Discard the synthetic source before measuring a restart-like load.
            await call("fixture", { papers: 1 });
            await new Promise<void>((resolve) =>
              memory.minimizeMemoryUsage({ run: resolve } as nsIRunnable),
            );
            await new Promise((resolve) => win.setTimeout(resolve, 50));
            const loadMemory = {
              baselineResident: memory.resident,
              baselineResidentUnique: memory.residentUnique,
              baselineHeapAllocated: memory.heapAllocated,
              peakResident: memory.resident,
              peakResidentUnique: memory.residentUnique,
              peakHeapAllocated: memory.heapAllocated,
              maximumTimerDelayMs: 0,
            };
            let loadPreviousTick = now();
            const loadTimer = win.setInterval(() => {
              const tick = now();
              loadMemory.maximumTimerDelayMs = Math.max(
                loadMemory.maximumTimerDelayMs,
                tick - loadPreviousTick - 10,
              );
              loadPreviousTick = tick;
              loadMemory.peakResident = Math.max(
                loadMemory.peakResident,
                memory.resident,
              );
              loadMemory.peakResidentUnique = Math.max(
                loadMemory.peakResidentUnique,
                memory.residentUnique,
              );
              loadMemory.peakHeapAllocated = Math.max(
                loadMemory.peakHeapAllocated,
                memory.heapAllocated,
              );
            }, 10);
            const loadStart = now();
            let loaded;
            try {
              await call("beginComponentLoad");
              loaded = await readLocalStateGenerationFromPointerFile(
                root,
                LOCAL_STATE_CURRENT_FILE,
                zoteroLocalStateGenerationIo,
                {
                  async verify(key, bytes, expected) {
                    await call(
                      "loadComponent",
                      {
                        key,
                        bytes: bytes.buffer,
                        expectedHash: expected.sha256,
                      },
                      [bytes.buffer],
                    );
                  },
                  async finish() {
                    await call("finishComponentLoad");
                  },
                },
              );
            } finally {
              win.clearInterval(loadTimer);
            }
            report.generationLayout = {
              papers,
              works: papers * 1000,
              payloadBytes,
              prepareComponentsMs,
              commitMs,
              totalSaveMs,
              saveMaximumTimerDelayMs,
              loadMs: now() - loadStart,
              loadedRevision: loaded?.manifest.revision,
              ...loadMemory,
            };
            continue;
          }
          phase = "initial-file";
          const main = paths.join(dir, "state.json");
          const previous = paths.join(dir, "state.previous.json");
          const warmup = await call("prepare", { revision: 1 });
          await io.write(main, new Uint8Array(warmup.bytes), {
            tmpPath: main + ".tmp",
            flush: true,
          });
          warmup.bytes = undefined;
          let lastHash = warmup.hash;
          if (attributionScope) {
            await new Promise<void>((resolve) =>
              memory.minimizeMemoryUsage({ run: resolve } as nsIRunnable),
            );
            await new Promise((resolve) => win.setTimeout(resolve, 50));
            const attribution = {
              scope: attributionScope,
              baselineResident: memory.resident,
              baselineResidentUnique: memory.residentUnique,
              baselineHeapAllocated: memory.heapAllocated,
              baselineGcHeap: memory.JSMainRuntimeGCHeap,
              peakResident: memory.resident,
              peakResidentUnique: memory.residentUnique,
              peakHeapAllocated: memory.heapAllocated,
              peakGcHeap: memory.JSMainRuntimeGCHeap,
              elapsedMs: 0,
              afterResident: 0,
              afterResidentUnique: 0,
              afterHeapAllocated: 0,
              afterGcHeap: 0,
            };
            const attributionTimer = win.setInterval(() => {
              attribution.peakResident = Math.max(
                attribution.peakResident,
                memory.resident,
              );
              attribution.peakResidentUnique = Math.max(
                attribution.peakResidentUnique,
                memory.residentUnique,
              );
              attribution.peakHeapAllocated = Math.max(
                attribution.peakHeapAllocated,
                memory.heapAllocated,
              );
              attribution.peakGcHeap = Math.max(
                attribution.peakGcHeap,
                memory.JSMainRuntimeGCHeap,
              );
            }, 10);
            const attributionStart = now();
            try {
              if (attributionScope.startsWith("payload-")) {
                await call("validatePayloadScope", {
                  scope: attributionScope.slice("payload-".length),
                });
              } else {
                const reload = await io.read(main);
                await call(
                  "verifyScope",
                  { bytes: reload.buffer, scope: attributionScope },
                  [reload.buffer],
                );
              }
              attribution.elapsedMs = now() - attributionStart;
              await new Promise((resolve) => win.setTimeout(resolve, 50));
              attribution.afterResident = memory.resident;
              attribution.afterResidentUnique = memory.residentUnique;
              attribution.afterHeapAllocated = memory.heapAllocated;
              attribution.afterGcHeap = memory.JSMainRuntimeGCHeap;
            } finally {
              win.clearInterval(attributionTimer);
            }
            report.memoryAttribution = attribution;
            continue;
          }
          const samples = [];
          for (let i = 0; i < 20; i++) {
            phase = "commit";
            longestDelay = 0;
            previousTick = now();
            const start = now();
            const prepared = await call("prepare", { revision: i + 2 });
            const prepareMs = now() - start;
            const priorBytes = await io.read(main);
            const prior = await call(
              reuseVerified ? "verifyPrepared" : "verify",
              { bytes: priorBytes.buffer, expectedHash: lastHash },
              [priorBytes.buffer],
            );
            assert.equal(prior.revision, i + 1);
            assert.equal(prior.hash, lastHash);
            // Independent flushed backup preserves the current main file.
            await io.write(previous, await io.read(main), {
              tmpPath: previous + ".tmp",
              flush: true,
            });
            const copied = await io.read(previous);
            assert.equal(
              (
                await call(
                  reuseVerified ? "verifyPrepared" : "verify",
                  { bytes: copied.buffer, expectedHash: lastHash },
                  [copied.buffer],
                )
              ).hash,
              prior.hash,
            );
            await io.write(main, new Uint8Array(prepared.bytes), {
              tmpPath: main + ".tmp",
              flush: true,
            });
            prepared.bytes = undefined;
            const readBack = await io.read(main);
            const verified = await call(
              reuseVerified ? "verifyPrepared" : "verify",
              { bytes: readBack.buffer, expectedHash: prepared.hash },
              [readBack.buffer],
            );
            assert.equal(verified.hash, prepared.hash);
            assert.equal(verified.revision, i + 2);
            lastHash = verified.hash;
            const totalMs = now() - start;
            const reloadStart = now();
            phase = "reload";
            const reload = await io.read(main);
            await call("verify", { bytes: reload.buffer }, [reload.buffer]);
            await new Promise((resolve) => win.setTimeout(resolve, 10));
            samples.push({
              prepareMs,
              totalMs,
              reloadMs: now() - reloadStart,
              maximumTimerDelayMs: longestDelay,
              resident: memory.resident,
            });
          }
          report.scenarios.push({
            papers,
            works: papers * 1000,
            payloadBytes,
            baselineResident,
            peakResident,
            baselineResidentUnique,
            peakResidentUnique,
            baselineHeapAllocated,
            peakHeapAllocated,
            baselineGcHeap,
            peakGcHeap,
            phasePeaks,
            phaseHeapPeaks,
            samples,
          });
          await io.writeUTF8(output, JSON.stringify(report, null, 2), {
            flush: true,
          });
        } finally {
          win.clearInterval(timer);
        }
      }
    } finally {
      worker.terminate();
      for (const request of pending.values()) {
        win.clearTimeout(request.timer);
        request.reject(new Error("Probe closed"));
      }
      pending.clear();
      await io.writeUTF8(output, JSON.stringify(report, null, 2), {
        flush: true,
      });
    }
  });
});

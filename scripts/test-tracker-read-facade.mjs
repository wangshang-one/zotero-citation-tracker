import { mkdir, writeFile, realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import { randomUUID } from "node:crypto";
import { build } from "esbuild";
import Mocha from "mocha";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--mcp-root"))
  throw new Error(
    "Usage: node scripts/test-tracker-read-facade.mjs [--mcp-root <repository>]",
  );
const suites = [
  "trackerReadFacade",
  "trackerReadAPI",
  "citationResultCache",
  "itemCitationState",
  "localStateValidation",
  "effectiveMonitoring",
];
const run = path.join(
  root,
  ".scaffold",
  "baselines",
  "tracker-read-" + randomUUID().replaceAll("-", ""),
);
await mkdir(run, { recursive: true });
let contents = suites
  .map(
    (name) =>
      "import " +
      JSON.stringify(path.join(root, "test", name + ".test.ts")) +
      ";",
  )
  .join("\n");
if (args.length) {
  const mcp = await realpath(path.resolve(args[1]));
  const contract = await realpath(
    path.join(mcp, "shared", "tracker-read-probe.sys.mts"),
  );
  contents += `
import strict from 'node:assert/strict';
import { TrackerFixtureReader, TrackerFixtureError } from ${JSON.stringify(contract)};
import { trackerReadFacadeFixture } from ${JSON.stringify(path.join(root, "test", "trackerReadFixture.ts"))};
describe('Tracker facade with the independent MCP generated-data contract', function () {
  it('pages real source-side code with explicit cache coverage and rejects revoked or stale continuation', async function () {
    const f = trackerReadFacadeFixture();
    f.put(f.cacheEntry());
    const stale = f.cacheEntry('ITEM0002'); stale.checkedAt = '2026-10-29T00:00:00.000Z'; f.put(stale, 'ITEM0002');
    f.put('{broken', 'ITEM0003');
    const mismatch = f.cacheEntry('OTHER001'); f.put(mismatch, 'ITEM0004');
    f.put(f.cacheEntry('ITEM0005'), 'ITEM0005');
    const read = f.inputs.cache.read;
    f.inputs.cache.read = async (name, options) => { if (name.includes('ITEM0005')) throw new Error('generated unavailable'); return read(name, options); };
    const source = f.create(); let allowed = true;
    const reader = new TrackerFixtureReader(source, () => { if (!allowed) throw new TrackerFixtureError('FORBIDDEN'); },
      { now: Date.now, schedule(callback, ms) { const timer = setTimeout(callback, ms); return () => clearTimeout(timer); } });
    const records = []; let continuation;
    do { const page = await reader.read({ limit: 2, ...(continuation ? { continuation } : {}) }, new AbortController().signal);
      records.push(...page.records); continuation = page.next; } while (continuation);
    strict.equal(records.length, 7); strict.equal(new Set(records.map(record => record.id)).size, 7);
    strict.deepEqual(records.map(record => record.metadata.availability), ['current','missing','stale','corrupt','mismatch','unavailable','not-requested']);
    const first = await reader.read({ limit: 2 }, new AbortController().signal), reads = f.calls.reads;
    allowed = false; await strict.rejects(reader.read({ limit: 2 }, new AbortController().signal), /FORBIDDEN/); strict.equal(f.calls.reads, reads);
    allowed = true; f.bumpCache(); await strict.rejects(reader.read({ limit: 2, continuation: first.next }, new AbortController().signal), /STATE_CHANGED/);
    strict.equal(f.calls.reads, reads); source.dispose();
  });
});`;
}
// Exercise the actual publication/snapshot factory and business monitoring
// producer with memory-only host ports. Never import/start product services.
contents += `
import memoryAssert from 'node:assert/strict';
import { trackerReadFacadeFixture as memoryFixture } from ${JSON.stringify(path.join(root, "test/trackerReadFixture.ts"))};
import { startTrackerReadRuntime as startMemoryRuntime } from ${JSON.stringify(path.join(root, "src/modules/trackerReadRuntime.ts"))};
import * as memoryMonitoring from ${JSON.stringify(path.join(root, "src/modules/effectiveMonitoring.ts"))};
describe('actual Tracker runtime factory with isolated memory ports', function () {
  it('publishes inertly, reads only installed memory and refuses a replacement storage runtime', async function () {
    const f = memoryFixture();
    const context = globalThis.__trackerMemoryRuntime = { epoch: 10, revision: 1, reads: 0, events: [], papers: [], collections: [],
      snapshot: { revision: 1, payload: { citationState: f.inputs.snapshot().citationState, monitoredPapers: 'generated-p1', monitoredCollections: 'generated-c0' } } };
    let stop;
    startMemoryRuntime(dispose => { stop = dispose; });
    memoryAssert.equal(context.reads, 0); memoryAssert.deepEqual(context.events, ['ready']);
    const api = addon.api.trackerRead;
    const originalAny = AbortSignal.any; AbortSignal.any = undefined;
    let result;
    try { result = await api.read({ kind: 'records', offset: 0, limit: 2 }, api.stamp(), new AbortController().signal, 4000, () => {}); }
    finally { AbortSignal.any = originalAny; }
    memoryAssert.equal(result.result.rows.length, 2); memoryAssert.equal(result.monitoring, 'unavailable');
    memoryAssert.ok(context.reads > 0); context.epoch++;
    memoryAssert.throws(() => api.stamp(), error => error.code === 'PROVIDER_UNAVAILABLE');
    stop(); memoryAssert.equal(addon.api.trackerRead, undefined); memoryAssert.equal(api.disposed, true);
    memoryAssert.deepEqual(context.events, ['ready', 'invalidating']);
  });
  it('peeks without scanning and never publishes stale membership under a changed configuration after hydration', async function () {
    const context = globalThis.__trackerMemoryRuntime, original = Zotero.Items; let businessReads = 0;
    const a = { id: 1, libraryID: 1, key: 'ITEM0000', isRegularItem: () => true, getCollections: () => [] };
    const b = { ...a, id: 2, key: 'ITEM0001' };
    Zotero.Items = { getByLibraryAndKey(_library, key) { businessReads++; return key === a.key ? a : b; } };
    const config = (revision, item) => { context.revision = revision; context.papers = [{ libraryID: 1, key: item.key }];
      context.snapshot.payload.monitoredPapers = 'generated-p' + revision; };
    try {
      memoryMonitoring.invalidateEffectiveMonitoringIndex(); config(1, a);
      memoryAssert.equal(memoryMonitoring.peekTrackerMonitoring().complete, false); memoryAssert.equal(businessReads, 0);
      memoryMonitoring.getEffectiveMonitoringSnapshot();
      memoryAssert.equal(memoryMonitoring.peekTrackerMonitoring().entries[0].item.key, a.key);
      const reads = businessReads; config(2, b);
      memoryAssert.equal(memoryMonitoring.peekTrackerMonitoring().complete, false); memoryAssert.equal(businessReads, reads);
      config(3, a); memoryMonitoring.getEffectiveMonitoringSnapshot();
      await memoryMonitoring.hydrateEffectiveMonitoredItems([a], async () => { config(4, b); await Promise.resolve(); });
      memoryAssert.equal(memoryMonitoring.peekTrackerMonitoring().complete, false);
      memoryMonitoring.getEffectiveMonitoringSnapshot();
      memoryAssert.equal(memoryMonitoring.peekTrackerMonitoring().entries[0].item.key, b.key);
      const warmReads = businessReads; memoryMonitoring.invalidateEffectiveMonitoringIndex();
      memoryAssert.equal(memoryMonitoring.peekTrackerMonitoring().complete, false); memoryAssert.equal(businessReads, warmReads);
    } finally { Zotero.Items = original; memoryMonitoring.invalidateEffectiveMonitoringIndex(); }
  });
});`;
// Existing cache regressions use injected memory stores. Poison all host I/O
// instead of loading a Zotero profile or silently providing filesystem access.
const banner = `globalThis.__trackerReadForbidden = []; const forbidden = () => { globalThis.__trackerReadForbidden.push('host-io'); throw new Error('Unexpected live host I/O'); }; const IOUtils = { exists: forbidden, readUTF8: forbidden, writeUTF8: forbidden, makeDirectory: forbidden }; const PathUtils = { join: forbidden, profileDir: 'unavailable' }; const Zotero = { logError() {}, Libraries: { get: () => ({ getDataLoaded: () => true }) } }; const addon = { api: {} }; const Services = { uuid: { generateUUID: () => '{00000000-0000-4000-8000-000000000001}' }, obs: { notifyObservers(_subject,_topic,kind) { globalThis.__trackerMemoryRuntime.events.push(kind); } } }; globalThis.fetch = forbidden;`;
const bundle = path.join(run, "tests.bundle.mjs");
await build({
  stdin: { contents, resolveDir: root, loader: "ts" },
  outfile: bundle,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  external: ["chai"],
  banner: { js: banner },
  plugins: [
    {
      name: "isolated-tracker-runtime-ports",
      setup(builder) {
        builder.onResolve(
          { filter: /^\.\/(?:monitoringState|localStateAccess)$/ },
          (args) => {
            if (
              !/[\\/](?:effectiveMonitoring|trackerReadRuntime)\.ts$/.test(
                args.importer,
              )
            )
              return;
            return { path: args.path, namespace: "tracker-memory-ports" };
          },
        );
        builder.onLoad(
          { filter: /.*/, namespace: "tracker-memory-ports" },
          (args) => ({
            contents:
              args.path === "./localStateAccess"
                ? "export const localStateRuntimeEpoch = () => globalThis.__trackerMemoryRuntime?.epoch ?? 0; export function readLocalStateSnapshot() { const context = globalThis.__trackerMemoryRuntime; if (context) context.reads++; return context?.snapshot; }"
                : "export const getMonitoringStateRevision = () => globalThis.__trackerMemoryRuntime.revision; export const getMonitoredPaperRefs = () => globalThis.__trackerMemoryRuntime.papers; export const getMonitoredCollectionRefs = () => globalThis.__trackerMemoryRuntime.collections;",
            loader: "js",
          }),
        );
      },
    },
  ],
});
const mocha = new Mocha({ reporter: "spec", timeout: 5000 });
mocha.addFile(bundle);
await mocha.loadFilesAsync();
await new Promise((resolve) => {
  const runner = mocha.run(async (failures) => {
    try {
      const forbidden = globalThis.__trackerReadForbidden;
      await writeFile(
        path.join(run, "result.json"),
        JSON.stringify(
          {
            ...runner.stats,
            forbiddenIO: forbidden.length,
            suites,
            crossRepository: Boolean(args.length),
            node: process.versions.node,
          },
          null,
          2,
        ),
      );
      process.exitCode = failures || forbidden.length ? 1 : 0;
      process.stdout.write("Evidence: " + run + "\n");
    } catch (error) {
      process.stderr.write(String(error));
      process.exitCode = 1;
    }
    resolve();
  });
});

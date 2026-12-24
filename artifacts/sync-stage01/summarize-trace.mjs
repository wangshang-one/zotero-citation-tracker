import { readFileSync } from "node:fs";
import process from "node:process";
import { log } from "node:console";

// Read only explicitly named debug exports. Output only structural diagnostics.
// Source device labels are file1/file2: no account, path or payload is emitted.
const paths = process.argv.slice(2);
if (!paths.length) {
  throw new Error(
    "Usage: node summarize-trace.mjs <debug.txt|debug.htm> [...]",
  );
}
const reports = paths.map((path, index) => {
  const raw = readFileSync(path, "utf8");
  // Browser-saved Zotero exports can wrap even JSON string values and place
  // several paragraphs on one physical line. Preserve record boundaries first.
  const paragraphs = [...raw.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
  const records = paragraphs.length
    ? paragraphs.map((match) => match[1])
    : raw.split(/(?=\[Citation Tracker sync\])/g);
  const decode = (record) =>
    record
      .replace(/<[^>]*>/g, "")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/\r?\n[ \t]*/g, "");
  const runs = new Map();
  const localMutations = [];
  const storage = [];
  let malformed = 0;
  for (const record of records) {
    const line = decode(record);
    const marker = "[Citation Tracker sync] ";
    const offset = line.indexOf(marker);
    if (offset < 0) continue;
    let event;
    try {
      const body = line.slice(offset + marker.length).trim();
      // Diagnostic records are flat structural objects. Ignore following
      // unrelated text in a plain-text export, without reading its contents.
      event = JSON.parse(body.match(/^\{[^}]*\}/)?.[0] ?? body);
    } catch {
      malformed++;
      continue;
    }
    if (event.phase === "local-mutation-committed") {
      localMutations.push({
        revision: event.revision,
        components: event.components,
        citationChange: event.citationChange,
        monitoringChange: event.monitoringChange,
      });
      continue;
    }
    if (typeof event.phase === "string" && event.phase.startsWith("storage-")) {
      storage.push({
        phase: event.phase,
        revision: event.revision,
        waitMs: event.waitMs,
        durationMs: event.durationMs,
      });
      continue;
    }
    if (typeof event.run !== "string") continue;
    let run = runs.get(event.run);
    if (!run) {
      run = { run: event.run, events: [] };
      runs.set(event.run, run);
    }
    const allowed = [
      "attempt",
      "phase",
      "elapsedMs",
      "durationMs",
      "succeeded",
      "trigger",
      "revision",
      "generation",
      "hash",
      "written",
      "kind",
      "chunkCount",
      "referencedChunkCount",
      "monitoredPaperCount",
      "citationPaperCount",
      "citationRecordCount",
      "chunkReferenceCount",
      "targetRecordCount",
      "chunkReadBatches",
      "snapshotCount",
      "payloadCodeUnits",
      "constructorMs",
      "postMessageMs",
      "roundTripMs",
      "computeMs",
      "changed",
    ];
    run.events.push(
      Object.fromEntries(
        allowed.filter((key) => key in event).map((key) => [key, event[key]]),
      ),
    );
  }
  return {
    source: `file${index + 1}`,
    malformed,
    localMutations,
    storage,
    runs: [...runs.values()],
  };
});
log(JSON.stringify(reports, null, 2));

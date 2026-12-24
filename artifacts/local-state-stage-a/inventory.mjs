// Read-only source inventory. Does not read a Zotero profile or .env.
import ts from "typescript";
import console from "node:console";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, relative } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const keys = new Set([
  "citationState",
  "citationCoverageState",
  "monitoredPapers",
  "monitoredCollections",
  "syncCanonicalState",
  "syncDocumentId",
  "syncLogicalClockState",
]);
const boundaries = new Set([
  "commitSyncStatePreferences",
  "applySyncImportPreviewV2",
  "currentSyncApplyStateTokenV2",
  "currentSyncApplyPreferencesV2",
  "initializeSyncLogicalClock",
  "observeSyncLogicalSequence",
  "nextSyncLogicalSequence",
  "currentSyncDocumentIdV2",
  "recoverCorruptedLocalStateFromCanonicalV2",
  "recordCitationCheck",
  "recordCitationChecks",
  "recordCitationCoverageSuccess",
  "recordCitationCoverageUnavailable",
  "markCitationRead",
  "markAllCitationsRead",
  "markAllUnreadCitationsRead",
  "setPaperMonitored",
  "setPapersMonitored",
  "setCollectionMonitored",
  "setCollectionsMonitored",
  "removeMonitoredPaperRef",
  "removeMonitoredCollectionRef",
  "removeMonitoredCollectionRefs",
]);
const files = [];
async function visitDir(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) await visitDir(path);
    else if (/\.(ts|js)$/.test(entry.name)) files.push(path);
  }
}
for (const dir of ["src", "addon", "typings"])
  await visitDir(resolve(root, dir));
const keyReferences = [],
  calls = [],
  adapters = [],
  sources = [];
for (const path of files.sort()) {
  const content = await readFile(path, "utf8");
  const file = relative(root, path).replaceAll("\\", "/");
  const ast = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
  const at = (node) => ({
    file,
    line: ast.getLineAndCharacterOfPosition(node.getStart(ast)).line + 1,
  });
  let included = false;
  function walk(node) {
    if (
      (ts.isStringLiteral(node) || ts.isIdentifier(node)) &&
      keys.has(node.text)
    ) {
      keyReferences.push({
        ...at(node),
        key: node.text,
        context: node.parent.getText(ast).slice(0, 300),
      });
      included = true;
    }
    if (ts.isCallExpression(node)) {
      const name = node.expression.getText(ast);
      if (
        boundaries.has(name) ||
        /^(getPref|setPref|clearPref)$/.test(name) ||
        /\.(read|write)$/.test(name)
      ) {
        calls.push({
          ...at(node),
          call: name,
          expression: node.getText(ast).slice(0, 500),
        });
      }
    }
    if (
      ts.isPropertyAssignment(node) &&
      /^(getPref|setPref|clearPref)$/.test(node.initializer.getText(ast))
    ) {
      adapters.push({ ...at(node), expression: node.getText(ast) });
    }
    ts.forEachChild(node, walk);
  }
  walk(ast);
  if (included)
    sources.push({
      file,
      sha256: createHash("sha256").update(content).digest("hex"),
    });
}
const result = {
  generatedAt: new Date().toISOString(),
  keys: [...keys],
  sources,
  keyReferences,
  calls,
  adapters,
  limits:
    "Syntax inventory, not a proof of complete data flow. Dynamic adapter calls and imported mutation callers require manual review.",
};
await writeFile(
  resolve(import.meta.dirname, "inventory.json"),
  JSON.stringify(result, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    sourceFilesWithKeys: sources.length,
    keyReferences: keyReferences.length,
    calls: calls.length,
    adapters: adapters.length,
  }),
);

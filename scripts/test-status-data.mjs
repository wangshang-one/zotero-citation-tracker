import { URL } from "node:url";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
function fixture() {
  const state = {
    monitored: true,
    diagnostic: undefined,
    status: undefined,
    availability: { kind: "available" },
    store: "current",
  };
  const exports = {};
  const modules = {
    "../../package.json": { config: { addonRef: "citation-tracker" } },
    "./citationCheckDiagnostics": {
      getCitationCheckDiagnostic: () => state.diagnostic,
    },
    "./citationState": { getCitationStatusForItem: () => state.status },
    "./trackerStoreAccess": {
      trackerPaperMonitored: () => state.monitored,

      trackerSummaryState: () => ({ availability: state.store }),
      registerUnreadView: (view) => view,
    },
    "../utils/locale": {
      getString: (id, options) => id + JSON.stringify(options?.args ?? {}),
      shownTime: (date) => `shown ${date}`,
    },
    "./citationCoverageState": {
      getCitationAvailability: () => state.availability,
      citationCoverageUnavailableMessage: (reason) => reason,
    },
    "./monitoringRefresh": {},
    "./citationPresentation": { citationStatusColors: () => "" },
  };
  const source = readFileSync(
    new URL("../src/modules/trackingColumn.ts", import.meta.url),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  vm.runInNewContext(outputText, {
    exports,
    require: (name) => {
      if (!(name in modules)) throw Error("Unexpected dependency " + name);
      return modules[name];
    },
  });
  const item = { isRegularItem: () => true, libraryID: 1, key: "ITEM0001" };
  return { state, item, read: () => exports.citationStatusData(item) };
}
test("hidden items precede running diagnostics", () => {
  const f = fixture();
  f.state.diagnostic = { lastStatus: "running" };
  f.state.monitored = false;
  assert.equal(f.read().kind, "hidden");
  f.state.monitored = true;
  f.item.isRegularItem = () => false;
  assert.equal(f.read().kind, "hidden");
});
test("running precedes unavailable, which precedes failure", () => {
  for (const kind of [
    "unsupported",
    "missing-doi",
    "invalid-doi",
    "not-found",
  ]) {
    const f = fixture();
    f.state.availability = { kind, reason: "coverage-reason" };
    f.state.diagnostic = { lastStatus: "running" };
    assert.equal(f.read().kind, "checking");
    f.state.diagnostic = { lastStatus: "failed" };
    assert.equal(f.read().kind, "unavailable");
    assert.equal(
      f.read().tooltip,
      kind === "not-found" ? "openalex-not-found" : "coverage-reason",
    );
  }
});
test("a store that cannot be read gives no value, but a running check shows", () => {
  const f = fixture();
  f.state.status = { unreadCount: 1 };
  f.state.store = "updating";
  assert.equal(f.read().kind, "unread");
  f.state.store = "unavailable";
  for (const kind of ["available", "missing-doi"]) {
    f.state.availability = { kind, reason: "coverage-reason" };
    assert.equal(f.read().kind, "store-unavailable");
  }
  f.state.diagnostic = { lastStatus: "running" };
  assert.equal(f.read().kind, "checking");
});
test("failure diagnostics precede unread and select actionable messages", () => {
  for (const error of [
    "authentication",
    "rate-limit",
    "network",
    "unexpected",
  ]) {
    const f = fixture();
    f.state.diagnostic = { lastStatus: "failed", lastErrorKind: error };
    f.state.status = { unreadCount: 100 };
    assert.equal(f.read().kind, "failed");
    assert.ok(
      f
        .read()
        .tooltip.includes(
          error === "unexpected" ? "failed-action" : "failed-" + error,
        ),
    );
  }
});
test("first check, count boundaries and current state preserve sorting", () => {
  const f = fixture();
  const pending = f.read();
  assert.equal(pending.kind, "not-checked");
  const unread = [];
  for (const n of [1, 99, 100]) {
    f.state.status = { unreadCount: n };
    const result = f.read();
    assert.equal(result.label, n === 100 ? "99+" : String(n));
    assert.ok(result.tooltip.includes(String(n)));
    unread.push(result);
  }
  assert.ok(unread[2].sortKey < unread[1].sortKey);
  assert.ok(unread[1].sortKey < unread[0].sortKey);
  f.state.status = { unreadCount: 0, lastCheckedAt: "2026-11-10T00:00:00Z" };
  assert.equal(f.read().kind, "current");
  assert.ok(unread[0].sortKey < pending.sortKey);
  assert.ok(pending.sortKey < f.read().sortKey);
});

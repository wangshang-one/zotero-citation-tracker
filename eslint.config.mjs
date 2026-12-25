// @ts-check Let TS check this config file

import zotero from "@zotero-plugin/eslint-config";

// Both stores of the plugin's state are in the code until the older one goes. What
// the modules read must come from the one in use, so they ask trackerStoreAccess.ts.

/** Nothing but types from the tracker store, except from the files named. */
const store = (...allowed) => ({
  group: [
    "**/trackerStore/*",
    ...allowed.map((name) => `!**/trackerStore/${name}`),
  ],
  allowTypeImports: true,
  message:
    "Use the functions of src/modules/trackerStoreAccess.ts. Only types come from the store itself.",
});
/** What reads the library and the monitoring set without asking which store is in use. */
const readers = {
  group: [
    "**/centerLibraryIndex",
    "**/citationLibrary",
    "**/effectiveMonitoring",
  ],
  importNames: [
    "CenterLibraryIndex",
    "LocalCitationLibraryIndexService",
    "buildLocalCitationLibraryIndex",
    "getEffectiveMonitoredItems",
    "getEffectiveMonitoringSnapshot",
    "getLocalCitationLibraryIndex",
    "isPaperEffectivelyMonitored",
    "paperMonitoringSource",
    "peekTrackerMonitoring",
    "zoteroItems",
  ],
  allowTypeImports: true,
  message:
    "Use its counterpart in src/modules/trackerStoreAccess.ts, such as trackerLibraryIndex or trackerMonitoringSnapshot.",
};
const loadsStore = {
  selector: "ImportExpression[source.value=/trackerStore\\u002F/]",
  message:
    "Only src/hooks.ts loads the store. Use the functions of src/modules/trackerStoreAccess.ts.",
};
const readsAllItems = {
  selector:
    "MemberExpression[object.property.name='Items'][property.name='getAll']",
  message:
    "Use trackerLibraryIndex of src/modules/trackerStoreAccess.ts instead of another scan of the library.",
};

/** A later entry for the same file replaces an earlier one. */
const imports = (files, ...patterns) => ({
  files: files.map((name) => `src/${name}.ts`),
  rules: {
    "@typescript-eslint/no-restricted-imports": ["error", { patterns }],
  },
});
const syntax = (files, ...restricted) => ({
  files: files.map((name) => `src/${name}.ts`),
  rules: { "no-restricted-syntax": ["error", ...restricted] },
});

export default zotero({
  overrides: [
    imports(["**/*"], store(), readers),
    imports(
      [
        "modules/automaticCheck",
        "modules/centerLibraryIndex",
        "modules/monitoringProjection",
        "modules/preferenceStorageStatistics",
        "modules/supabaseSyncTransactionV2",
        "modules/trackerStoreAccess",
      ],
      store(),
    ),
    imports(
      ["modules/preferenceTrackerSyncController"],
      store("question", "runtime", "syncSettings"),
      readers,
    ),
    imports(
      ["modules/localStateWorkerClient"],
      store("legacyImportContract"),
      readers,
    ),
    imports(
      ["workers/localStateWorker"],
      store("legacyComparison", "legacyConversion", "legacyImportContract"),
      readers,
    ),
    syntax(["**/*"], loadsStore, readsAllItems),
    syntax(["hooks"], readsAllItems),
    syntax(["modules/trackerStoreAccess"], loadsStore),
  ],
});

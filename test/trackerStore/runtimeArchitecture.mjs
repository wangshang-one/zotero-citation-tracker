import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { URL } from "node:url";
import ts from "typescript";

// T5: run from the checkout with node test/trackerStore/runtimeArchitecture.mjs.
// The storage implementation, its import worker and lifecycle entry are
// separate from runtime consumers. No AST inspection of bundled output.
const root = path.resolve("src");
const gateway = "modules/trackerStore/runtime.ts";
const access = "modules/trackerStoreAccess.ts";
const errors = [];
const exportedViews = new Map();

function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = path.join(directory, entry.name);
    return entry.isDirectory()
      ? files(name)
      : name.endsWith(".ts")
        ? [name]
        : [];
  });
}

function accessPath(node) {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return accessPath(node.expression);
  if (ts.isPropertyAccessExpression(node))
    return accessPath(node.expression) + "." + node.name.text;
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression)
  )
    return accessPath(node.expression) + "." + node.argumentExpression.text;
  return "";
}
const relative = (file) => path.relative(root, file).replaceAll("\\", "/");
const libraryReaders = new Set([
  "CenterLibraryIndex",
  "LocalCitationLibraryIndexService",
  "getLocalCitationLibraryIndex",
  "buildLocalCitationLibraryIndex",
  "zoteroItems",
  "getEffectiveMonitoringSnapshot",
  "getEffectiveMonitoredItems",
  "isPaperEffectivelyMonitored",
  "peekTrackerMonitoring",
  "paperMonitoringSource",
]);
const expectedViews = [
  "column",
  "collection-badges",
  "center-sidebar",
  "center-detail",
  "center-filter",
  "map",
  "latest-unread-menu",
  "read-api",
];

// Explicit ownership. A new file inside trackerStore is not automatically
// trusted, and a consumer of unread state must have an assigned coverage row.
const internals = new Set(
  [
    "boundedConnection",
    "changeLog",
    "contract",
    "database",
    "deviceMarker",
    "legacyComparison",
    "legacyConversion",
    "legacyImport",
    "legacyImportContract",
    "localTrackerStore",
    "mergeRecords",
    "openTrackerStore",
    "readStore",
    "recovery",
    "runtimeContract",
    "sqlMerge",
    "startupGate",
    "storeCopy",
    "storeEntries",
    "storeEnvironment",
    "validation",
    "workVersions",
  ].map((name) => `modules/trackerStore/${name}.ts`),
);
const viewOwners = new Map([
  ["column", "modules/trackingColumn.ts"],
  ["collection-badges", "modules/collectionTreeCitationBadges.ts"],
  ["center-sidebar", "modules/resultsDialog.ts"],
  ["center-detail", "modules/resultsDialog.ts"],
  ["center-filter", "modules/citationCenterView.ts"],
  ["map", "modules/mapPane.ts"],
  ["latest-unread-menu", "modules/citationUnreadActions.ts"],
  ["read-api", "modules/trackerReadStore.ts"],
]);
// Frozen, classified inventory of runtime exports. The compiler resolves aliases,
// star re-exports and anonymous default expressions before comparison.
const inventory = JSON.parse(
  readFileSync(
    new URL("./runtimeExportInventory.json", import.meta.url),
    "utf8",
  ),
);
const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(
  config.config,
  ts.sys,
  process.cwd(),
);
const program = ts.createProgram(parsed.fileNames, parsed.options);
const checker = program.getTypeChecker();
const actualExports = new Set();
for (const source of program.getSourceFiles()) {
  const name = relative(source.fileName);
  if (name.startsWith("../") || source.isDeclarationFile) continue;
  const module = checker.getSymbolAtLocation(source);
  if (!module) continue;
  for (const symbol of checker.getExportsOfModule(module)) {
    const target =
      symbol.flags & ts.SymbolFlags.Alias
        ? checker.getAliasedSymbol(symbol)
        : symbol;
    if (
      target.flags & ts.SymbolFlags.Value &&
      !checker.getTypeOnlyAliasDeclaration(symbol)
    )
      actualExports.add(name + ":" + symbol.getName());
  }
}
const expectedExports = new Set();
const classifications = new Set([
  "presentation consumer",
  "intermediate consumer",
  "data provider",
  "writer",
  "unrelated",
]);
for (const [name, groups] of Object.entries(inventory)) {
  for (const group of groups) {
    if (!classifications.has(group.classification))
      errors.push(
        "missing or invalid export classification: " +
          name +
          " " +
          group.exports.join(", "),
      );
    if (group.classification.endsWith("consumer") && !group.coverage)
      errors.push(
        "consumer has no test coverage reference: " +
          name +
          " " +
          group.exports.join(", "),
      );
    for (const symbol of group.exports) {
      const key = name + ":" + symbol;
      if (expectedExports.has(key))
        errors.push("duplicate export classification: " + key);
      expectedExports.add(key);
    }
  }
}
for (const key of actualExports)
  if (!expectedExports.has(key))
    errors.push("unclassified runtime export: " + key);
for (const key of expectedExports)
  if (!actualExports.has(key))
    errors.push("inventory names absent runtime export: " + key);

for (const file of files(root)) {
  const name = relative(file);
  const source = program.getSourceFile(file);
  assert(source, "missing TypeScript source: " + name);
  const implementation = internals.has(name) || name === gateway;
  const isGateway = name === gateway || name === access;
  const report = (node, message) =>
    errors.push(
      name +
        ":" +
        (source.getLineAndCharacterOfPosition(node.getStart()).line + 1) +
        " " +
        message,
    );

  // A legacy-only branch must use the store switch itself. Card provenance,
  // a missing gateway value and read-only mode do not disable store mode.
  function legacyOnly(node) {
    for (
      let child = node, parent = child.parent;
      parent;
      child = parent, parent = parent.parent
    ) {
      if (!ts.isIfStatement(parent) && !ts.isConditionalExpression(parent))
        continue;
      const condition = parent.expression ?? parent.condition;
      const negated =
        ts.isPrefixUnaryExpression(condition) &&
        condition.operator === ts.SyntaxKind.ExclamationToken;
      const call = negated ? condition.operand : condition;
      if (
        !ts.isCallExpression(call) ||
        symbolOf(call.expression)?.getName() !== "trackerStoreEnabled"
      )
        continue;
      const legacyBranch = ts.isIfStatement(parent)
        ? negated
          ? parent.thenStatement
          : parent.elseStatement
        : negated
          ? parent.whenTrue
          : parent.whenFalse;
      if (child === legacyBranch) return true;
    }
    return false;
  }

  function symbolOf(node) {
    const symbol = checker.getSymbolAtLocation(node);
    return symbol && symbol.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol)
      : symbol;
  }

  function inspectImport(node, specifier, names, typeOnly) {
    if (typeOnly || !specifier.startsWith(".")) return;
    const target = relative(
      path.resolve(path.dirname(file), specifier),
    ).replace(/\.ts$/, "");
    if (target.startsWith("modules/trackerStore/") && !implementation) {
      // Lifecycle may load the gateway; contract error classes and the
      // read-only import worker's conversion code are not store method access.
      const allowed =
        ((name === "hooks.ts" || name === access) &&
          target === gateway.replace(/\.ts$/, "")) ||
        ((target.endsWith("/contract") ||
          target.endsWith("/legacyImportContract")) &&
          names.every((symbol) => symbol.endsWith("Error"))) ||
        (name === "workers/localStateWorker.ts" &&
          /\/(legacyConversion|legacyComparison)$/.test(target));
      if (!allowed)
        report(node, "runtime store access outside the gateway: " + specifier);
    }
    if (
      !isGateway &&
      !implementation &&
      /\/(citationLibrary|centerLibraryIndex|effectiveMonitoring)$/.test(target)
    ) {
      if (
        names.some((symbol) => symbol === "*" || libraryReaders.has(symbol))
      ) {
        // Index producer/management modules may implement the index; views
        // must obtain its established result through the gateway.
        const indexImplementation = [
          "modules/centerLibraryIndex.ts",
          "modules/effectiveMonitoring.ts",
          "modules/effectiveMonitoringObservation.ts",
          "modules/monitoringProjection.ts",
          "modules/automaticCheck.ts",
          "modules/supabaseSyncTransactionV2.ts",
          "modules/preferenceStorageStatistics.ts",
        ].includes(name);
        if (!indexImplementation)
          report(node, "direct library-index read: " + names.join(", "));
      }
    }
  }

  function walk(node) {
    if (
      !isGateway &&
      !implementation &&
      (ts.isIdentifier(node) ||
        (ts.isStringLiteralLike(node) &&
          ts.isElementAccessExpression(node.parent))) &&
      !ts.isImportSpecifier(node.parent) &&
      !ts.isExportSpecifier(node.parent)
    ) {
      const symbol = symbolOf(node);
      const declarations = symbol?.declarations ?? [];
      const reader = symbol?.getName();
      for (const declaration of declarations) {
        const owner = relative(declaration.getSourceFile().fileName);
        if (owner === name || legacyOnly(node)) continue;
        if (owner === access && reader === "trackerCitationLibraryIndex")
          report(node, "T5 legacy library index reachable in store mode");
        // Resolve uses through aliases, barrels, and namespace imports as
        // well as checking imports from the two index implementations.
        if (owner === "modules/citationLibrary.ts" && reader === "zoteroItems")
          report(node, "T5 Zotero item-index helper reachable in store mode");
        if (
          (owner === "modules/centerLibraryIndex.ts" ||
            owner === "modules/citationLibrary.ts") &&
          libraryReaders.has(reader) &&
          reader !== "zoteroItems" &&
          name !== "modules/centerLibraryIndex.ts"
        )
          report(
            node,
            "T5 Center library-index reader reachable in store mode",
          );
      }
    }
    if (
      !isGateway &&
      !implementation &&
      (ts.isPropertyAccessExpression(node) ||
        ts.isElementAccessExpression(node)) &&
      accessPath(node) === "Zotero.Items.getAll" &&
      !legacyOnly(node)
    ) {
      report(node, "T5 direct Zotero item index scan outside the gateway");
    }
    if (!isGateway && !implementation && ts.isCallExpression(node)) {
      const callee = node.expression;
      const member = ts.isPropertyAccessExpression(callee)
        ? callee.name
        : ts.isElementAccessExpression(callee)
          ? callee.argumentExpression
          : undefined;
      if (member) {
        const declarations = symbolOf(member)?.declarations ?? [];
        if (
          declarations.some(
            (declaration) =>
              relative(declaration.getSourceFile().fileName) ===
                "modules/trackerStore/contract.ts" &&
              ts.isInterfaceDeclaration(declaration.parent) &&
              declaration.parent.name.text === "TrackerStore",
          )
        )
          report(node, "T5 raw TrackerStore method read outside the gateway");
      }
    }
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const names =
        bindings && ts.isNamedImports(bindings)
          ? bindings.elements
              .filter((element) => !element.isTypeOnly)
              .map((element) => (element.propertyName ?? element.name).text)
          : ["*"];
      if (!bindings || names.length)
        inspectImport(
          node,
          node.moduleSpecifier.text,
          names,
          clause?.isTypeOnly,
        );
    }
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const names =
        node.exportClause && ts.isNamedExports(node.exportClause)
          ? node.exportClause.elements
              .filter((element) => !element.isTypeOnly)
              .map((element) => (element.propertyName ?? element.name).text)
          : ["*"];
      if (names.length)
        inspectImport(node, node.moduleSpecifier.text, names, node.isTypeOnly);
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      const argument = node.arguments[0];
      if (argument && ts.isStringLiteral(argument))
        inspectImport(node, argument.text, ["*"], false);
    }
    // Each view exports its real registration. Registry completeness must
    // come from production registrations, not a second hand-maintained list.
    if (
      ts.isVariableStatement(node) &&
      node.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
      )
    ) {
      for (const declaration of node.declarationList.declarations) {
        const call = declaration.initializer;
        if (
          !call ||
          !ts.isCallExpression(call) ||
          call.expression.getText(source) !== "registerUnreadView"
        )
          continue;
        const descriptor = call.arguments[0];
        const id =
          descriptor &&
          ts.isObjectLiteralExpression(descriptor) &&
          descriptor.properties.find(
            (property) =>
              ts.isPropertyAssignment(property) &&
              property.name.getText(source) === "id",
          );
        if (
          !id ||
          !ts.isPropertyAssignment(id) ||
          !ts.isStringLiteral(id.initializer)
        ) {
          report(declaration, "unread view registration needs a literal id");
          continue;
        }
        if (exportedViews.has(id.initializer.text))
          report(declaration, "duplicate unread view " + id.initializer.text);
        exportedViews.set(id.initializer.text, name);
        if (viewOwners.get(id.initializer.text) !== name)
          report(
            declaration,
            "registration is not in the actual consumer: " +
              id.initializer.text,
          );
      }
    }
    if (
      name === "modules/trackerStore/contract.ts" &&
      ts.isInterfaceDeclaration(node) &&
      node.name.text === "TrackerStore"
    ) {
      for (const member of node.members) {
        if (member.name?.getText(source) === "onCommitted")
          report(
            member,
            "R2 removes affected-path publication from the store contract",
          );
      }
    }
    ts.forEachChild(node, walk);
  }
  walk(source);
}

for (const id of expectedViews) {
  if (!exportedViews.has(id))
    errors.push("missing exported unread view: " + id);
}
// This also fails when a new production registration is added without a
// coverage row. T1 checks the runtime registry against the same manifest.
for (const id of exportedViews.keys()) {
  if (!expectedViews.includes(id))
    errors.push("missing T1 coverage row: " + id);
}
assert.deepEqual(
  errors,
  [],
  "T5 runtime architecture departures:\n" + errors.join("\n"),
);

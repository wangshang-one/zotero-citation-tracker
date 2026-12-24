// Structural checks only; behaviour and acceptance claims still need review.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import console from "node:console";
import process from "node:process";
import { parsers } from "prettier/plugins/markdown";

const HANDOFF = "CODEX_HANDOFF.md";
const HANDOFF_MAX_LINES = 1200;
const NOTICE_WITHIN_LINES = 12;
const INDEX = "doc/README.md";
const CATEGORIES = new Set([
  "Rules that bind the next change",
  "Operational guides",
  "Designs the code implements today",
  "Test checklists and audits",
  "Plans and deferred proposals",
  "Frozen records",
]);

function* walk(node) {
  yield node;
  for (const child of node.children ?? []) yield* walk(child);
}

function plainText(node) {
  if (node.type === "html") return "";
  return (
    node.value ?? node.alt ?? (node.children ?? []).map(plainText).join("")
  );
}

function headings(ast) {
  const ids = new Set();
  for (const node of walk(ast)) {
    if (node.type !== "heading") continue;
    // Preserve Chinese, accents and underscores; strip punctuation/symbols.
    // Inline Markdown has already been parsed to its rendered text.
    const base = plainText(node)
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, "")
      .replace(/[\uFE0E\uFE0F]/g, "")
      .replace(/ /g, "-");
    let id = base;
    let suffix = 0;
    while (ids.has(id)) id = `${base}-${++suffix}`;
    ids.add(id);
  }
  return ids;
}

function referenceID(value) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function links(ast, definitionsFrom = ast) {
  const definitions = new Map();
  for (const node of walk(definitionsFrom)) {
    if (node.type === "definition") {
      const id = referenceID(node.identifier);
      if (!definitions.has(id)) definitions.set(id, node.url);
    }
  }
  const found = [];
  for (const node of walk(ast)) {
    let url;
    if (node.type === "link" || node.type === "image") url = node.url;
    if (node.type === "linkReference" || node.type === "imageReference") {
      url = definitions.get(referenceID(node.identifier));
    }
    if (url !== undefined) {
      found.push({ url, line: node.position?.start.line ?? 1 });
    }
  }
  return found;
}

function localTarget(root, source, url) {
  if (/^[a-z][a-z\d+.-]*:/i.test(url) || url.startsWith("//")) return null;
  const hash = url.indexOf("#");
  const pathname = (hash < 0 ? url : url.slice(0, hash)).split("?")[0];
  const fragment = hash < 0 ? "" : decodeURIComponent(url.slice(hash + 1));
  const decoded = decodeURIComponent(pathname);
  const filename = !decoded
    ? path.resolve(root, source)
    : decoded.startsWith("/")
      ? path.resolve(root, "." + decoded)
      : path.resolve(root, path.dirname(source), decoded);
  const relative = path.relative(root, filename);
  if (
    relative === ".." ||
    relative.startsWith(".." + path.sep) ||
    path.isAbsolute(relative)
  ) {
    throw new Error("local link escapes the repository");
  }
  return { filename, relative: relative.split(path.sep).join("/"), fragment };
}

export async function checkDocumentation(root = process.cwd()) {
  root = path.resolve(root);
  const failures = [];
  const parsed = new Map();
  async function document(name) {
    if (!parsed.has(name)) {
      const content = readFileSync(path.resolve(root, name), "utf8");
      // Reuse the existing formatting dependency rather than parsing Markdown
      // with regexes that mistake fenced examples for headings or links.
      parsed.set(name, { content, ast: await parsers.markdown.parse(content) });
    }
    return parsed.get(name);
  }
  const index = await document(INDEX);
  function markdownFiles(directory) {
    return readdirSync(path.join(root, directory), {
      withFileTypes: true,
    }).flatMap((entry) => {
      const name = directory + "/" + entry.name;
      return entry.isDirectory()
        ? markdownFiles(name)
        : entry.isFile() && name.endsWith(".md")
          ? [name]
          : [];
    });
  }
  const docs = markdownFiles("doc")
    .filter((name) => name !== INDEX)
    .sort();
  const classifications = new Map();
  let category = "";
  for (const node of index.ast.children) {
    if (node.type === "heading" && node.depth <= 2) {
      category = node.depth === 2 ? plainText(node) : "";
    }
    if (node.type !== "table") continue;
    for (const row of node.children.slice(1)) {
      for (const link of links(row.children[0], index.ast)) {
        try {
          const target = localTarget(root, INDEX, link.url);
          if (!target || !docs.includes(target.relative)) {
            failures.push(
              `${INDEX}:${link.line}: classification must link to an existing doc/**/*.md document.`,
            );
            continue;
          }
          if (!CATEGORIES.has(category)) {
            failures.push(
              `${INDEX}:${link.line}: unknown classification section '${category}'.`,
            );
            continue;
          }
          const entries = classifications.get(target.relative) ?? [];
          entries.push(category);
          classifications.set(target.relative, entries);
        } catch (error) {
          failures.push(`${INDEX}:${link.line}: ${error.message}`);
        }
      }
    }
  }
  for (const name of docs) {
    const entries = classifications.get(name) ?? [];
    if (entries.length !== 1) {
      failures.push(
        `${name}: expected exactly one classification table entry; found ${entries.length}${entries.length ? ` (${entries.join(", ")})` : ""}.`,
      );
    }
  }
  const frozen = new Set(
    [...classifications]
      .filter(([, entries]) => entries.includes("Frozen records"))
      .map(([name]) => name),
  );
  if (!frozen.size)
    failures.push(
      `${INDEX}: Frozen records must classify at least one historical document.`,
    );

  const roots = readdirSync(root).filter((name) => name.endsWith(".md"));
  let linkCount = 0;
  for (const name of [
    ...roots,
    INDEX,
    ...docs,
    ...["artifacts/README.md", "assets/README.md"].filter((name) =>
      existsSync(path.join(root, name)),
    ),
  ]) {
    const { ast } = await document(name);
    let checkedAst = ast;
    if (frozen.has(name)) {
      // Frozen bodies can refer to removed artifacts. Validate the opening
      // notice, not the historical body, and never rewrite evidence to pass.
      const notices = ast.children.filter(
        (node) =>
          node.type === "blockquote" &&
          node.position.start.line <= NOTICE_WITHIN_LINES,
      );
      if (!notices.length)
        failures.push(
          `${name}: historical record needs an opening blockquote within ${NOTICE_WITHIN_LINES} lines.`,
        );
      checkedAst = { type: "root", children: notices };
    } else {
      const titles = ast.children.filter(
        (node) => node.type === "heading" && node.depth === 1,
      );
      if (titles.length !== 1)
        failures.push(
          `${name}: expected one top-level H1 title; found ${titles.length}.`,
        );
    }
    for (const link of links(checkedAst, ast)) {
      const location = `${name}:${link.line}`;
      try {
        const target = localTarget(root, name, link.url);
        if (!target) continue;
        linkCount++;
        if (!existsSync(target.filename)) {
          failures.push(`${location}: missing local target '${link.url}'.`);
        } else if (
          target.fragment &&
          /\.md$/i.test(target.filename) &&
          statSync(target.filename).isFile()
        ) {
          const dest = await document(target.relative);
          if (!headings(dest.ast).has(target.fragment))
            failures.push(
              `${location}: missing heading '#${target.fragment}' in ${target.relative}.`,
            );
        }
      } catch (error) {
        failures.push(
          `${location}: invalid local link '${link.url}': ${error.message}`,
        );
      }
    }
  }
  const handoff = await document(HANDOFF);
  const handoffLines = handoff.content.split("\n").length;
  if (handoffLines > HANDOFF_MAX_LINES)
    failures.push(
      `${HANDOFF}: ${handoffLines} lines exceeds ${HANDOFF_MAX_LINES}; move historical narrative to the archive.`,
    );
  return {
    failures,
    documents: docs.length,
    records: frozen.size,
    linkCount,
    handoffLines,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  const result = await checkDocumentation();
  if (result.failures.length) {
    console.error("Documentation rules failed:");
    for (const failure of result.failures) console.error("  - " + failure);
    console.error("Rules: doc/DOCUMENTATION_RULES.md");
    process.exitCode = 1;
  } else {
    console.log(
      `Documentation rules pass: ${result.documents} uniquely classified documents, ${result.records} historical notices, ${result.linkCount} local links, ${HANDOFF} is ${result.handoffLines} lines.`,
    );
  }
}

import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { checkDocumentation } from "./check-docs.mjs";

const currentRow = "| [Current](CURRENT.md) | Current design |";
const index = `# Index

## Designs the code implements today

| Document | Scope |
| --- | --- |
${currentRow}

## Frozen records

| Document | Scope |
| --- | --- |
| [Old](OLD.md) | Historical record |
`;

async function inspect(overrides = {}) {
  const parent = path.resolve(tmpdir());
  const root = mkdtempSync(path.join(parent, "citation-doc-check-"));
  try {
    const files = {
      "README.md": "# Project\n\n[Design](doc/CURRENT.md)\n",
      "CODEX_HANDOFF.md": "# Handoff\n",
      "doc/README.md": index,
      "doc/CURRENT.md": "# Current\n\n## Details\n",
      "doc/OLD.md": "# Old\n\n> Historical record. [Current](CURRENT.md).\n",
      ...overrides,
    };
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(root, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    return await checkDocumentation(root);
  } finally {
    // Only remove the exact temporary fixture created above, never its parent.
    assert.equal(path.dirname(root), parent);
    assert.ok(path.basename(root).startsWith("citation-doc-check-"));
    rmSync(root, { recursive: true, force: true });
  }
}

test("valid classified documents pass", async () => {
  const result = await inspect();
  assert.deepEqual(result.failures, []);
  assert.equal(result.documents, 2);
  assert.equal(result.records, 1);
});

test("classifications count table entries, not prose mentions", async () => {
  const result = await inspect({
    "doc/README.md":
      index.replace(currentRow, "") + "\n[Current](CURRENT.md)\n",
  });
  assert.ok(
    result.failures.some(
      (s) =>
        s.includes("CURRENT.md: expected exactly one") && s.includes("found 0"),
    ),
  );
});

test("task routes do not duplicate guide classification and their links are checked", async () => {
  const routed = index
    .replace("Designs the code implements today", "Operational guides")
    .replace(
      "# Index",
      "# Index\n\n## Find documents by task\n\n- Configure: [Current](CURRENT.md#details).",
    );
  assert.deepEqual((await inspect({ "doc/README.md": routed })).failures, []);
  const broken = await inspect({
    "doc/README.md": routed.replace("CURRENT.md#details", "CURRENT.md#missing"),
  });
  assert.ok(
    broken.failures.some((s) => s.includes("missing heading '#missing'")),
  );
  const duplicate = await inspect({
    "doc/README.md":
      routed +
      "\n## Designs the code implements today\n\n| Document | Scope |\n| --- | --- |\n" +
      currentRow,
  });
  assert.ok(duplicate.failures.some((s) => s.includes("found 2")));
});

test("duplicate classifications fail within or across categories", async () => {
  for (const extra of [
    currentRow,
    "## Plans and deferred proposals\n\n| Document | Scope |\n| --- | --- |\n" +
      currentRow,
  ]) {
    const result = await inspect({
      "doc/README.md": index.replace(currentRow, currentRow + "\n" + extra),
    });
    assert.ok(
      result.failures.some(
        (s) =>
          s.includes("CURRENT.md: expected exactly one") &&
          s.includes("found 2"),
      ),
    );
  }
});

test("classification stops at the next heading and rejects unknown categories", async () => {
  const result = await inspect({
    "doc/README.md": index.replace(
      "Designs the code implements today",
      "Unrecognized section",
    ),
  });
  assert.ok(
    result.failures.some((s) => s.includes("unknown classification section")),
  );
  assert.equal(result.records, 1);
});

test("missing indexed file produces a diagnostic, not a read exception", async () => {
  const result = await inspect({
    "doc/README.md": index.replace("CURRENT.md", "MISSING.md"),
  });
  assert.ok(
    result.failures.some((s) =>
      s.includes("missing local target 'MISSING.md'"),
    ),
  );
});

test("code and comments do not create links or H1 titles; Setext titles count", async () => {
  const result = await inspect({
    "doc/CURRENT.md":
      "Current\n=======\n\n```md\n# Example\n[broken](missing.md)\n```\n\n`[example](missing.md)`\n\n<!-- [example](missing.md) -->\n",
  });
  assert.deepEqual(result.failures, []);
});

test("missing and duplicate current titles fail without rewriting history", async () => {
  for (const content of ["## No title\n", "# One\n\n# Two\n"]) {
    const result = await inspect({ "doc/CURRENT.md": content });
    assert.ok(
      result.failures.some((s) =>
        s.includes("CURRENT.md: expected one top-level H1"),
      ),
    );
  }
  const historical = await inspect({
    "doc/OLD.md":
      "# Old\n\n> Historical record.\n\n# Another old title\n\n[Deleted evidence](deleted.md)\n",
  });
  assert.deepEqual(historical.failures, []);
});

test("historical notices must be real opening blockquotes and have working links", async () => {
  const missing = await inspect({
    "doc/OLD.md": "# Old\n\n```\n> example\n```\n",
  });
  assert.ok(
    missing.failures.some((s) =>
      s.includes("historical record needs an opening blockquote"),
    ),
  );
  const broken = await inspect({
    "doc/OLD.md": "# Old\n\n> See [current](missing.md).\n",
  });
  assert.ok(
    broken.failures.some((s) => s.includes("OLD.md:3: missing local target")),
  );
});

test("Chinese, formatted, encoded and collision-suffixed headings resolve", async () => {
  const result = await inspect({
    "doc/CURRENT.md":
      "# Current\n\n## 中文 标题\n\n## **Read** `state_key`\n\n## Repeat\n\n## Repeat-1\n\n## Repeat\n\n[中文](#%E4%B8%AD%E6%96%87-%E6%A0%87%E9%A2%98)\n[formatted](#read-state_key)\n[collision](#repeat-2)\n",
  });
  assert.deepEqual(result.failures, []);
});

test("reference links, escaped paths, images and repository-root paths resolve", async () => {
  const result = await inspect({
    "doc/CURRENT.md":
      '# Current\n\n[one][REF]\n[two](../assets/a%20%28b%29.txt)\n![image](/assets/image.svg)\n\n[ref]: <../assets/a (b).txt> "Title"\n',
    "assets/a (b).txt": "fixture",
    "assets/image.svg": "<svg/>",
  });
  assert.deepEqual(result.failures, []);
});

test("missing anchors, targets, invalid escapes and repository escapes fail", async () => {
  const result = await inspect({
    "doc/CURRENT.md":
      "# Current\n\n[heading](#absent)\n![image](missing.png)\n[bad](%zz.md)\n[outside](../../outside.md)\n",
  });
  assert.ok(
    result.failures.some((s) => s.includes("missing heading '#absent'")),
  );
  assert.ok(
    result.failures.some((s) =>
      s.includes("missing local target 'missing.png'"),
    ),
  );
  assert.ok(
    result.failures.some((s) => s.includes("invalid local link '%zz.md'")),
  );
  assert.ok(result.failures.some((s) => s.includes("escapes the repository")));
});

test("external URLs are not fetched and non-Markdown fragments are not headings", async () => {
  const result = await inspect({
    "doc/CURRENT.md":
      "# Current\n\n[web](https://example.invalid/missing#absent)\n[mail](mailto:nobody@example.invalid)\n[web](//example.invalid)\n[source](../src/code.ts#L99)\n",
    "src/code.ts": "// fixture",
  });
  assert.deepEqual(result.failures, []);
});

test("handoff length remains bounded", async () => {
  const result = await inspect({
    "CODEX_HANDOFF.md": "# Handoff\n" + "line\n".repeat(1200),
  });
  assert.ok(result.failures.some((s) => s.includes("exceeds 1200")));
});

test("nested documents require unique full-path classifications and valid relative links", async () => {
  const extra = "| [Nested](design/CURRENT.md) | Nested |";
  const files = {
    "doc/README.md": index.replace(currentRow, currentRow + "\n" + extra),
    "doc/design/CURRENT.md": "# Nested\n\n[Root](../CURRENT.md#details)\n",
  };
  assert.deepEqual((await inspect(files)).failures, []);
  assert.ok(
    (await inspect({ ...files, "doc/README.md": index })).failures.some((s) =>
      s.includes("doc/design/CURRENT.md: expected exactly one"),
    ),
  );
  assert.ok(
    (
      await inspect({
        ...files,
        "doc/README.md": index.replace(
          currentRow,
          currentRow + "\n" + extra + "\n" + extra,
        ),
      })
    ).failures.some((s) => s.includes("found 2")),
  );
  assert.ok(
    (
      await inspect({
        ...files,
        "doc/design/CURRENT.md": "# Nested\n\n[Bad](../../missing.md)",
      })
    ).failures.some((s) => s.includes("missing local target")),
  );
  assert.ok(
    (
      await inspect({
        ...files,
        "doc/design/CURRENT.md": "# Nested\n\n[Bad](../../../outside.md)",
      })
    ).failures.some((s) => s.includes("escapes the repository")),
  );
});
test("maintained artifact and artwork indexes have checked links", async () => {
  assert.ok(
    (
      await inspect({
        "artifacts/README.md": "# Evidence\n\n[Missing](lost.md)",
      })
    ).failures.some((s) => s.includes("missing local target")),
  );
  assert.deepEqual(
    (
      await inspect({
        "assets/README.md": "# Artwork\n\n[Project](../README.md)",
      })
    ).failures,
    [],
  );
});

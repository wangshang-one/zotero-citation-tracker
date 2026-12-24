import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  checkRecords,
  git,
  recordErrors,
  releaseErrors,
  versionErrors,
} from "./check-records.mjs";

const oldLog =
  "# Changelog\n\n## Unreleased\n\n- Previous change.\n\nValidation: Previous checks; native tests not run.\n";
const newLog = oldLog
  .replace("Previous change.", "Previous change.\n- Repair record enforcement.")
  .replace(
    "Previous checks; native tests not run.",
    "New record regressions passed; native tests not run.",
  );
const released =
  "# Changelog\n\n## 0.18.2 - 2026-09-19\n\n- Repair record enforcement.\n\nValidation: Fixtures passed; native tests not run.\n";
const reason =
  "chore: format fixtures\n\nRecord-Reason: Fixture formatting only; no behavior or evidence changes.\n";
const input = {
  files: ["src/example.ts"],
  beforeChangelog: oldLog,
  afterChangelog: oldLog,
  version: "0.18.2",
  messages: ["fix: repair records"],
};

test("code without a changed record fails; Markdown-only correction passes", async () => {
  assert.equal((await recordErrors(input)).length, 1);
  assert.deepEqual(await recordErrors({ ...input, files: ["README.md"] }), []);
});
test("changed notes require validation and ignore whitespace-only edits", async () => {
  assert.deepEqual(
    await recordErrors({ ...input, afterChangelog: newLog }),
    [],
  );
  assert.equal(
    (
      await recordErrors({
        ...input,
        afterChangelog: newLog.replace(/Validation:.*/, ""),
      })
    ).length,
    1,
  );
  assert.equal(
    (
      await recordErrors({
        ...input,
        afterChangelog: oldLog.replace("Previous change", "Previous  change"),
      })
    ).length,
    1,
  );
});
test("maintenance exceptions are explicit and unavailable to features or fixes", async () => {
  assert.deepEqual(await recordErrors({ ...input, messages: [reason] }), []);
  for (const message of [
    reason.replace("chore:", "fix:"),
    reason.replace("chore:", "feat(ui)!:"),
    "chore: tweak\n\nRecord-Reason: TODO",
    reason + reason,
    reason + "\nRecord-Reason: short",
  ]) {
    assert.equal(
      (await recordErrors({ ...input, messages: [message] })).length,
      1,
    );
  }
  assert.equal(
    (
      await recordErrors({
        ...input,
        messages: [reason, "chore: undocumented change"],
      })
    ).length,
    1,
  );
});
test("release records need one valid date, notes and validation", async () => {
  assert.deepEqual(await releaseErrors(released, "0.18.2"), []);
  for (const content of [
    released.replace("2026-09-19", "2026-02-30"),
    released.replace("2026-09-19", "2026-99-99"),
    released + released,
    released.replace(/- Repair.*\n/, ""),
    released.replace(/Validation:.*/, ""),
    released.replace("Fixtures passed", "TODO"),
  ]) {
    assert.ok((await releaseErrors(content, "0.18.2")).length);
  }
});
test("release preparation cannot rely on Unreleased or unrelated history edits", async () => {
  const releaseInput = {
    ...input,
    messages: ["release: prepare 0.18.2"],
    releasePreparation: true,
  };
  assert.deepEqual(
    await recordErrors({ ...releaseInput, afterChangelog: released }),
    [],
  );
  assert.ok(
    (await recordErrors({ ...releaseInput, afterChangelog: newLog })).length,
  );
  assert.ok(
    (
      await recordErrors({
        ...releaseInput,
        beforeChangelog: released,
        afterChangelog: released + "\n## Older\n\n- Edited history.\n",
      })
    ).length,
  );
});
test("versions stay aligned and change only under the release subject", () => {
  const before = { version: "0.18.1" };
  const after = { version: "0.18.2" };
  const lock = { version: after.version, packages: { "": after } };
  assert.deepEqual(
    versionErrors(before, after, lock, "release: prepare 0.18.2"),
    [],
  );
  assert.equal(versionErrors(before, after, lock, "fix: release").length, 1);
  assert.equal(
    versionErrors(
      before,
      after,
      { ...lock, version: "0.18.1" },
      "release: prepare 0.18.2",
    ).length,
    1,
  );
});

test("new behavior cannot reuse stale validation", async () => {
  assert.equal(
    (
      await recordErrors({
        ...input,
        afterChangelog: oldLog.replace("Previous change.", "New behavior."),
      })
    ).length,
    1,
  );
});

test("scoped validation updates include later paragraphs but exclude other sections", async () => {
  const before =
    oldLog +
    "\nValidation: Navigation at revision A passed; visual checks not run.\n";
  const after = before
    .replace("Previous change.", "New navigation behavior.")
    .replace("revision A", "revision B");
  assert.deepEqual(
    await recordErrors({
      ...input,
      beforeChangelog: before,
      afterChangelog: after,
    }),
    [],
  );
  const notesOnly = before.replace(
    "Previous change.",
    "New navigation behavior.",
  );
  assert.equal(
    (
      await recordErrors({
        ...input,
        beforeChangelog: before,
        afterChangelog:
          notesOnly +
          "\nUnrelated review passed.\n\n## Older\n\nValidation: Other checks passed.\n",
      })
    ).length,
    1,
  );
});

test("release validation checks every scoped paragraph", async () => {
  assert.deepEqual(
    await releaseErrors(
      released + "\nValidation: Windows UI passed; macOS not run.\n",
      "0.18.2",
    ),
    [],
  );
  assert.ok(
    (await releaseErrors(released + "\nValidation: TODO\n", "0.18.2")).length,
  );
});

test("release checks retain list boundaries and reject every empty validation", async () => {
  for (const content of [
    released.replace(
      "- Repair record enforcement.",
      "- Repair record enforcement.\n- TODO",
    ),
    released.replace(
      "- Repair record enforcement.",
      "- Repair record enforcement.\n  - TBD",
    ),
    released + "\nValidation:\n",
    released.replace(
      "Validation: Fixtures",
      "Validation:\n\nValidation: Fixtures",
    ),
  ]) {
    assert.ok((await releaseErrors(content, "0.18.2")).length, content);
  }
  assert.ok(
    (
      await recordErrors({
        ...input,
        afterChangelog:
          oldLog.replace("Previous change.", "New change.") + "\nValidation:\n",
      })
    ).length,
    "an empty paragraph is not refreshed validation",
  );
});

test("prepared fixes require refreshed notes and validation for the current version", async () => {
  const refreshed = released
    .replace(
      "Repair record enforcement.",
      "Repair record enforcement and cancellation.",
    )
    .replace("Fixtures passed", "Cancellation fixtures passed");
  const pending = {
    ...input,
    beforeChangelog: released,
    afterChangelog: refreshed,
    preparedVersion: true,
  };
  assert.deepEqual(await recordErrors(pending), []);
  for (const overrides of [
    { preparedVersion: false },
    {
      afterChangelog: refreshed.replace(
        "Cancellation fixtures passed",
        "Fixtures passed",
      ),
    },
    {
      afterChangelog: refreshed.replace(
        "Repair record enforcement and cancellation.",
        "Repair record enforcement.",
      ),
    },
    { afterChangelog: refreshed + "\nValidation:\n" },
    { version: "0.18.3" },
  ])
    assert.ok((await recordErrors({ ...pending, ...overrides })).length);
});
test("test-only validation or maintenance messages do not require new release bullets", async () => {
  const maintenance = {
    ...input,
    files: ["test/example.ts"],
    messages: ["test: cover recovery"],
  };
  assert.deepEqual(await recordErrors(maintenance), []);
  assert.deepEqual(
    await recordErrors({
      ...maintenance,
      messages: [],
      afterChangelog: oldLog.replace(
        "Previous checks",
        "Recovery regression passed",
      ),
    }),
    [],
  );
  assert.equal(
    (await recordErrors({ ...maintenance, messages: ["fix: change recovery"] }))
      .length,
    1,
  );
  assert.deepEqual(
    await recordErrors({
      ...input,
      messages: ["chore: formatting\n\nRecord-Reason: 仅调整缩进，无行为变化"],
    }),
    [],
  );
});
test("release prose may mention literal TODO labels", async () => {
  assert.deepEqual(
    await releaseErrors(
      released.replace(
        "Repair record enforcement.",
        "Fix display of literal TODO labels.",
      ),
      "0.18.2",
    ),
    [],
  );
});

async function fixture(run) {
  const parent = path.resolve(tmpdir());
  const root = mkdtempSync(path.join(parent, "citation-record-check-"));
  const put = (name, value) => writeFileSync(path.join(root, name), value);
  const commit = (message) =>
    git(root, [
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-m",
      message,
    ]);
  try {
    git(root, ["init"]);
    git(root, ["config", "user.name", "Record fixture"]);
    git(root, ["config", "user.email", "record-fixture@example.invalid"]);
    const pkg = { version: "0.18.1" };
    put("package.json", JSON.stringify(pkg));
    put("package-lock.json", JSON.stringify({ ...pkg, packages: { "": pkg } }));
    put("CHANGELOG.md", oldLog);
    put("example.ts", "old\n");
    git(root, ["add", "."]);
    commit("chore: initial fixture");
    await run({
      root,
      put,
      commit,
      base: git(root, ["rev-parse", "HEAD"]).trim(),
    });
  } finally {
    assert.equal(path.dirname(root), parent);
    assert.ok(path.basename(root).startsWith("citation-record-check-"));
    rmSync(root, { recursive: true, force: true });
  }
}
test("staged checker does not accept an unstaged changelog", async () => {
  await fixture(async ({ root, put }) => {
    put("example.ts", "new\n");
    put("CHANGELOG.md", newLog);
    git(root, ["add", "example.ts"]);
    assert.equal((await checkRecords(root, {})).length, 1);
    git(root, ["add", "CHANGELOG.md"]);
    assert.deepEqual(await checkRecords(root, {}), []);
  });
});
test("CI range accepts a documentation follow-up but rejects missing records", async () => {
  await fixture(async ({ root, put, commit, base }) => {
    put("example.ts", "new\n");
    git(root, ["add", "example.ts"]);
    commit("fix: exercise CI range");
    assert.equal((await checkRecords(root, { base })).length, 1);
    put("CHANGELOG.md", newLog);
    git(root, ["add", "CHANGELOG.md"]);
    commit("docs: supply record");
    assert.deepEqual(await checkRecords(root, { base }), []);
  });
});
test("CI detects an improper version bump even when later reverted", async () => {
  await fixture(async ({ root, put, commit, base }) => {
    for (const version of ["0.18.2", "0.18.1"]) {
      put("package.json", JSON.stringify({ version }));
      put(
        "package-lock.json",
        JSON.stringify({ version, packages: { "": { version } } }),
      );
      put("example.ts", version);
      git(root, ["add", "."]);
      commit("chore: invalid version change");
    }
    put("CHANGELOG.md", newLog);
    git(root, ["add", "CHANGELOG.md"]);
    commit("docs: record");
    const errors = await checkRecords(root, { base });
    assert.equal(errors.filter((s) => s.includes("exact subject")).length, 2);
    assert.ok(errors.some((s) => s.includes("go backwards")));
  });
});
test("staged maintenance uses the actual message file", async () => {
  await fixture(async ({ root, put }) => {
    put("example.ts", "formatted\n");
    git(root, ["add", "example.ts"]);
    put("message.txt", reason);
    assert.deepEqual(
      await checkRecords(root, { messageFile: path.join(root, "message.txt") }),
      [],
    );
  });
});

test("hook warns for incomplete work but still blocks version violations", async () => {
  await fixture(async ({ root, put }) => {
    put("example.ts", "new\n");
    git(root, ["add", "example.ts"]);
    const warnings = [];
    assert.deepEqual(
      await checkRecords(root, {
        hook: true,
        onWarning: (s) => warnings.push(s),
      }),
      [],
    );
    assert.equal(warnings.length, 1);
    assert.equal((await checkRecords(root, {})).length, 1);
    put("package.json", JSON.stringify({ version: "0.18.2" }));
    git(root, ["add", "package.json"]);
    assert.equal((await checkRecords(root, { hook: true })).length, 2);
    put(
      "package-lock.json",
      JSON.stringify({
        version: "0.18.2",
        packages: { "": { version: "0.18.2" } },
      }),
    );
    put("message.txt", "release: prepare 0.18.2");
    git(root, ["add", "package-lock.json"]);
    assert.equal(
      (
        await checkRecords(root, {
          hook: true,
          messageFile: path.join(root, "message.txt"),
        })
      ).length,
      1,
    );
  });
});

function putVersion(put, version) {
  const pkg = { version };
  put("package.json", JSON.stringify(pkg));
  put("package-lock.json", JSON.stringify({ ...pkg, packages: { "": pkg } }));
}

function prepare({ root, put, commit }) {
  putVersion(put, "0.18.2");
  put("CHANGELOG.md", released);
  git(root, ["add", "."]);
  commit("release: prepare 0.18.2");
  return git(root, ["rev-parse", "HEAD"]).trim();
}

function startMerge({ root, put, commit, base }, sideWork) {
  git(root, ["checkout", "-b", "side", base]);
  if (sideWork) sideWork();
  else {
    put("side.md", "Side note\n");
    git(root, ["add", "."]);
    commit("docs: side note");
  }
  git(root, ["checkout", "-b", "target", base]);
  put("target.md", "Target note\n");
  git(root, ["add", "."]);
  commit("docs: target note");
  git(root, [
    "-c",
    "commit.gpgsign=false",
    "merge",
    "--no-commit",
    "--no-ff",
    "side",
  ]);
}

test("CI catches versions introduced only by a merge, including reverted ones", async () => {
  for (const aligned of [false, true])
    await fixture(async (ctx) => {
      const { root, put, commit, base } = ctx;
      startMerge(ctx);
      if (aligned) putVersion(put, "0.18.2");
      else put("package.json", JSON.stringify({ version: "0.18.2" }));
      put("CHANGELOG.md", newLog);
      git(root, ["add", "."]);
      commit("merge: side note");
      const errors = await checkRecords(root, { base });
      assert.ok(errors.some((s) => s.includes("exact subject")));
      assert.equal(
        errors.some((s) => s.includes("version fields must match")),
        !aligned,
      );
      putVersion(put, "0.18.1");
      git(root, ["add", "."]);
      commit("release: prepare 0.18.1");
      assert.ok(
        (await checkRecords(root, { base })).some((s) =>
          s.includes("exact subject 'release: prepare 0.18.2'"),
        ),
      );
    });
});

test("normal merges inherit a prepared version without a second bump", async () => {
  await fixture(async (ctx) => {
    const { root, put, commit, base } = ctx;
    startMerge(ctx, () => prepare(ctx));
    put("message.txt", "merge: prepared release");
    assert.deepEqual(
      await checkRecords(root, { messageFile: path.join(root, "message.txt") }),
      [],
    );
    commit("merge: prepared release");
    assert.deepEqual(await checkRecords(root, { base }), []);
  });
});

test("merge-only fixes cannot hide behind parent maintenance exemptions", async () => {
  await fixture(async (ctx) => {
    const { root, put, commit, base } = ctx;
    startMerge(ctx, () => {
      put("side.ts", "maintenance\n");
      git(root, ["add", "."]);
      commit(reason);
    });
    put("example.ts", "merge-only behavior\n");
    git(root, ["add", "."]);
    commit("fix: correct behavior during merge");
    assert.ok((await checkRecords(root, { base })).length);
  });
});

test("pending version fixes work staged and after preparation leaves the CI range", async () => {
  await fixture(async (ctx) => {
    const { root, put, commit } = ctx;
    const base = prepare(ctx);
    put("example.ts", "fixed\n");
    put(
      "CHANGELOG.md",
      released
        .replace(
          "Repair record enforcement.",
          "Repair record enforcement and cancellation.",
        )
        .replace("Fixtures passed", "Cancellation fixtures passed"),
    );
    git(root, ["add", "."]);
    put("message.txt", "fix: correct cancellation before publication");
    assert.deepEqual(
      await checkRecords(root, { messageFile: path.join(root, "message.txt") }),
      [],
    );
    commit("fix: correct cancellation before publication");
    assert.deepEqual(await checkRecords(root, { base }), []);
    git(root, ["tag", "v0.18.2", base]);
    assert.ok(
      (await checkRecords(root, { base })).length,
      "tagged history cannot supply a new fix record",
    );
  });
});

test("an untagged heading without a genuine preparation cannot authorize historical edits", async () => {
  await fixture(async ({ root, put, commit }) => {
    put("CHANGELOG.md", released.replace("0.18.2", "0.18.1"));
    git(root, ["add", "."]);
    commit("docs: add dated record");
    put("example.ts", "changed\n");
    put(
      "CHANGELOG.md",
      released
        .replace("0.18.2", "0.18.1")
        .replace("Repair", "Extend")
        .replace("Fixtures passed", "New fixtures passed"),
    );
    git(root, ["add", "."]);
    assert.ok((await checkRecords(root, {})).length);
  });
});

test("CI validates final package fields even when the range contains no commits", async () => {
  await fixture(async ({ root, put, commit }) => {
    put("package.json", JSON.stringify({ version: "0.18.2" }));
    git(root, ["add", "."]);
    commit("chore: broken fixture baseline");
    assert.ok(
      (await checkRecords(root, { base: "HEAD" })).some((s) =>
        s.includes("version fields must match"),
      ),
    );
  });
});

test("merges cannot restore an old parent version, even with a release subject", async () => {
  await fixture(async (ctx) => {
    const { root, put, commit, base } = ctx;
    git(root, ["checkout", "-b", "side", base]);
    put("side.md", "Old branch note\n");
    git(root, ["add", "."]);
    commit("docs: side note");
    git(root, ["checkout", "-b", "target", base]);
    prepare(ctx);
    git(root, ["merge", "--no-commit", "--no-ff", "side"]);
    putVersion(put, "0.18.1");
    put("CHANGELOG.md", newLog);
    git(root, ["add", "."]);
    put("message.txt", "release: prepare 0.18.1");
    assert.ok(
      (
        await checkRecords(root, {
          hook: true,
          messageFile: path.join(root, "message.txt"),
        })
      ).some((s) => s.includes("go backwards")),
    );
    commit("merge: take old side version");
    assert.ok(
      (await checkRecords(root, { base })).some((s) =>
        s.includes("go backwards"),
      ),
    );
  });
});

function fixPrepared({ root, put, commit }) {
  put("example.ts", "Fixed before release\n");
  put(
    "CHANGELOG.md",
    released
      .replace(
        "Repair record enforcement.",
        "Repair record enforcement and cancellation.",
      )
      .replace("Fixtures passed", "Cancellation fixtures passed"),
  );
  git(root, ["add", "."]);
  commit("fix: correct prepared behavior");
  return git(root, ["rev-parse", "HEAD"]).trim();
}

test("release history remains valid before and after tagging, including annotated tags", async () => {
  for (const annotated of [false, true])
    await fixture(async (ctx) => {
      const { root, put, commit, base } = ctx;
      const prep = prepare(ctx);
      const fix = fixPrepared(ctx);
      assert.deepEqual(await checkRecords(root, { base: prep }), []);
      // The tag also contains a later Markdown-only acceptance note.
      put("acceptance.md", "Recorded acceptance\n");
      git(root, ["add", "acceptance.md"]);
      commit("docs: acceptance note");
      git(
        root,
        annotated
          ? ["-c", "tag.gpgsign=false", "tag", "-a", "v0.18.2", "-m", "Release"]
          : ["tag", "v0.18.2"],
      );
      assert.deepEqual(await checkRecords(root, { base: prep }), []);
      assert.deepEqual(await checkRecords(root, { base }), []);
      git(root, ["checkout", "--detach", fix]);
      assert.deepEqual(await checkRecords(root, { base: prep }), []);
    });
});

test("post-tag fixes need post-tag records even when old preparation is inside the range", async () => {
  await fixture(async (ctx) => {
    const { root, put, commit, base } = ctx;
    const prep = prepare(ctx);
    const tagged = fixPrepared(ctx);
    git(root, ["tag", "v0.18.2", tagged]);
    put("example.ts", "New behavior after release\n");
    put(
      "CHANGELOG.md",
      released
        .replace("Repair record enforcement.", "Post-release behavior.")
        .replace("Fixtures passed", "Post-release checks passed"),
    );
    git(root, ["add", "."]);
    // Reusing the old preparation subject cannot reopen the released record.
    put("message.txt", "release: prepare 0.18.2");
    assert.ok(
      (
        await checkRecords(root, {
          messageFile: path.join(root, "message.txt"),
        })
      ).length,
    );
    commit("release: prepare 0.18.2");
    for (const from of [base, prep, tagged])
      assert.ok((await checkRecords(root, { base: from })).length);
    put("CHANGELOG.md", newLog + "\n" + released.replace("# Changelog\n", ""));
    git(root, ["add", "CHANGELOG.md"]);
    commit("docs: record new fix under Unreleased");
    for (const from of [base, prep, tagged])
      assert.deepEqual(await checkRecords(root, { base: from }), []);
  });
});

test("a tag on a divergent branch does not authorize dated fixes", async () => {
  await fixture(async (ctx) => {
    const { root, put, commit } = ctx;
    const prep = prepare(ctx);
    git(root, ["checkout", "-b", "published"]);
    put("published.md", "Published branch\n");
    git(root, ["add", "."]);
    commit("docs: published branch");
    git(root, ["tag", "v0.18.2"]);
    git(root, ["checkout", "-b", "unpublished", prep]);
    fixPrepared(ctx);
    assert.ok((await checkRecords(root, { base: prep })).length);
  });
});

test("a preparation subject alone cannot authorize a dated record", async () => {
  assert.ok(
    (
      await recordErrors({
        ...input,
        beforeChangelog: released,
        afterChangelog: released.replace(
          "Fixtures passed",
          "New fixtures passed",
        ),
        messages: ["release: prepare 0.18.2"],
      })
    ).length,
  );
});

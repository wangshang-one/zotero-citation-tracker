import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import console from "node:console";
import process from "node:process";
import { parsers } from "prettier/plugins/markdown";

function text(node) {
  return (
    node.value ??
    (node.children ?? [])
      .map(text)
      .join(node.type === "list" || node.type === "listItem" ? "\n" : "")
  );
}
async function section(content, title) {
  const ast = await parsers.markdown.parse(content);
  const nodes = ast.children;
  const matches = nodes.filter(
    (n) => n.type === "heading" && n.depth === 2 && text(n) === title,
  );
  if (matches.length !== 1) return undefined;
  const start = nodes.indexOf(matches[0]) + 1;
  let end = nodes.findIndex(
    (n, i) => i >= start && n.type === "heading" && n.depth <= 2,
  );
  if (end < 0) end = nodes.length;
  const body = nodes.slice(start, end);
  const validationEntries = body
    .filter((n) => n.type === "paragraph")
    .map(text)
    .filter((s) => /^Validation:/.test(s));
  return {
    notes: body
      .filter((n) => n.type === "list")
      .map(text)
      .join("\n"),
    validationEntries,
    validation: validationEntries.join("\n"),
  };
}
function hasValidation(record) {
  return (
    record?.validationEntries.length > 0 &&
    record.validationEntries.every((s) => /^Validation:\s*\S/.test(s))
  );
}
function refreshedRecord(before, after) {
  return (
    after?.notes.trim() &&
    hasValidation(after) &&
    substantive(before?.notes) !== substantive(after.notes) &&
    substantive(before?.validation) !== substantive(after.validation)
  );
}
function substantive(value) {
  return value?.replace(/\s/g, "") ?? "";
}
async function versionRecord(content, version) {
  const title = (await parsers.markdown.parse(content)).children
    .filter((n) => n.type === "heading" && n.depth === 2)
    .map(text)
    .find((s) => s.startsWith(`${version} - `));
  return title ? section(content, title) : undefined;
}
export function needsRecord(files) {
  return files.some((file) => !/\.md$/i.test(file));
}
export function exemption(message) {
  const reasons = [...message.matchAll(/^Record-Reason:[ \t]*(.*)$/gm)];
  return (
    reasons.length === 1 &&
    reasons[0][1].trim().length > 0 &&
    !/^(TODO|TBD|placeholder)[.!]?$/i.test(reasons[0][1].trim())
  );
}
export function versionErrors(before, after, lock, message) {
  const errors = [];
  if (
    !after ||
    !lock ||
    after.version !== lock.version ||
    after.version !== lock.packages?.[""]?.version
  ) {
    errors.push(
      "package.json and both package-lock.json version fields must match.",
    );
  }
  if (
    before &&
    after &&
    before.version !== after.version &&
    message.split(/\r?\n/)[0] !== `release: prepare ${after.version}`
  ) {
    errors.push(
      `Version changes require the exact subject 'release: prepare ${after.version}'.`,
    );
  }
  return errors;
}
export async function releaseErrors(changelog, version) {
  const headings = (await parsers.markdown.parse(changelog)).children
    .filter((n) => n.type === "heading" && n.depth === 2)
    .map(text);
  const prefix = `${version} - `;
  const titles = headings.filter((h) => h.startsWith(prefix));
  if (
    titles.length !== 1 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(titles[0].slice(prefix.length))
  ) {
    return [
      `Release ${version} needs exactly one dated heading: '## ${version} - YYYY-MM-DD'.`,
    ];
  }
  const date = titles[0].slice(prefix.length);
  const parsedDate = new Date(date + "T00:00:00Z");
  if (
    !Number.isFinite(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== date
  )
    return ["Release date is not a valid calendar date."];
  const record = await section(changelog, titles[0]);
  const errors = [];
  if (!record?.notes.trim())
    errors.push(`Release ${version} needs at least one change bullet.`);
  if (!hasValidation(record))
    errors.push(
      `Release ${version} needs a nonempty Validation: paragraph including untested scope.`,
    );
  if (
    /(?:^|\n|Validation:\s*)(?:TODO|TBD|placeholder)(?:\s*[:;.!]|\s*$)/im.test(
      (record?.notes ?? "") + "\n" + (record?.validation ?? ""),
    )
  )
    errors.push("Replace release-record placeholders before publication.");
  return errors;
}
export async function recordErrors({
  files,
  beforeChangelog,
  afterChangelog,
  version,
  messages,
  preparedVersion = false,
  releasePreparation = false,
}) {
  if (!needsRecord(files)) return [];
  const before = await section(beforeChangelog, "Unreleased");
  const after = await section(afterChangelog, "Unreleased");
  // Preparing a release moves notes out of Unreleased instead of adding to it.
  if (releasePreparation) {
    const errors = await releaseErrors(afterChangelog, version);
    if (
      !errors.length &&
      substantive(
        JSON.stringify(await versionRecord(beforeChangelog, version)),
      ) !==
        substantive(
          JSON.stringify(await versionRecord(afterChangelog, version)),
        )
    )
      return [];
    return errors.length
      ? errors
      : ["Release preparation must update its version record in CHANGELOG.md."];
  }
  if (preparedVersion) {
    const previous = await versionRecord(beforeChangelog, version);
    const current = await versionRecord(afterChangelog, version);
    if (
      refreshedRecord(previous, current) &&
      !(await releaseErrors(afterChangelog, version)).length
    )
      return [];
  }
  const validationChanged =
    hasValidation(after) &&
    substantive(before?.validation) !== substantive(after.validation);
  if (refreshedRecord(before, after)) return [];
  const maintenanceOnly =
    !messages.some((m) => /^(feat|fix)(\([^)]*\))?!?:/.test(m)) &&
    files.every(
      (file) =>
        /\.md$/i.test(file) ||
        /^(test|scripts|\.github|\.githooks)\//.test(file),
    );
  // Path and subject checks are conservative proxies; reviewers own semantics.
  if (maintenanceOnly && validationChanged) return [];
  if (
    maintenanceOnly &&
    messages.length &&
    messages.every((m) =>
      /^(test|ci|build|chore|docs|style)(\([^)]*\))?:\s*\S.+/.test(m),
    )
  )
    return [];
  if (
    messages.length &&
    messages.every((m) => exemption(m) && !/^(feat|fix)(\([^)]*\))?!?:/.test(m))
  )
    return [];
  return [
    "Before completing this changeset, update CHANGELOG.md > Unreleased (or the verified prepared, untagged package version) with a change bullet and refreshed Validation: evidence. Test/tooling-only changes may use an informative maintenance commit message or updated validation. Other internal maintenance may explain its lack of release-note impact in Record-Reason:. Feature/fix commits cannot use that exception.",
  ];
}

export function git(root, args) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
function readAt(root, ref, name) {
  try {
    return git(root, ["show", `${ref}:${name}`]);
  } catch {
    return "";
  }
}
function jsonAt(root, ref, name) {
  const value = readAt(root, ref, name);
  return value ? JSON.parse(value) : undefined;
}
function changed(root, base, end) {
  const args =
    end === ""
      ? ["diff", "--cached", "--name-only", "--no-renames", "-z", base, "--"]
      : ["diff", "--name-only", "--no-renames", "-z", base, end, "--"];
  return git(root, args).split("\0").filter(Boolean);
}
function parentsOf(root, commit) {
  return git(root, ["show", "-s", "--format=%P", commit])
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}
function versionBefore(root, parents, after) {
  const packages = parents.map((ref) => jsonAt(root, ref, "package.json"));
  // A merge may inherit a version prepared on another parent branch. A new
  // version introduced by the merge itself still needs the release subject.
  return packages.find((pkg) => pkg?.version === after?.version) ?? packages[0];
}
function versionRegressionErrors(root, parents, after) {
  // Current releases use three numeric parts. Historical prerelease schemes
  // remain subject to manual continuity review in the release checklist.
  const parts = (version) =>
    /^\d+\.\d+\.\d+$/.test(version ?? "")
      ? version.split(".").map(BigInt)
      : undefined;
  const current = parts(after?.version);
  if (!current) return [];
  for (const parent of parents) {
    const previous = jsonAt(root, parent, "package.json")?.version;
    const prior = parts(previous);
    if (!prior) continue;
    const differing = current.findIndex((n, i) => n !== prior[i]);
    if (differing >= 0 && current[differing] < prior[differing])
      return [
        `Version must not go backwards from parent ${previous} to ${after.version}, including during merges.`,
      ];
  }
  return [];
}
function isAncestor(root, before, after) {
  try {
    git(root, ["merge-base", "--is-ancestor", before, after]);
    return true;
  } catch (error) {
    if (error.status === 1) return false;
    throw error;
  }
}
function versionTag(root, version) {
  if (!version || !git(root, ["tag", "--list", `v${version}`]).trim())
    return undefined;
  return git(root, [
    "rev-parse",
    "--verify",
    `refs/tags/v${version}^{commit}`,
  ]).trim();
}
function isReleasePreparation(before, after, message) {
  return (
    !!before &&
    !!after &&
    before.version !== after.version &&
    message.split(/\r?\n/)[0] === `release: prepare ${after.version}`
  );
}
function isPreparedVersion(root, ref, version) {
  if (!version) return false;
  // Missing tags alone are not evidence: require the latest version transition
  // in available history to be a genuine preparation, not an arbitrary heading.
  const commits = git(root, ["log", "--format=%H", ref, "--", "package.json"])
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  for (const commit of commits) {
    const pkg = jsonAt(root, commit, "package.json");
    if (pkg?.version !== version) return false;
    const before = versionBefore(root, parentsOf(root, commit), pkg);
    if (before?.version === version) continue;
    return isReleasePreparation(
      before,
      pkg,
      git(root, ["show", "-s", "--format=%B", commit]),
    );
  }
  return false;
}
export async function checkRecords(root, options) {
  if (options.release) {
    const pkg = JSON.parse(
      readFileSync(path.join(root, "package.json"), "utf8"),
    );
    const lock = JSON.parse(
      readFileSync(path.join(root, "package-lock.json"), "utf8"),
    );
    return [
      ...versionErrors(pkg, pkg, lock, ""),
      ...(await releaseErrors(
        readFileSync(path.join(root, "CHANGELOG.md"), "utf8"),
        pkg.version,
      )),
    ];
  }
  const base = git(root, [
    "rev-parse",
    "--verify",
    `${options.base ?? "HEAD"}^{commit}`,
  ]).trim();
  const end = options.base ? "HEAD" : "";
  const version = jsonAt(root, end, "package.json")?.version;
  const tag = versionTag(root, version);
  // Historical ranges ending at/before the release remain repeatable. New work
  // after the tag must supply its own records, even if the requested range also
  // includes preparation. Tags on unrelated branches grant no exception.
  const datedRecordAllowed = !tag || (!!end && isAncestor(root, end, tag));
  const recordBase =
    tag &&
    end &&
    !datedRecordAllowed &&
    isAncestor(root, tag, end) &&
    isAncestor(root, base, tag)
      ? tag
      : base;
  const files = changed(root, recordBase, end);
  if (!files.length && !end) return [];
  const messages = [];
  const errors = [];
  let historyRefs = [end || base];
  let releasePreparation = false;
  if (end) {
    const commits = git(root, ["rev-list", "--reverse", `${base}..HEAD`])
      .trim()
      .split("\n")
      .filter(Boolean);
    const recordCommits = new Set(
      recordBase === base
        ? commits
        : git(root, ["rev-list", `${recordBase}..HEAD`])
            .trim()
            .split("\n")
            .filter(Boolean),
    );
    for (const commit of commits) {
      const message = git(root, ["log", "-1", "--format=%B", commit]);
      const parents = parentsOf(root, commit);
      const pkg = jsonAt(root, commit, "package.json");
      const commitFiles = git(root, [
        "diff-tree",
        "--cc",
        "--root",
        "--no-commit-id",
        "--name-only",
        "--no-renames",
        "-r",
        "-z",
        commit,
      ])
        .split("\0")
        .filter(Boolean);
      if (recordCommits.has(commit) && needsRecord(commitFiles)) {
        messages.push(message);
        if (
          datedRecordAllowed &&
          pkg?.version === version &&
          isReleasePreparation(
            parents.length
              ? jsonAt(root, parents[0], "package.json")
              : undefined,
            pkg,
            message,
          )
        )
          releasePreparation = true;
      }
      errors.push(
        ...versionErrors(
          versionBefore(root, parents, pkg),
          pkg,
          jsonAt(root, commit, "package-lock.json"),
          message,
        ).map((s) => `${commit.slice(0, 8)}: ${s}`),
        ...versionRegressionErrors(root, parents, pkg).map(
          (s) => `${commit.slice(0, 8)}: ${s}`,
        ),
      );
    }
    const pkg = jsonAt(root, end, "package.json");
    errors.push(
      ...versionErrors(pkg, pkg, jsonAt(root, end, "package-lock.json"), ""),
    );
  } else {
    const message = options.messageFile
      ? readFileSync(options.messageFile, "utf8")
      : "";
    messages.push(message);
    const mergeHead = path.resolve(
      root,
      git(root, ["rev-parse", "--git-path", "MERGE_HEAD"]).trim(),
    );
    const parents = [base];
    if (existsSync(mergeHead))
      parents.push(...readFileSync(mergeHead, "utf8").trim().split(/\s+/));
    historyRefs = parents;
    const pkg = jsonAt(root, "", "package.json");
    releasePreparation =
      datedRecordAllowed &&
      isReleasePreparation(jsonAt(root, base, "package.json"), pkg, message);
    errors.push(
      ...versionErrors(
        versionBefore(root, parents, pkg),
        pkg,
        jsonAt(root, "", "package-lock.json"),
        message,
      ),
      ...versionRegressionErrors(root, parents, pkg),
    );
  }
  const beforeChangelog = readAt(root, recordBase, "CHANGELOG.md");
  const afterChangelog = readAt(root, end, "CHANGELOG.md");
  const datedRecordChanged =
    substantive(
      JSON.stringify(await versionRecord(beforeChangelog, version)),
    ) !==
    substantive(JSON.stringify(await versionRecord(afterChangelog, version)));
  const records = await recordErrors({
    files,
    beforeChangelog,
    afterChangelog,
    version,
    messages,
    releasePreparation,
    preparedVersion:
      datedRecordAllowed &&
      datedRecordChanged &&
      historyRefs.some((ref) => isPreparedVersion(root, ref, version)),
  });
  const preparingRelease = messages.some((m) => /^release: prepare /.test(m));
  if (options.hook && !preparingRelease) {
    for (const warning of records) options.onWarning?.(warning);
  } else errors.push(...records);
  return errors;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  try {
    const args = process.argv.slice(2);
    const options = {};
    while (args.length) {
      const arg = args.shift();
      if (arg === "--staged") continue;
      if (arg === "--hook") {
        options.hook = true;
        continue;
      }
      if (arg === "--release") options.release = true;
      else if (arg === "--base" || arg === "--message-file") {
        const value = args.shift();
        if (!value) throw new Error(`${arg} needs a value.`);
        options[arg === "--base" ? "base" : "messageFile"] = value;
      } else throw new Error(`Unknown argument: ${arg}`);
    }
    if (
      (options.hook && (options.base || options.release)) ||
      (options.release && (options.base || options.messageFile))
    )
      throw new Error("Release mode cannot be combined with a changeset mode.");
    options.onWarning = (warning) =>
      console.warn("Record reminder (complete before merge/push): " + warning);
    const errors = await checkRecords(process.cwd(), options);
    console.log(
      "Record review: confirm the affected design/README/checklist and current handoff are accurate. See doc/CHANGE_RECORDING_WORKFLOW.md. Checks verify record presence, not truth.",
    );
    if (errors.length) {
      for (const error of errors) console.error("  - " + error);
      process.exitCode = 1;
    } else
      console.log(
        options.hook
          ? "Commit guard passed; any record reminders above remain pending."
          : "Change-record checks pass.",
      );
  } catch (error) {
    console.error("Change-record check failed: " + error.message);
    process.exitCode = 1;
  }
}

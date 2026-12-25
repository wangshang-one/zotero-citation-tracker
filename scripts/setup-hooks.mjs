import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import console from "node:console";
import process from "node:process";

function git(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

try {
  let configured = "";
  try {
    configured = git(["config", "--get", "core.hooksPath"]);
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  if (configured && configured !== ".githooks") {
    throw new Error(
      `Existing hooksPath '${configured}' is preserved. Chain the record checker from those hooks before changing configuration; see doc/CHANGE_RECORDING_WORKFLOW.md.`,
    );
  }
  const existing = ["commit-msg", "pre-push"].find(
    (hook) =>
      !configured &&
      existsSync(git(["rev-parse", "--git-path", `hooks/${hook}`])),
  );
  if (existing) {
    throw new Error(
      `Existing ${existing} hook is preserved. Integrate the record checker there; see doc/CHANGE_RECORDING_WORKFLOW.md.`,
    );
  }
  git(["config", "--local", "core.hooksPath", ".githooks"]);
  console.log(
    "Local record reminder/check enabled through .githooks (commit-msg, pre-push).",
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

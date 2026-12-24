// Runs the named test files in Zotero: npm run test:selected -- legacyConversion legacyImport
// zotero-plugin.config.ts makes the folder that the scaffold runs from the names.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import console from "node:console";
import process from "node:process";

const names = process.argv.slice(2);
const missing = names.filter((name) => !existsSync(`test/${name}.test.ts`));
if (!names.length || missing.length) {
  console.error(
    missing.length
      ? `No such test: ${missing.join(", ")}`
      : "Name the tests: npm run test:selected -- legacyConversion legacyImport",
  );
  process.exit(1);
}

const started = new Date().toISOString();
const run = spawnSync("zotero-plugin test --exit-on-finish", {
  shell: true,
  stdio: "inherit",
  env: { ...process.env, SELECTED_TESTS: names.join(",") },
});

// On Windows the scaffold leaves its Zotero running, which locks the test
// profile for the next run. Only one that was started by this run, with exactly
// that profile, is stopped.
if (process.platform === "win32")
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      `Get-CimInstance Win32_Process -Filter "Name='zotero.exe'" |
        Where-Object { $_.CreationDate -ge [datetime]$env:RUN_STARTED } |
        Where-Object { $p = [regex]::Escape($env:TEST_PROFILE); $_.CommandLine -match "-profile (\`"$p\`"|$p)( |$)" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; exit 0`,
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        RUN_STARTED: started,
        TEST_PROFILE: resolve(".scaffold/test/profile"),
      },
    },
  );
process.exit(run.status ?? 1);

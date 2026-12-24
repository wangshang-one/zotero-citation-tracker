// Stage 0 local measurements in an isolated Zotero profile and data directory.
// Usage: node run-local.mjs "<zotero.exe>" [phase ...]
// Only synthetic rows. Stops only the processes it started, by process ID.
import { spawn } from "node:child_process";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { Buffer } from "node:buffer";
import { setTimeout } from "node:timers";
import process from "node:process";
import console from "node:console";

const here = fileURLToPath(new URL(".", import.meta.url));
const binary = process.argv[2];
if (!binary) throw new Error("Pass the Zotero executable.");
const phases =
  process.argv.length > 3
    ? process.argv.slice(3)
    : [
        "measure-415k",
        "measure-1500k",
        "clean-quit",
        ...Array.from({ length: 10 }, (_, i) => `kill-${i + 1}`),
        "final",
      ];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function installHelper(port, addonPath) {
  let socket;
  for (const end = Date.now() + 60000; !socket;) {
    try {
      socket = await new Promise((resolve, reject) => {
        const candidate = createConnection({ host: "127.0.0.1", port });
        candidate.once("connect", () => resolve(candidate));
        candidate.once("error", reject);
      });
    } catch (error) {
      if (Date.now() > end) throw error;
      await sleep(200);
    }
  }
  let buffer = Buffer.alloc(0);
  let waiting;
  socket.on("error", (error) => waiting?.reject(error));
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const colon = buffer.indexOf(58);
      if (colon < 0) return;
      const size = Number(buffer.subarray(0, colon));
      if (buffer.length < colon + 1 + size) return;
      const message = JSON.parse(buffer.subarray(colon + 1, colon + 1 + size));
      buffer = buffer.subarray(colon + 1 + size);
      if (
        !waiting ||
        message.from !== waiting.to ||
        message.applicationType ||
        message.type === "addonListChanged"
      )
        continue;
      const { resolve, reject } = waiting;
      waiting = undefined;
      if (message.error) reject(new Error(JSON.stringify(message)));
      else resolve(message);
    }
  });
  const request = (message) =>
    new Promise((resolve, reject) => {
      waiting = { to: message.to, resolve, reject };
      const data = JSON.stringify(message);
      socket.write(`${Buffer.byteLength(data)}:${data}`);
    });
  try {
    const { addonsActor } = await request({ to: "root", type: "getRoot" });
    await request({
      to: addonsActor,
      type: "installTemporaryAddon",
      addonPath,
    });
  } finally {
    socket.destroy();
  }
}

const readJson = async (path) => {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError)
      return undefined;
    throw error;
  }
};

const stamp = Date.now();
const root = join(tmpdir(), `ct-stage0-${stamp}`);
const profile = join(root, "profile");
const data = join(root, "data");
const helper = join(root, "helper");
await mkdir(profile, { recursive: true });
await mkdir(data);
await cp(join(here, "helper"), helper, { recursive: true });
const config = { root, profile, data, markerName: `ct-stage0-probe-${stamp}` };
await writeFile(
  join(helper, "bootstrap.js"),
  `const probeConfig = ${JSON.stringify(config)};\n` +
    (await readFile(join(here, "helper", "bootstrap.js"), "utf8")),
);
await writeFile(
  join(helper, "manifest.json"),
  JSON.stringify({
    manifest_version: 2,
    name: "Citation Tracker stage 0 probe",
    version: "1.0",
    applications: {
      zotero: {
        id: "citation-tracker-stage0-probe@local",
        update_url: "https://example.invalid/probe.json",
        strict_min_version: "6.999",
        strict_max_version: "10.*",
      },
    },
  }),
);
const prefs = {
  "extensions.zotero.firstRun.skipFirefoxProfileAccessCheck": true,
  "extensions.zotero.firstRunGuidance": false,
  "extensions.zotero.firstRun2": false,
  "extensions.zoteroWinWordIntegration.skipInstallation": true,
  "extensions.zoteroOpenOfficeIntegration.skipInstallation": true,
  "extensions.zotero.httpServer.enabled": false,
  "extensions.zotero.automaticScraperUpdates": false,
  "extensions.zotero.retractions.enabled": false,
  "extensions.experiments.enabled": true,
  "devtools.debugger.remote-enabled": true,
  "devtools.debugger.remote-websocket": false,
  "devtools.debugger.prompt-connection": false,
  "extensions.autoDisableScopes": 0,
  "extensions.update.enabled": false,
  "xpinstall.signatures.required": false,
  "app.update.enabled": false,
};
await writeFile(
  join(profile, "user.js"),
  Object.entries(prefs)
    .map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`)
    .join("\n"),
);

console.log(`Isolated folder: ${root}`);
const results = {};
for (const phase of phases) {
  await writeFile(join(root, "phase.json"), JSON.stringify({ phase }));
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  const child = spawn(
    binary,
    [
      "-no-remote",
      "-profile",
      profile,
      "--dataDir",
      data,
      "-start-debugger-server",
      String(port),
    ],
    {
      stdio: "ignore",
      env: phase.startsWith("measure")
        ? process.env
        : { ...process.env, MOZ_HEADLESS: "1" },
    },
  );
  let pid = child.pid;
  try {
    await installHelper(port, helper);
    const end = Date.now() + 1200000;
    let report;
    while (!report) {
      if (Date.now() > end) throw new Error(`${phase}: timed out`);
      await sleep(100);
      pid = (await readJson(join(root, `${phase}.pid.json`)))?.processID ?? pid;
      report = await readJson(join(root, `${phase}.json`));
    }
    const reported = Date.now();
    if (!report.ok) throw new Error(`${phase}: ${report.error}`);
    if (phase.startsWith("kill")) {
      // Vary the moment, so that it falls into different parts of a transaction.
      await sleep(1500 + Math.floor(Math.random() * 1500));
      process.kill(pid);
    }
    while (alive(pid)) {
      if (Date.now() - reported > 90000)
        throw new Error(`${phase}: the process did not exit`);
      await sleep(50);
    }
    report.exitMs = Date.now() - reported;
    results[phase] = report;
    console.log(JSON.stringify({ phase, ...report }, null, 1));
  } catch (error) {
    for (const owned of new Set([pid, child.pid]))
      if (alive(owned)) process.kill(owned);
    console.error(`Kept for inspection: ${root}`);
    throw error;
  }
}
await writeFile(
  join(here, "results-local.json"),
  JSON.stringify(results, null, 2) + "\n",
);
console.log(await readFile(join(root, "startups.txt"), "utf8"));
await sleep(2000);
await rm(root, {
  recursive: true,
  force: true,
  maxRetries: 10,
  retryDelay: 500,
});
console.log("Isolated folder removed.");

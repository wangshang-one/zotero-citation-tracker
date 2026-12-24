// Manual production-XPI probe. Never reads .env or an existing Zotero profile.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { createConnection, createServer } from "node:net";
import { Buffer } from "node:buffer";
import { setTimeout, clearTimeout } from "node:timers";
import process from "node:process";
import console from "node:console";

async function installProbe(port, addonPath) {
  let socket;
  const end = Date.now() + 30000;
  while (!socket) {
    try {
      socket = await new Promise((resolve, reject) => {
        const candidate = createConnection({ host: "127.0.0.1", port });
        candidate.once("connect", () => resolve(candidate));
        candidate.once("error", reject);
      });
    } catch (error) {
      if (Date.now() > end) throw error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  let buffer = Buffer.alloc(0),
    waiting;
  socket.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const colon = buffer.indexOf(58);
      if (colon < 0) return;
      const size = Number(buffer.subarray(0, colon).toString());
      if (buffer.length < colon + 1 + size) return;
      const message = JSON.parse(
        buffer.subarray(colon + 1, colon + 1 + size).toString(),
      );
      buffer = buffer.subarray(colon + 1 + size);
      if (
        waiting &&
        message.from === waiting.to &&
        !message.applicationType &&
        message.type !== "addonListChanged"
      ) {
        const pending = waiting;
        waiting = undefined;
        if (message.error) pending.reject(new Error(JSON.stringify(message)));
        else pending.resolve(message);
      }
    }
  });
  const request = (message) =>
    new Promise((resolve, reject) => {
      waiting = { to: message.to, resolve, reject };
      const data = JSON.stringify(message);
      socket.write(`${Buffer.byteLength(data)}:${data}`);
    });
  const timeout = setTimeout(() => {
    waiting?.reject(new Error("Probe install timed out"));
    socket.destroy();
  }, 30000);
  try {
    const root = await request({ to: "root", type: "getRoot" });
    await request({
      to: root.addonsActor,
      type: "installTemporaryAddon",
      addonPath,
    });
  } finally {
    clearTimeout(timeout);
    socket.destroy();
  }
}

const repo = fileURLToPath(new URL("../../", import.meta.url));
const binary = process.argv[2];
if (!binary)
  throw new Error(
    "Usage: node artifacts/relationship-native/production-lifecycle.mjs <zotero executable> [xpi path]",
  );
const xpi = resolve(
  repo,
  process.argv[3] || ".scaffold/build/citation-tracker.xpi",
);
const sha256 = createHash("sha256")
  .update(await readFile(xpi))
  .digest("hex");
const root = resolve(
  repo,
  ".scaffold/production-lifecycle",
  String(Date.now()),
);
const profile = join(root, "profile"),
  data = join(root, "data"),
  helper = join(root, "helper");
await mkdir(join(profile, "extensions"), { recursive: true });
await mkdir(data);
await mkdir(helper);
const id = "citation-tracker-production-probe@local";
await writeFile(
  join(helper, "manifest.json"),
  JSON.stringify({
    manifest_version: 2,
    name: "Isolated production lifecycle probe",
    version: "1.0",
    applications: {
      zotero: {
        id,
        update_url: "https://example.invalid/probe.json",
        strict_min_version: "6.999",
        strict_max_version: "10.*",
      },
    },
  }),
);
const template = await readFile(
  new URL("production-bootstrap.js.txt", import.meta.url),
  "utf8",
);
await writeFile(
  join(helper, "bootstrap.js"),
  `const probeConfig = ${JSON.stringify({ root, profile, data, xpi })};\n${template}`,
);
const prefs = {
  "extensions.zotero.firstRun.skipFirefoxProfileAccessCheck": true,
  "extensions.zotero.firstRunGuidance": false,
  "extensions.zotero.firstRun2": false,
  "extensions.zoteroWinWordIntegration.skipInstallation": true,
  "extensions.zoteroOpenOfficeIntegration.skipInstallation": true,
  "extensions.zotero.httpServer.enabled": false,
  "extensions.zotero.automaticScraperUpdates": false,
  "extensions.zotero.citationtracker.checkMode": "manual",
  "extensions.zotero.citationtracker.syncMode": "manual",
  "extensions.enabledScopes": 5,
  "extensions.experiments.enabled": true,
  "devtools.debugger.remote-enabled": true,
  "devtools.debugger.remote-websocket": false,
  "devtools.debugger.prompt-connection": false,
  "extensions.startupScanScopes": 15,
  "extensions.autoDisableScopes": 0,
  "extensions.update.enabled": false,
  "extensions.installDistroAddons": false,
  "xpinstall.signatures.required": false,
  "app.update.enabled": false,
};
await writeFile(
  join(profile, "user.js"),
  Object.entries(prefs)
    .map(
      ([key, value]) =>
        `user_pref(${JSON.stringify(key)}, ${JSON.stringify(value)});`,
    )
    .join("\n"),
);
console.log(`Isolated evidence directory: ${root}`);
const results = [];
for (const phase of [
  "install",
  "cold-restart",
  "reinstall",
  "reinstalled-restart",
]) {
  await writeFile(join(root, "phase.json"), JSON.stringify({ phase }));
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  await new Promise((done, reject) => {
    let finished = false;
    const child = spawn(
      binary,
      [
        "-no-remote",
        "-profile",
        profile,
        "--dataDir",
        data,
        "--purgecaches",
        "-start-debugger-server",
        String(port),
      ],
      {
        windowsHide: true,
        stdio: "ignore",
      },
    );
    console.log(`${phase}: owned PID ${child.pid}`);
    const deadline = setTimeout(() => {
      // Only this exact child, never taskkill by executable name.
      child.kill();
      finished = true;
      reject(new Error(`${phase}: timed out; inspect the isolated profile`));
    }, 120000);
    child.once("error", (error) => {
      clearTimeout(deadline);
      reject(error);
    });
    void installProbe(port, helper).catch((error) => {
      finished = true;
      clearTimeout(deadline);
      reject(error);
    });
    child.once("exit", (code) => {
      // Windows may detach the launcher before its actual profile process exits.
      if (code !== 0) {
        clearTimeout(deadline);
        reject(new Error(`${phase}: child exit ${code}`));
      }
    });
    void (async () => {
      while (!finished) {
        try {
          const result = JSON.parse(
            await readFile(join(root, `${phase}.json`), "utf8"),
          );
          if (result.processID) {
            while (!finished) {
              try {
                process.kill(result.processID, 0);
              } catch {
                break;
              }
              await new Promise((resolve) => setTimeout(resolve, 200));
            }
          }
          clearTimeout(deadline);
          done();
          return;
        } catch (error) {
          if (error.code !== "ENOENT") {
            clearTimeout(deadline);
            reject(error);
            return;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    })();
  });
  const result = JSON.parse(
    await readFile(join(root, `${phase}.json`), "utf8"),
  );
  results.push(result);
  console.log(JSON.stringify(result));
  await writeFile(
    join(root, "results.json"),
    JSON.stringify({ sha256, results }, null, 2),
  );
  if (!result.ok) throw new Error(`${phase}: ${result.error}`);
}
console.log(
  "Production installation, cold restart and same-version reinstallation checks passed.",
);

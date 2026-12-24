// Run explicitly; serves only a synthetic SVG probe on the loopback interface.
import { build } from "esbuild";
import console from "node:console";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
const output = ".scaffold/relationship-tests/renderer-probe.js";
await mkdir(".scaffold/relationship-tests", { recursive: true });
await build({
  entryPoints: ["artifacts/citation-map/renderer-probe.ts"],
  bundle: true,
  format: "iife",
  platform: "browser",
  outfile: output,
});
const html = `<!doctype html><meta charset="utf-8"><title>Citation Map renderer probe</title><link rel="stylesheet" href="/map.css"><style>html,body{margin:0;height:100%}#paper-map{height:100vh}#canvas{height:100%;width:100%}#status{min-height:3em}</style><div id="paper-map"><header><h1>Synthetic renderer probe</h1><button data-size="20">20 nodes</button><button data-size="100">100 nodes</button><button data-size="200">200 nodes</button><button data-size="201">201 nodes</button><button id="fit">Fit</button><button id="theme">Theme</button></header><main><div id="canvas"></div></main><footer id="status" role="status"></footer></div><script src="/probe.js"></script>`;
const server = createServer(async (request, response) => {
  try {
    const path =
      request.url === "/probe.js"
        ? output
        : request.url === "/map.css"
          ? "addon/content/paperMap.css"
          : undefined;
    response.setHeader(
      "Content-Type",
      path?.endsWith(".js")
        ? "text/javascript"
        : path?.endsWith(".css")
          ? "text/css"
          : "text/html",
    );
    response.end(path ? await readFile(path) : html);
  } catch {
    response.writeHead(500);
    response.end("Probe build unavailable");
  }
});
server.listen(0, "127.0.0.1", () =>
  console.log(`http://127.0.0.1:${server.address().port}`),
);

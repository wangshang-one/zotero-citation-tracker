import { assert } from "chai";
import type {
  PdfFile,
  PaperPath,
  PaperPlaces,
  PaperStopReason,
  ReadingPort,
} from "../src/modules/paperData/contract";
import {
  type PaperLibrary,
  type PaperPictures,
  type PaperService,
  type PaperServiceParts,
  type PaperText,
  type SubmitInput,
  type ZoteroPaper,
  type StartPaperService,
  SERVICE_PATH,
} from "../src/modules/paperData/serviceContract";
import { createPaperKeys } from "../src/modules/paperData/paperKeys";
import { startPaperService } from "../src/modules/paperData/paperService";
import {
  A,
  B,
  DATASET,
  PDF,
  SNAPSHOT,
  environment,
  prepared,
  cleanup,
  close,
  file,
  now,
  point,
  addressLook,
} from "./paperDataFixtures";

export const start: StartPaperService = startPaperService;

export const noPictures: PaperPictures = {
  async draw() {
    throw new Error("This fixture does not draw pictures");
  },
  stop() {},
};

export function fixturePlaces(
  paths: PaperPath[],
  has: (path: PaperPath) => boolean,
): PaperPlaces {
  return new Map(
    paths.map((path) => [path, { kind: has(path) ? "here" : "gone" }]),
  );
}

/** Reproduce each refusal of the package 1 opening without using live Zotero files. */
export async function stopPaperOpening(
  env: Awaited<ReturnType<typeof environment>>,
  reason: PaperStopReason,
) {
  const { store } = await prepared(env);
  if (reason === "locked") return () => close(store);
  await close(store);
  const db = file(env, "database");
  switch (reason) {
    case "newer": {
      const { Sqlite } = ChromeUtils.importESModule(
        "resource://gre/modules/Sqlite.sys.mjs",
      ) as unknown as {
        Sqlite: {
          openConnection(options: { path: string }): Promise<{
            execute(sql: string): Promise<unknown>;
            close(): Promise<void>;
          }>;
        };
      };
      const connection = await Sqlite.openConnection({ path: db });
      try {
        await connection.execute("PRAGMA user_version = 1000000");
      } finally {
        await connection.close();
      }
      break;
    }
    case "damaged":
      await IOUtils.writeUTF8(db, "Not a SQLite database");
      await IOUtils.writeUTF8(file(env, "log"), "Incomplete log");
      break;
    case "disk-full": {
      const log = file(env, "log");
      const complete = (await IOUtils.readUTF8(log)).trimEnd().split("\n");
      await IOUtils.writeUTF8(log, complete.slice(0, -1).join("\n") + "\n");
      // Simulate quota exhaustion at the real repair boundary without filling the disk.
      env.onStep = async (step) => {
        if (step === "before-repair")
          throw new DOMException("Fixture quota", "QuotaExceededError");
      };
      break;
    }
    case "no-access":
      await IOUtils.setPermissions(db, 0o444);
      return () => IOUtils.setPermissions(db, 0o644);
  }
  return async () => {
    delete env.onStep;
  };
}

export function keyStorage(initial = "") {
  let value = initial;
  return {
    read: () => value,
    write: (text: string) => {
      value = text;
    },
  };
}

export function latch() {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { pending, release };
}

export async function within<T>(
  pending: Promise<T>,
  label: string,
  ms = 8000,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + " timed out")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** A dependency can pause after capturing its answer and before returning it. */
export function gate() {
  const entered = latch();
  const resume = latch();
  return {
    entered: () => within(entered.pending, "dependency reached"),
    release: resume.release,
    async hold() {
      entered.release();
      await resume.pending;
    },
  };
}

interface RequestOptions {
  headers?: Record<string, string | null>;
  path?: string;
  verb?: string;
  rawBody?: string;
}

/** Direct TCP preserves test headers and sends UTF-8 bytes. No redirects or remote host. */
export async function wire(
  port: number,
  key: string | null,
  message: unknown,
  options: RequestOptions = {},
) {
  const body = options.rawBody ?? JSON.stringify(message);
  const bytes = new TextEncoder().encode(body);
  const headers = {
    Host: "127.0.0.1:" + port,
    Connection: "close",
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    Authorization: key === null ? null : "Bearer " + key,
    "Content-Length": String(bytes.length),
    ...options.headers,
  };
  const head = [
    (options.verb ?? "POST") +
      " " +
      (options.path ?? SERVICE_PATH) +
      " HTTP/1.0",
    ...Object.entries(headers).flatMap(([name, value]) =>
      value === null ? [] : [name + ": " + value],
    ),
    "",
    "",
  ].join("\r\n");
  let data = head;
  for (let index = 0; index < bytes.length; index += 4096) {
    data += String.fromCharCode(...bytes.subarray(index, index + 4096));
  }
  const transport = Cc["@mozilla.org/network/socket-transport-service;1"]
    .getService(Ci.nsISocketTransportService)
    // Gecko accepts null here to select a direct connection with no DNS record.
    .createTransport([], "127.0.0.1", port, null!, null!);
  const input = transport.openInputStream(0, 0, 0);
  const output = transport.openOutputStream(0, 0, 0).QueryInterface!(
    Ci.nsIAsyncOutputStream,
  );
  const pump = Cc["@mozilla.org/network/input-stream-pump;1"].createInstance(
    Ci.nsIInputStreamPump,
  );
  const binary = Cc["@mozilla.org/binaryinputstream;1"].createInstance(
    Ci.nsIBinaryInputStream,
  );
  binary.setInputStream(input);
  let raw = "";
  try {
    await within(
      new Promise<void>((resolve, reject) => {
        pump.init(input, 0, 0, true);
        pump.asyncRead({
          onStartRequest() {},
          onDataAvailable(_request, _stream, _offset, count) {
            raw += binary.readBytes(count);
          },
          onStopRequest(_request, status) {
            if (raw || Components.isSuccessCode(status)) resolve();
            else reject(new Error("Loopback read failed: " + status));
          },
        });
        let position = 0;
        const write = () => {
          try {
            const chunk = data.slice(position, position + 4096);
            position += output.write(chunk, chunk.length);
          } catch (error) {
            if (
              (error as { result?: number }).result !==
              Cr.NS_BASE_STREAM_WOULD_BLOCK
            ) {
              reject(error);
              return;
            }
          }
          if (position < data.length)
            output.asyncWait(
              { onOutputStreamReady: write },
              0,
              0,
              Services.tm.currentThread,
            );
        };
        output.asyncWait(
          { onOutputStreamReady: write },
          0,
          0,
          Services.tm.currentThread,
        );
      }),
      "loopback HTTP response",
    );
  } finally {
    transport.close(Cr.NS_BINDING_ABORTED);
  }
  const split = raw.indexOf("\r\n\r\n");
  assert.isAtLeast(split, 0, "HTTP headers received");
  const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(raw)?.[1]);
  assert.isAtLeast(status, 100, "HTTP status received");
  const bodyBytes = raw.slice(split + 4);
  const dataBytes = Uint8Array.from(bodyBytes, (char) => char.charCodeAt(0));
  return {
    raw,
    status,
    bodyBytes,
    body: new TextDecoder("utf-8", { fatal: true }).decode(dataBytes),
  };
}

export const rpc = (method: string, params: unknown = {}, id = 0) => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});
export const call = (name: string, args: unknown = {}) =>
  rpc("tools/call", { name, arguments: args });

export interface RpcReply {
  jsonrpc: string;
  id: number | null;
  result?: { isError?: boolean; content: { type: string; text: string }[] };
  error?: { code: number; message: string };
}

export function tool<T>(
  response: Awaited<ReturnType<typeof wire>>,
  refused = false,
): T {
  assert.equal(response.status, 200);
  const answer = JSON.parse(response.body) as RpcReply;
  assert.equal(answer.jsonrpc, "2.0");
  assert.equal(answer.id, 0);
  assert.isUndefined(answer.error);
  assert.equal(Boolean(answer.result?.isError), refused);
  assert.lengthOf(answer.result!.content, 1);
  assert.equal(answer.result!.content[0].type, "text");
  return JSON.parse(answer.result!.content[0].text) as T;
}

export function unavailable(response: Awaited<ReturnType<typeof wire>>) {
  assert.deepEqual(tool(response, true), { refused: "not-available" });
  return response.bodyBytes;
}

export const nameOf = (path: PaperPath) =>
  path.startsWith("users/") ? path.split("/").at(-1)! : path;
export const pageRequest = (
  paper = nameOf(A),
  pdf = PDF.key,
  pages = [1],
  dataset = DATASET.name,
) => call("read_paper", { dataset, paper, pdf, pages });

export function draft(
  guide: string,
  overrides: Partial<SubmitInput> = {},
): SubmitInput {
  const { name, why, values } = point();
  const place = { pdf: PDF, page: 1, source: "text" } as const;
  return {
    dataset: DATASET.name,
    seen: [PDF],
    sources: [{ ...PDF, version: "published" }],
    paper: nameOf(A),
    run: "wire run",
    guide,
    points: [
      {
        name,
        why,
        values: {
          "operation-mode": {
            value: { kind: "choice", choice: "CW" },
            place: { ...place },
          },
          "gain-medium": {
            value: { kind: "text", text: "Nd:YAG" },
            place: { ...place },
          },
          "output-power": {
            value: values["output-power"].value,
            place,
          },
        },
      },
    ],
    ...overrides,
  };
}

export function draftAt(
  guide: string,
  paper: string,
  pdf: PdfFile,
  number: string,
) {
  const input = draft(guide, { paper });
  input.seen = [pdf];
  input.sources = [{ ...pdf, version: "published" }];
  const place = { pdf, page: 1, source: "text" } as const;
  for (const held of Object.values(input.points[0].values))
    held.place = { ...place };
  input.points[0].values["output-power"] = {
    value: { kind: "number", number, unit: "mW" },
    place,
  };
  return input;
}

export async function serviceFixture(
  tune?: (fixture: {
    parts: PaperServiceParts;
    library: PaperLibrary;
    text: PaperText;
    papers: Map<PaperPath, ZoteroPaper>;
  }) => void,
) {
  const env = await environment();
  const { store, dataset } = await prepared(env);
  const keys = createPaperKeys(keyStorage());
  const key = await keys.create("Claude");
  const otherKey = await keys.create("Codex");
  const papers = new Map<PaperPath, ZoteroPaper>(
    [A, B].map((path) => [
      path,
      {
        kind: "journalArticle",
        snapshot: { ...SNAPSHOT, title: "Released " + nameOf(path) },
        authors: [SNAPSHOT.firstAuthor],
        pdfs: [{ key: PDF.key, name: "Released PDF", added: "2027-01-01" }],
        sameDoi: [],
      },
    ]),
  );
  const library: PaperLibrary = {
    paper: async (path) => papers.get(path) ?? null,
    look: (paths) =>
      addressLook(fixturePlaces(paths, (path) => papers.has(path))),
    still: (path, pdfs) =>
      pdfs.every((pdf) =>
        papers.get(path)?.pdfs.some(({ key }) => key === pdf),
      ) && papers.has(path),
  };
  const text: PaperText = {
    md5: async (path, pdf) =>
      library.still(path, [pdf]) && pdf === PDF.key ? PDF.md5 : null,
    read: async (path, pdf) =>
      library.still(path, [pdf]) && pdf === PDF.key
        ? { md5: PDF.md5, pages: now().pages[0].pages }
        : null,
  };
  const notes: Parameters<PaperServiceParts["note"]>[0][] = [];
  const parts: PaperServiceParts = {
    port: 0,
    keys,
    library,
    text,
    pictures: noPictures,
    readings: (client): ReadingPort => store.readings(client),
    note: (line) => notes.push(line),
  };
  tune?.({ parts, library, text, papers });
  const service = await start(parts);
  services.add(service);
  const send = (
    message: unknown,
    token: string | null = key,
    options?: RequestOptions,
  ) => wire(service.port, token, message, options);
  return {
    service,
    send,
    key,
    otherKey,
    keys,
    notes,
    store,
    dataset,
    env,
    parts,
    papers,
  };
}

const services = new Set<PaperService>();
export async function cleanupService() {
  const errors: unknown[] = [];
  for (const service of services) {
    try {
      assert.equal(await service.close(), "closed");
    } catch (error) {
      errors.push(error);
    } finally {
      services.delete(service);
    }
  }
  try {
    await cleanup();
  } catch (error) {
    errors.push(error);
  }
  if (errors.length) throw new AggregateError(errors, "Paper service cleanup");
}

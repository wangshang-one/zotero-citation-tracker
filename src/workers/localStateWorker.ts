import { convertLegacyState } from "../modules/trackerStore/legacyConversion";
import { compareWithLegacyState } from "../modules/trackerStore/legacyComparison";
import {
  LegacyStateError,
  type ImportBatch,
  type LeftOut,
  type LegacyState,
  type StoredState,
} from "../modules/trackerStore/legacyImportContract";
import { measureStorageState } from "../modules/storageStateMetrics";
import { serializeSyncWorkerError } from "../modules/syncWorkerErrors";
import {
  LOCAL_STATE_COMPONENT_KEYS,
  type LocalStateWorkerPreparedComponents,
  type LocalStateWorkerRequest,
  type LocalStateWorkerResponse,
} from "../modules/localStateWorkerProtocol";
import type {
  LocalStateComponentKey,
  LocalStatePayload,
} from "../modules/localStateFiles";
import { validateLocalStatePayload } from "../modules/localStatePayloadValidation";
import { prepareItemCitationUpgrade } from "../modules/itemCitationUpgrade";

const worker = globalThis as unknown as {
  crypto: Crypto;
  onmessage: (event: MessageEvent) => void;
  postMessage(value: LocalStateWorkerResponse, transfer?: ArrayBuffer[]): void;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const hashPattern = /^[0-9a-f]{64}$/;
let loading: Partial<LocalStatePayload> | undefined;
let queue = Promise.resolve();

function componentKey(value: unknown): LocalStateComponentKey {
  if (
    typeof value !== "string" ||
    !LOCAL_STATE_COMPONENT_KEYS.includes(value as LocalStateComponentKey)
  ) {
    throw new TypeError("The local state component key is invalid.");
  }
  return value as LocalStateComponentKey;
}

function exactPayload(value: unknown): LocalStatePayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("The local state payload must be an object.");
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (
    keys.join("\u0000") !==
    [...LOCAL_STATE_COMPONENT_KEYS].sort().join("\u0000")
  ) {
    throw new TypeError(
      "The local state payload has missing or unknown fields.",
    );
  }
  for (const key of LOCAL_STATE_COMPONENT_KEYS) {
    if (typeof record[key] !== "string") {
      throw new TypeError(`The local state component '${key}' must be text.`);
    }
  }
  return record as LocalStatePayload;
}

function exactBuffer(value: unknown): ArrayBuffer {
  if (!(value instanceof ArrayBuffer)) {
    throw new TypeError("The local state component must be an ArrayBuffer.");
  }
  return value;
}

function expectedHash(value: unknown): string {
  if (typeof value !== "string" || !hashPattern.test(value)) {
    throw new TypeError("The expected component SHA-256 value is invalid.");
  }
  return value;
}

async function sha256(bytes: ArrayBuffer): Promise<string> {
  if (!worker.crypto?.subtle) {
    throw new Error("Native SHA-256 is unavailable in the local state worker.");
  }
  const digest = await worker.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function verifiedBytes(
  value: unknown,
  expected: unknown,
  key: LocalStateComponentKey,
): Promise<ArrayBuffer> {
  const bytes = exactBuffer(value);
  if ((await sha256(bytes)) !== expectedHash(expected)) {
    const error = new Error(
      `Local state component '${key}' failed SHA-256 verification.`,
    );
    error.name = "LocalStateComponentIntegrityError";
    throw error;
  }
  return bytes;
}

function respond(response: LocalStateWorkerResponse, transfer?: ArrayBuffer[]) {
  worker.postMessage(response, transfer);
}

interface LegacySession {
  state: LegacyState;
  stored: StoredState;
  leftOut: LeftOut[];
  conversion?: Iterator<ImportBatch>;
}

const imports = new Map<number, LegacySession>();

function handleLegacy(
  request: Extract<LocalStateWorkerRequest, { session: number }>,
): void {
  const { id, session, operation } = request;
  if (operation === "legacyBegin") {
    if (imports.has(session)) throw new Error("Import session already exists.");
    imports.set(session, {
      state: {
        ...request.source,
        payload: {} as LocalStatePayload,
        libraries: {},
        notInZotero: { items: [], collections: [] },
      },
      stored: { records: {}, cards: [], unreadCounts: {} },
      leftOut: [],
    });
    respond({ id, ok: true, operation });
    return;
  }
  if (operation === "legacyEnd") {
    imports.delete(session);
    respond({ id, ok: true, operation });
    return;
  }

  const active = imports.get(session);
  if (!active) throw new Error("No such import session.");
  if (operation === "legacyText") {
    const key = componentKey(request.key);
    active.state.payload[key] =
      (active.state.payload[key] ?? "") + request.text;
  } else if (operation === "legacyLibraries") {
    Object.assign(active.state.libraries, request.libraries);
  } else if (operation === "legacyBackup") {
    const backups = (active.state.settingBackups ??= {});
    backups[request.path] = (backups[request.path] ?? "") + request.text;
  } else if (operation === "legacyNotInZotero") {
    active.state.notInZotero.items.push(...(request.keys.items ?? []));
    active.state.notInZotero.collections.push(
      ...(request.keys.collections ?? []),
    );
  } else if (operation === "legacyLeftOut") {
    active.leftOut.push(...request.entries);
  } else if (operation === "legacyRows") {
    for (const kind of [
      "collections",
      "papers",
      "relationships",
      "works",
    ] as const) {
      const rows = request.rows[kind];
      if (rows)
        ((active.stored.records[kind] ??= []) as unknown[]).push(...rows);
    }
  } else if (operation === "legacyCards") {
    const card = (active.stored.cards[request.index] ??= {
      paper: request.card.paper,
      unread: [],
      unlisted: [],
    });
    card.unread.push(...request.card.unread);
    card.unlisted.push(...request.card.unlisted);
  } else if (operation === "legacyCounts") {
    Object.assign(active.stored.unreadCounts, request.counts);
  } else if (operation === "legacyNext") {
    active.conversion ??= convertLegacyState(active.state)[Symbol.iterator]();
    const next = active.conversion.next();
    respond({
      id,
      ok: true,
      operation,
      batch: next.done ? undefined : next.value,
    });
    return;
  } else if (operation === "legacyCompare") {
    respond({
      id,
      ok: true,
      operation,
      differences: compareWithLegacyState(
        active.state,
        active.stored,
        active.leftOut,
      ),
    });
    return;
  }
  respond({ id, ok: true, operation });
}

async function handle(request: LocalStateWorkerRequest): Promise<void> {
  if (!Number.isSafeInteger(request.id) || request.id < 1) {
    throw new TypeError("The local state worker request ID is invalid.");
  }
  if ("session" in request) {
    handleLegacy(request);
    return;
  }
  const { id, operation } = request;
  if (operation === "measureStorage") {
    respond({
      id,
      ok: true,
      operation,
      metrics: measureStorageState(exactPayload(request.payload)),
    });
    return;
  }
  if (operation === "upgradeCitations") {
    const payload = prepareItemCitationUpgrade(
      exactPayload(request.payload),
      request.libraries,
    );
    validateLocalStatePayload(payload);
    respond({ id, ok: true, operation, payload });
    return;
  }
  if (operation === "ping") {
    respond({ id, ok: true, operation });
    return;
  }
  if (operation === "prepare") {
    const payload = exactPayload(request.payload);
    const summary = validateLocalStatePayload(payload);
    const components = {} as LocalStateWorkerPreparedComponents;
    const transfer: ArrayBuffer[] = [];
    for (const key of LOCAL_STATE_COMPONENT_KEYS) {
      const bytes = encoder.encode(payload[key]).buffer;
      components[key] = { bytes, sha256: await sha256(bytes) };
      transfer.push(bytes);
    }
    respond({ id, ok: true, operation, components, summary }, transfer);
    return;
  }
  if (operation === "verifyComponent") {
    const key = componentKey(request.key);
    await verifiedBytes(request.bytes, request.expectedSha256, key);
    respond({ id, ok: true, operation, key });
    return;
  }
  if (operation === "beginLoad") {
    if (loading)
      throw new Error("A local state component load is already active.");
    loading = {};
    respond({ id, ok: true, operation });
    return;
  }
  if (operation === "loadComponent") {
    if (!loading) throw new Error("No local state component load is active.");
    const key = componentKey(request.key);
    if (key in loading) {
      throw new Error(`Local state component '${key}' was loaded twice.`);
    }
    const bytes = await verifiedBytes(
      request.bytes,
      request.expectedSha256,
      key,
    );
    loading[key] = decoder.decode(bytes);
    respond({ id, ok: true, operation, key });
    return;
  }
  if (operation === "finishLoad") {
    if (!loading) throw new Error("No local state component load is active.");
    const loaded = exactPayload(loading);
    const summary = validateLocalStatePayload(loaded);
    loading = undefined;
    respond({ id, ok: true, operation, payload: loaded, summary });
    return;
  }
  if (operation === "abortLoad") {
    loading = undefined;
    respond({ id, ok: true, operation });
    return;
  }
  throw new Error("The local state worker operation is unknown.");
}

worker.onmessage = ({ data }) => {
  const request = data as LocalStateWorkerRequest;
  queue = queue.then(async () => {
    try {
      await handle(request);
    } catch (error) {
      if (
        request.operation === "beginLoad" ||
        request.operation === "loadComponent" ||
        request.operation === "finishLoad"
      ) {
        loading = undefined;
      }
      respond({
        id: request.id,
        ok: false,
        error: {
          ...serializeSyncWorkerError(error),
          ...(error instanceof LegacyStateError
            ? { legacyReason: error.reason }
            : {}),
        },
      });
    }
  });
};

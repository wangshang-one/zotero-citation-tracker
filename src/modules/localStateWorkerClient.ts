import {
  LegacyStateError,
  type ImportBatch,
  type ImportEnvironment,
  type LeftOut,
  type LegacyState,
  type StoredState,
} from "./trackerStore/legacyImportContract";
import { LOCAL_STATE_COMPONENT_KEYS } from "./localStateFiles";
import { restoreSyncWorkerError } from "./syncWorkerErrors";
import type {
  LocalStateComponentDescriptor,
  LocalStateComponentKey,
  LocalStatePayload,
} from "./localStateFiles";
import type {
  LocalStateComponentVerifier,
  LocalStateGenerationIo,
  PreparedLocalStateComponents,
  PublishedLocalStateGeneration,
} from "./localStateGenerationStore";
import {
  LOCAL_STATE_CURRENT_FILE,
  readLocalStateGenerationFromPointerFile,
} from "./localStateGenerationStore";
import type { LocalStatePayloadSummary } from "./localStatePayloadValidation";
import {
  LOCAL_STATE_WORKER_TIMEOUT_MS,
  LOCAL_STATE_WORKER_URL,
  type LocalStateWorkerRequest,
  type LocalStateWorkerRequestWithoutId,
  type LocalStateWorkerResponse,
  type LocalStateWorkerSuccess,
} from "./localStateWorkerProtocol";

/**
 * What this client needs from the window that owns the worker. A chrome
 * window has all three, but the DOM `Window` type does not declare
 * `ChromeWorker`, so the caller states the shape rather than casting the
 * window to `any`.
 */
export interface LocalStateWorkerWindow {
  ChromeWorker: new (url: string) => ChromeWorker;
  setTimeout(handler: () => void, timeout: number): number;
  clearTimeout(handle: number): void;
}

interface PendingRequest {
  resolve(response: LocalStateWorkerSuccess): void;
  reject(error: Error): void;
  timer: number;
}

export interface PreparedLocalStatePayload {
  components: PreparedLocalStateComponents;
  summary: LocalStatePayloadSummary;
}

export interface LoadedLocalStatePayload {
  payload: LocalStatePayload;
  summary: LocalStatePayloadSummary;
}

export interface LoadedLocalStateGeneration extends LoadedLocalStatePayload {
  generation: PublishedLocalStateGeneration;
}

export interface LocalStateWorkerLoadClient {
  beginLoad(): Promise<void>;
  loadComponent(
    key: LocalStateComponentKey,
    bytes: Uint8Array<ArrayBuffer>,
    expected: LocalStateComponentDescriptor,
  ): Promise<void>;
  finishLoad(): Promise<LoadedLocalStatePayload>;
  abortLoad(): Promise<void>;
}

/** Transport/liveness failure, distinct from a rejected data-validation request. */
export class LocalStateWorkerTransportError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "LocalStateWorkerTransportError";
  }
}

export class LocalStateWorkerClosedError extends Error {
  constructor() {
    super("The local state worker client is closed.");
    this.name = "LocalStateWorkerClosedError";
  }
}

export class LocalStateWorkerClient {
  private readonly worker: ChromeWorker;
  private readonly pending = new Map<number, PendingRequest>();
  private sequence = 0;
  private legacySequence = 0;
  private closed = false;

  constructor(
    private readonly window: LocalStateWorkerWindow,
    url = LOCAL_STATE_WORKER_URL,
  ) {
    this.worker = new window.ChromeWorker(url);
    this.worker.onmessage = (event: Event) => {
      const response = (event as MessageEvent).data as LocalStateWorkerResponse;
      const request = this.pending.get(response.id);
      if (!request) return;
      this.window.clearTimeout(request.timer);
      this.pending.delete(response.id);
      if (response.ok) request.resolve(response);
      else {
        request.reject(
          response.error.legacyReason
            ? new LegacyStateError(
                response.error.legacyReason,
                response.error.message,
              )
            : restoreSyncWorkerError(response.error),
        );
      }
    };
    this.worker.onerror = (event) => {
      event.preventDefault();
      const message = (event as ErrorEvent).message;
      this.failAll(
        new LocalStateWorkerTransportError(
          message || "The local state worker failed.",
        ),
      );
      return true;
    };
  }

  private failAll(error: Error): void {
    for (const request of this.pending.values()) {
      this.window.clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
  }

  private request<T extends LocalStateWorkerSuccess>(
    request: LocalStateWorkerRequestWithoutId,
    transfer: ArrayBuffer[] = [],
  ): Promise<T> {
    if (this.closed) return Promise.reject(new LocalStateWorkerClosedError());
    const id = ++this.sequence;
    return new Promise<T>((resolve, reject) => {
      const timer = this.window.setTimeout(() => {
        this.pending.delete(id);
        reject(
          new LocalStateWorkerTransportError(
            `Local state worker '${request.operation}' timed out.`,
          ),
        );
      }, LOCAL_STATE_WORKER_TIMEOUT_MS);
      this.pending.set(id, {
        resolve: resolve as (response: LocalStateWorkerSuccess) => void,
        reject,
        timer,
      });
      try {
        this.worker.postMessage(
          { ...request, id } as LocalStateWorkerRequest,
          transfer,
        );
      } catch (error) {
        this.window.clearTimeout(timer);
        this.pending.delete(id);
        reject(
          new LocalStateWorkerTransportError(
            "The local state worker could not receive the request.",
            { cause: error },
          ),
        );
      }
    });
  }

  async measureStorage(payload: LocalStatePayload) {
    const result = await this.request<
      Extract<LocalStateWorkerSuccess, { operation: "measureStorage" }>
    >({ operation: "measureStorage", payload });
    return result.metrics;
  }

  async ping(): Promise<void> {
    await this.request({ operation: "ping" });
  }

  async prepare(
    payload: LocalStatePayload,
  ): Promise<PreparedLocalStatePayload> {
    const result = await this.request<
      Extract<LocalStateWorkerSuccess, { operation: "prepare" }>
    >({ operation: "prepare", payload });
    const components = Object.fromEntries(
      Object.entries(result.components).map(([key, component]) => [
        key,
        { bytes: new Uint8Array(component.bytes), sha256: component.sha256 },
      ]),
    ) as PreparedLocalStateComponents;
    return { components, summary: result.summary };
  }

  async upgradeCitations(
    payload: LocalStatePayload,
    libraries: Record<string, number>,
  ): Promise<LocalStatePayload> {
    const result = await this.request<
      Extract<LocalStateWorkerSuccess, { operation: "upgradeCitations" }>
    >({ operation: "upgradeCitations", payload, libraries });
    return result.payload;
  }

  async verifyComponent(
    key: LocalStateComponentKey,
    bytes: Uint8Array<ArrayBuffer>,
    expected: LocalStateComponentDescriptor,
  ): Promise<void> {
    const buffer = bytes.buffer;
    await this.request(
      {
        operation: "verifyComponent",
        key,
        bytes: buffer,
        expectedSha256: expected.sha256,
      },
      [buffer],
    );
  }

  async beginLoad(): Promise<void> {
    await this.request({ operation: "beginLoad" });
  }

  async loadComponent(
    key: LocalStateComponentKey,
    bytes: Uint8Array<ArrayBuffer>,
    expected: LocalStateComponentDescriptor,
  ): Promise<void> {
    const buffer = bytes.buffer;
    await this.request(
      {
        operation: "loadComponent",
        key,
        bytes: buffer,
        expectedSha256: expected.sha256,
      },
      [buffer],
    );
  }

  async finishLoad(): Promise<LoadedLocalStatePayload> {
    const result = await this.request<
      Extract<LocalStateWorkerSuccess, { operation: "finishLoad" }>
    >({ operation: "finishLoad" });
    return { payload: result.payload, summary: result.summary };
  }

  async abortLoad(): Promise<void> {
    await this.request({ operation: "abortLoad" });
  }

  private async sendLegacyState(
    session: number,
    state: LegacyState,
  ): Promise<void> {
    await this.request({
      operation: "legacyBegin",
      session,
      source: { generationId: state.generationId, revision: state.revision },
    });
    // A single component may contain almost the entire old generation.
    const SIZE = 256 * 1024;
    for (const key of LOCAL_STATE_COMPONENT_KEYS) {
      const text = state.payload[key];
      for (let offset = 0; offset < Math.max(1, text.length); offset += SIZE)
        await this.request({
          operation: "legacyText",
          session,
          key,
          text: text.slice(offset, offset + SIZE),
        });
    }
    let libraries: Record<string, string> = {};
    let count = 0;
    for (const key in state.libraries) {
      libraries[key] = state.libraries[key];
      if (++count === 1000) {
        await this.request({
          operation: "legacyLibraries",
          session,
          libraries,
        });
        libraries = {};
        count = 0;
      }
    }
    if (count)
      await this.request({ operation: "legacyLibraries", session, libraries });
    for (const [path, text] of Object.entries(state.settingBackups ?? {}))
      for (let offset = 0; offset < Math.max(1, text.length); offset += SIZE)
        await this.request({
          operation: "legacyBackup",
          session,
          path,
          text: text.slice(offset, offset + SIZE),
        });
    for (const kind of ["items", "collections"] as const) {
      const keys = state.notInZotero[kind];
      for (let offset = 0; offset < keys.length; offset += 1000)
        await this.request({
          operation: "legacyNotInZotero",
          session,
          keys: { [kind]: keys.slice(offset, offset + 1000) },
        });
    }
  }

  private async sendStoredState(
    session: number,
    stored: StoredState,
  ): Promise<void> {
    const size = 1000;
    for (const kind of [
      "collections",
      "papers",
      "relationships",
      "works",
    ] as const) {
      const rows = stored.records[kind] ?? [];
      for (let offset = 0; offset < rows.length; offset += size)
        await this.request({
          operation: "legacyRows",
          session,
          rows: { [kind]: rows.slice(offset, offset + size) },
        });
    }
    for (let index = 0; index < stored.cards.length; index++) {
      const { paper, unread, unlisted } = stored.cards[index];
      for (
        let offset = 0;
        offset < Math.max(1, unread.length, unlisted.length);
        offset += size
      )
        await this.request({
          operation: "legacyCards",
          session,
          index,
          card: {
            paper,
            unread: unread.slice(offset, offset + size),
            unlisted: unlisted.slice(offset, offset + size),
          },
        });
    }
    let counts: StoredState["unreadCounts"] = {};
    let count = 0;
    for (const path in stored.unreadCounts) {
      counts[path] = stored.unreadCounts[path];
      if (++count === size) {
        await this.request({ operation: "legacyCounts", session, counts });
        counts = {};
        count = 0;
      }
    }
    if (count)
      await this.request({ operation: "legacyCounts", session, counts });
  }

  private async *convertLegacy(state: LegacyState): AsyncIterable<ImportBatch> {
    const session = ++this.legacySequence;
    try {
      await this.sendLegacyState(session, state);
      while (true) {
        const result = await this.request<
          Extract<LocalStateWorkerSuccess, { operation: "legacyNext" }>
        >({ operation: "legacyNext", session });
        if (!result.batch) return;
        yield result.batch;
      }
    } finally {
      await this.request({ operation: "legacyEnd", session });
    }
  }

  private async compareLegacy(
    state: LegacyState,
    stored: StoredState,
    leftOut: readonly LeftOut[],
  ): Promise<string[]> {
    const session = ++this.legacySequence;
    try {
      await this.sendLegacyState(session, state);
      await this.sendStoredState(session, stored);
      for (let offset = 0; offset < leftOut.length; offset += 1000)
        await this.request({
          operation: "legacyLeftOut",
          session,
          entries: leftOut.slice(offset, offset + 1000),
        });
      const result = await this.request<
        Extract<LocalStateWorkerSuccess, { operation: "legacyCompare" }>
      >({ operation: "legacyCompare", session });
      return result.differences;
    } finally {
      await this.request({ operation: "legacyEnd", session });
    }
  }

  legacyImport(): ImportEnvironment["worker"] {
    return {
      convert: (state) => this.convertLegacy(state),
      compare: (state, stored, leftOut) =>
        this.compareLegacy(state, stored, leftOut),
    };
  }

  componentVerifier(): LocalStateComponentVerifier {
    return {
      verify: (key, bytes, expected) =>
        this.verifyComponent(key, bytes, expected),
    };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.worker.terminate();
    this.failAll(new LocalStateWorkerClosedError());
  }
}

export async function readCurrentLocalStateWithWorker(
  root: string,
  io: LocalStateGenerationIo,
  client: LocalStateWorkerLoadClient,
  pointerFile = LOCAL_STATE_CURRENT_FILE,
): Promise<LoadedLocalStateGeneration> {
  await client.beginLoad();
  let loaded: LoadedLocalStatePayload | undefined;
  try {
    const generation = await readLocalStateGenerationFromPointerFile(
      root,
      pointerFile,
      io,
      {
        verify: (key, bytes, expected) =>
          client.loadComponent(key, bytes, expected),
        finish: async () => {
          loaded = await client.finishLoad();
        },
      },
    );
    if (!loaded) {
      throw new Error("The local state worker did not finish loading state.");
    }
    return { generation, ...loaded };
  } catch (error) {
    try {
      await client.abortLoad();
    } catch (abortError) {
      Zotero.logError(abortError as Error);
    }
    throw error;
  }
}

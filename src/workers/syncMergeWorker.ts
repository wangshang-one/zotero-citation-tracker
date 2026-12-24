import { computeHostedMergeV2 } from "../modules/syncHostedMergeV2";
import { serializeSyncWorkerError } from "../modules/syncWorkerErrors";
import type {
  SyncMergeWorkerRequest,
  SyncMergeWorkerResponse,
} from "../modules/syncMergeWorkerProtocol";

const worker = globalThis as unknown as {
  onmessage(event: MessageEvent): void;
  postMessage(response: SyncMergeWorkerResponse): void;
};
worker.onmessage = ({ data }) => {
  const request = data as SyncMergeWorkerRequest;
  try {
    if (request.id !== 1 || request.operation !== "mergeHosted")
      throw new Error("Invalid sync merge worker request.");
    const started = Date.now();
    const result = computeHostedMergeV2(request.input);
    const computeMs = Date.now() - started;
    worker.postMessage({
      id: request.id,
      ok: true,
      operation: "mergeHosted",
      result,
      computeMs,
    });
  } catch (error) {
    worker.postMessage({
      id: request.id,
      ok: false,
      error: serializeSyncWorkerError(error),
    });
  }
};

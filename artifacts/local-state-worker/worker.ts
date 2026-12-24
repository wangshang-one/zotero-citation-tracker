// Isolated feasibility probe: no Zotero API, profile access or runtime wiring.
import { fixture } from "../local-state-stage-a/fixture";
import {
  parseSyncBundleV2,
  serializeSyncBundleV2,
} from "../../src/modules/syncBundleV2";
import {
  parseLocalCitationState,
  parseLocalMonitoringPreference,
} from "../../src/modules/localStateValidation";
import { validateLocalStatePayload } from "../../src/modules/localStatePayloadValidation";
import { sha256Hex } from "../../src/modules/syncHash";
import type { SyncApplyPreferencesV2 } from "../../src/modules/syncApplyV2";
import {
  LOCAL_STATE_COMPONENT_FILES,
  type LocalStateComponentKey,
  type LocalStatePayload,
} from "../../src/modules/localStateFiles";

type ProbeMessage =
  | {
      id: number;
      operation: "fixture";
      papers: number;
      nativeHash?: boolean;
      rawReadback?: boolean;
    }
  | { id: number; operation: "prepare"; revision: number }
  | {
      id: number;
      operation: "verify" | "verifyPrepared";
      bytes: ArrayBuffer;
      expectedHash?: string;
    }
  | {
      id: number;
      operation: "verifyScope";
      bytes: ArrayBuffer;
      scope: "outer" | "local" | "canonical" | "full";
    }
  | {
      id: number;
      operation: "validatePayloadScope";
      scope: "local" | "canonical" | "full";
    }
  | { id: number; operation: "prepareComponents" }
  | {
      id: number;
      operation: "verifyComponentDigest" | "loadComponent";
      key: LocalStateComponentKey;
      bytes: ArrayBuffer;
      expectedHash: string;
    }
  | { id: number; operation: "beginComponentLoad" | "finishComponentLoad" }
  | { id: number; operation: "equivalence"; bytes: ArrayBuffer };

const scope = globalThis as unknown as {
  crypto?: Crypto;
  onmessage: (event: { data: ProbeMessage }) => Promise<void>;
  postMessage(value: unknown, transfer?: ArrayBuffer[]): void;
};
let payload: SyncApplyPreferencesV2;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
// Only the two generations validated by this worker may use checksum-only readback.
const verifiedGenerations: {
  hash: string;
  byteHash?: string;
  revision: number;
}[] = [];
let useNativeHash = true;
let useRawReadback = true;
let loadingComponents: Partial<LocalStatePayload> | undefined;
const componentKeys = Object.keys(
  LOCAL_STATE_COMPONENT_FILES,
) as LocalStateComponentKey[];

async function byteHash(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (!scope.crypto?.subtle) throw new Error("Native digest is required");
  const digest = await scope.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function envelopeHash(content: string): Promise<string> {
  if (!useNativeHash || !scope.crypto?.subtle) return sha256Hex(content);
  return byteHash(encoder.encode(content));
}

function validate(value: SyncApplyPreferencesV2) {
  return validateLocalStatePayload(value);
}

function validateLocal(value: SyncApplyPreferencesV2) {
  parseLocalCitationState(value.citationState);
  parseLocalMonitoringPreference(value.monitoredPapers, "papers");
  parseLocalMonitoringPreference(value.monitoredCollections, "collections");
}

scope.onmessage = async ({ data }) => {
  const { id, operation } = data;
  try {
    if (operation === "fixture") {
      useNativeHash = data.nativeHash !== false;
      useRawReadback = data.rawReadback !== false;
      verifiedGenerations.length = 0;
      payload = fixture(data.papers);
      loadingComponents = undefined;
      const bytes = encoder.encode(JSON.stringify(payload));
      scope.postMessage(
        {
          id,
          bytes: bytes.buffer,
          hash: sha256Hex(decoder.decode(bytes)),
          nativeDigest:
            useNativeHash && typeof scope.crypto?.subtle?.digest === "function",
        },
        [bytes.buffer],
      );
    } else if (operation === "prepare") {
      validate(payload);
      const unsigned = { storageVersion: 1, revision: data.revision, payload };
      const body = JSON.stringify(unsigned);
      const hash = await envelopeHash(body);
      const bytes = encoder.encode(
        JSON.stringify({ ...unsigned, checksum: hash }),
      );
      verifiedGenerations.push({
        hash,
        byteHash: useRawReadback ? await byteHash(bytes) : undefined,
        revision: data.revision,
      });
      if (verifiedGenerations.length > 2) verifiedGenerations.shift();
      scope.postMessage({ id, bytes: bytes.buffer, hash }, [bytes.buffer]);
    } else if (
      operation === "verify" ||
      operation === "verifyPrepared" ||
      operation === "verifyScope"
    ) {
      if (operation === "verifyPrepared" && useRawReadback) {
        const known = verifiedGenerations.find(
          (generation) => generation.hash === data.expectedHash,
        );
        if (!known?.byteHash)
          throw new Error("Generation was not validated in this worker");
        // Exact bytes were produced only after full validation. Do not decode,
        // parse, or reserialize each readback of that same immutable file.
        if ((await byteHash(new Uint8Array(data.bytes))) !== known.byteHash)
          throw new Error("Prepared file bytes mismatch");
        scope.postMessage({ id, hash: known.hash, revision: known.revision });
        return;
      }
      const value = JSON.parse(decoder.decode(data.bytes));
      const { checksum, ...unsigned } = value;
      if ((await envelopeHash(JSON.stringify(unsigned))) !== checksum)
        throw new Error("Envelope checksum mismatch");
      if (operation === "verifyScope") {
        if (data.scope === "local" || data.scope === "full") {
          validateLocal(value.payload);
        }
        if (data.scope === "canonical" || data.scope === "full") {
          parseSyncBundleV2(value.payload.syncCanonicalState);
        }
      } else if (operation === "verifyPrepared") {
        if (
          checksum !== data.expectedHash ||
          !verifiedGenerations.some(
            (generation) => generation.hash === checksum,
          )
        )
          throw new Error("Generation was not validated in this worker");
      } else {
        validate(value.payload);
      }
      scope.postMessage({ id, hash: checksum, revision: value.revision });
    } else if (operation === "equivalence") {
      const content = decoder.decode(data.bytes);
      const bundle = parseSyncBundleV2(content);
      const canonical = serializeSyncBundleV2(bundle);
      scope.postMessage({
        id,
        serialized: canonical,
        hash: sha256Hex(canonical),
      });
    } else if (operation === "validatePayloadScope") {
      if (data.scope === "local" || data.scope === "full") {
        validateLocal(payload);
      }
      if (data.scope === "canonical" || data.scope === "full") {
        parseSyncBundleV2(payload.syncCanonicalState);
      }
      scope.postMessage({ id, scope: data.scope });
    } else if (operation === "prepareComponents") {
      const summary = validate(payload);
      const components = {} as Record<
        LocalStateComponentKey,
        { bytes: ArrayBuffer; sha256: string }
      >;
      const transfer: ArrayBuffer[] = [];
      for (const key of componentKeys) {
        const bytes = encoder.encode(payload[key]);
        components[key] = {
          bytes: bytes.buffer,
          sha256: await byteHash(bytes),
        };
        transfer.push(bytes.buffer);
      }
      scope.postMessage({ id, components, summary }, transfer);
    } else if (
      operation === "verifyComponentDigest" ||
      operation === "loadComponent"
    ) {
      const bytes = new Uint8Array(data.bytes);
      if ((await byteHash(bytes)) !== data.expectedHash) {
        throw new Error(`Component '${data.key}' digest mismatch`);
      }
      if (operation === "loadComponent") {
        if (!loadingComponents) throw new Error("Component load was not begun");
        if (data.key in loadingComponents) {
          throw new Error(`Component '${data.key}' was loaded twice`);
        }
        loadingComponents[data.key] = decoder.decode(bytes);
      }
      scope.postMessage({ id, key: data.key });
    } else if (operation === "beginComponentLoad") {
      loadingComponents = {};
      scope.postMessage({ id });
    } else if (operation === "finishComponentLoad") {
      if (!loadingComponents) throw new Error("Component load was not begun");
      if (
        Object.keys(loadingComponents).sort().join("\u0000") !==
        [...componentKeys].sort().join("\u0000")
      ) {
        throw new Error("Component load is incomplete");
      }
      const loaded = loadingComponents as LocalStatePayload;
      const summary = validateLocalStatePayload(loaded);
      payload = loaded;
      loadingComponents = undefined;
      scope.postMessage({ id, summary });
    } else {
      throw new Error("Unknown probe operation");
    }
  } catch (error) {
    scope.postMessage({
      id,
      error:
        error instanceof Error
          ? { name: error.name, message: error.message }
          : { name: "Error", message: String(error) },
    });
  }
};

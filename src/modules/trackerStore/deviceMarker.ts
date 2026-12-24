import { normalizeSyncUuid } from "../syncUuid";
import { claimKey } from "./claimKey";
import type { StoreEnvironment } from "./contract";

const pending = ((
  Zotero as unknown as {
    citationTrackerDeviceMarkers?: Map<string, Promise<string>>;
  }
).citationTrackerDeviceMarkers ??= new Map<string, Promise<string>>());

export function readDeviceId(environment: StoreEnvironment): Promise<string> {
  const key = claimKey(environment.deviceMarker);
  const active = pending.get(key);
  if (active) return active;
  const reading = readOrCreate(environment).finally(() => pending.delete(key));
  pending.set(key, reading);
  return reading;
}

async function readOrCreate(environment: StoreEnvironment): Promise<string> {
  try {
    const existing = normalizeSyncUuid(
      await IOUtils.readUTF8(environment.deviceMarker),
    );
    if (existing) return existing;
  } catch {
    // The marker is independent of the durable state.
  }
  const id = environment.randomId();
  await IOUtils.makeDirectory(PathUtils.parent(environment.deviceMarker)!, {
    createAncestors: true,
    ignoreExisting: true,
  });
  await IOUtils.writeUTF8(environment.deviceMarker, id, {
    flush: true,
    tmpPath: environment.deviceMarker + "." + id + ".tmp",
  });
  return id;
}

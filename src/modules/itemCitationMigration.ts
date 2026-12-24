import type { LocalStateRuntime } from "./localStateRuntime";
import type { LocalStateWorkerClient } from "./localStateWorkerClient";
import {
  LOCAL_STATE_COMPONENT_FILES,
  LOCAL_STATE_COMPONENT_KEYS,
} from "./localStateFiles";
import {
  LOCAL_STATE_DISK_RESERVE_BYTES,
  LocalStateCapacityError,
  type LocalStateGenerationIo,
} from "./localStateGenerationStore";

export async function upgradeItemCitationStorage(
  runtime: Pick<LocalStateRuntime, "readSnapshot" | "transact">,
  worker: Pick<
    LocalStateWorkerClient,
    "upgradeCitations" | "prepare" | "verifyComponent"
  >,
  root: string,
  io: LocalStateGenerationIo,
  libraries: Record<string, number>,
): Promise<void> {
  const source = runtime.readSnapshot();
  const next = await worker.upgradeCitations(source.payload, libraries);
  if (next.citationState === source.payload.citationState) return;
  const original = await worker.prepare(source.payload);
  const candidate = await worker.prepare(next);
  const bytes = [
    ...Object.values(original.components),
    ...Object.values(candidate.components),
  ].reduce((n, c) => n + c.bytes.byteLength, 0);
  const available = await io.availableBytes?.(root);
  if (
    available !== undefined &&
    available < bytes + LOCAL_STATE_DISK_RESERVE_BYTES
  )
    throw new LocalStateCapacityError(
      "Insufficient space for citation migration backup and candidate.",
    );
  const backup = io.join(
    root,
    "item-citation-v2-backups",
    source.generationId || `revision-${source.revision}`,
  );
  await io.makeDirectory(backup);
  const metadata = JSON.stringify({
    version: 1,
    revision: source.revision,
    generationId: source.generationId,
    components: Object.fromEntries(
      LOCAL_STATE_COMPONENT_KEYS.map((key) => [
        key,
        {
          sha256: original.components[key].sha256,
          byteLength: original.components[key].bytes.byteLength,
        },
      ]),
    ),
  });
  for (const key of LOCAL_STATE_COMPONENT_KEYS) {
    const path = io.join(backup, LOCAL_STATE_COMPONENT_FILES[key]);
    const component = original.components[key];
    if (!(await io.exists(path)))
      await io.write(path, component.bytes, {
        tmpPath: `${path}.tmp`,
        flush: true,
      });
    const readback = await io.read(path);
    if (readback.byteLength !== component.bytes.byteLength)
      throw new Error("Citation migration backup length differs.");
    await worker.verifyComponent(key, readback, {
      sha256: component.sha256,
      bytes: component.bytes.byteLength,
      file: LOCAL_STATE_COMPONENT_FILES[key],
    });
  }
  const manifest = io.join(backup, "source.json");
  const encoder = new TextEncoder(),
    decoder = new TextDecoder();
  if (!(await io.exists(manifest)))
    await io.write(manifest, encoder.encode(metadata), {
      tmpPath: `${manifest}.tmp`,
      flush: true,
    });
  if (decoder.decode(await io.read(manifest)) !== metadata)
    throw new Error("Citation migration backup metadata differs.");
  await runtime.transact((current) => {
    if (
      current.revision !== source.revision ||
      current.payload.citationState !== source.payload.citationState
    )
      throw new Error("Local state changed during citation migration.");
    return next;
  }, source.revision);
}

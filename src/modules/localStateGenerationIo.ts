import type { LocalStateGenerationIo } from "./localStateGenerationStore";

export const zoteroLocalStateGenerationIo: LocalStateGenerationIo = {
  join: (...parts) => PathUtils.join(...parts),
  exists: (path) => IOUtils.exists(path),
  async makeDirectory(path) {
    await IOUtils.makeDirectory(path, {
      createAncestors: true,
      ignoreExisting: true,
    });
  },
  async read(path) {
    return (await IOUtils.read(path)) as Uint8Array<ArrayBuffer>;
  },
  async write(path, bytes, options) {
    await IOUtils.write(path, bytes, options);
  },
  async removeDirectory(path) {
    await IOUtils.remove(path, { recursive: true, ignoreAbsent: true });
  },
  async listDirectory(path) {
    return await IOUtils.getChildren(path);
  },
  async availableBytes() {
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile);
    const available = Number(profile.diskSpaceAvailable);
    return Number.isSafeInteger(available) && available >= 0
      ? available
      : undefined;
  },
};

export function defaultLocalStateRootPath(): string {
  return PathUtils.join(
    PathUtils.profileDir,
    "citation-tracker",
    "local-state-v1",
  );
}

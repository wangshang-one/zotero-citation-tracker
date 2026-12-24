import { defaultLocalStateRootPath } from "./localStateGenerationIo";

export interface LocalStateDiskUsage {
  storedBytes: number;
  availableBytes: number | undefined;
}

export interface LocalStateDiskUsageIo {
  exists(path: string): Promise<boolean>;
  listDirectory(path: string): Promise<string[]>;
  stat(path: string): Promise<{ type?: string; size?: number }>;
  availableBytes(path: string): Promise<number | undefined>;
}

async function measurePath(
  path: string,
  io: LocalStateDiskUsageIo,
): Promise<number> {
  const info = await io.stat(path);
  if (info.type === "regular") return Math.max(0, Number(info.size) || 0);
  if (info.type !== "directory") return 0;
  let bytes = 0;
  for (const child of await io.listDirectory(path)) {
    bytes += await measurePath(child, io);
  }
  return bytes;
}

export async function measureLocalStateDiskUsage(
  root: string,
  io: LocalStateDiskUsageIo,
): Promise<LocalStateDiskUsage> {
  const storedBytes = (await io.exists(root)) ? await measurePath(root, io) : 0;
  return {
    storedBytes,
    availableBytes: await io.availableBytes(root),
  };
}

export async function measureCurrentLocalStateDiskUsage(): Promise<LocalStateDiskUsage> {
  const profile = Services.dirsvc.get("ProfD", Ci.nsIFile);
  return measureLocalStateDiskUsage(defaultLocalStateRootPath(), {
    exists: (path) => IOUtils.exists(path),
    listDirectory: (path) => IOUtils.getChildren(path),
    stat: (path) => IOUtils.stat(path),
    availableBytes: async () => {
      const available = Number(profile.diskSpaceAvailable);
      return Number.isSafeInteger(available) && available >= 0
        ? available
        : undefined;
    },
  });
}

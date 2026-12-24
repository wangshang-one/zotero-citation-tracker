import { TrackerReadError, type TrackerReadCacheIO } from "./trackerReadFacade";
/** Exact cache names only. No enumeration, directory creation or writes.
 * Ports are injectable for isolated host acceptance, never from a remote query. */
export function nativeTrackerCacheIO(
  ports = {
    root: () =>
      PathUtils.join(
        PathUtils.profileDir,
        "citation-tracker",
        "openalex-results-v1",
      ),
    join: (root: string, name: string) => PathUtils.join(root, name),
    stat: (path: string) => IOUtils.stat(path),
    read: (path: string, maxBytes: number) => IOUtils.read(path, { maxBytes }),
  },
): TrackerReadCacheIO {
  const path = (name: string) => {
    if (
      !/^(?:W[1-9]\d{0,19}|L[1-9]\d*-[A-Z0-9]{8}-W[1-9]\d{0,19})\.json$/.test(
        name,
      )
    )
      throw new TrackerReadError("INVALID_INPUT");
    return ports.join(ports.root(), name);
  };
  return {
    async stat(name, signal) {
      if (signal.aborted) throw new TrackerReadError("CANCELLED");
      try {
        const value = await ports.stat(path(name));
        if (
          !Number.isSafeInteger(value.size) ||
          value.size! < 0 ||
          !Number.isFinite(value.lastModified)
        )
          throw new TrackerReadError("PROVIDER_UNAVAILABLE");
        return {
          type: value.type === "regular" ? "file" : "other",
          size: value.size,
          version: JSON.stringify([
            value.lastModified,
            value.creationTime,
            value.size,
          ]),
        } as { type: "file" | "other"; size: number; version: string };
      } catch (error) {
        if ((error as { name?: string })?.name === "NotFoundError") return null;
        throw error;
      }
    },
    async read(name, { maxBytes, signal }) {
      if (signal.aborted) throw new TrackerReadError("CANCELLED");
      return ports.read(path(name), maxBytes);
    },
  };
}

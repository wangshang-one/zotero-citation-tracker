import { createSyncUuid } from "../syncUuid";
import type { StoreEnvironment } from "./contract";

export function defaultStoreEnvironment(): StoreEnvironment {
  const appData = Services.dirsvc.get(
    Zotero.isWin ? "LocalAppData" : Zotero.isMac ? "ULibDir" : "Home",
    Ci.nsIFile,
  ).path;
  const directory = Zotero.isWin
    ? appData
    : Zotero.isMac
      ? PathUtils.join(appData, "Application Support")
      : PathUtils.join(appData, ".local", "share");
  return {
    directory: PathUtils.join(Zotero.DataDirectory.dir, "citation-tracker"),
    deviceMarker: PathUtils.join(directory, "Citation Tracker", "device-id"),
    now: Date.now,
    randomId: createSyncUuid,
  };
}

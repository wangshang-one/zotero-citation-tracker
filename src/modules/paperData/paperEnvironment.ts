import { createSyncUuid } from "../syncUuid";
import type { PaperEnvironment } from "./contract";

export function defaultPaperEnvironment(): PaperEnvironment {
  return {
    directory: PathUtils.join(Zotero.DataDirectory.dir, "zotero-craft"),
    now: Date.now,
    randomId: createSyncUuid,
  };
}

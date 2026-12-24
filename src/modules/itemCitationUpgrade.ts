import type { LocalStatePayload } from "./localStateFiles";
import {
  parseItemCitationState,
  citationStateItemIdentity,
  type ItemCitationRecord,
} from "./itemCitationState";
import { parseSyncBundleV2, materializeSyncCitationsV2 } from "./syncBundleV2";
import { LocalStateValidationError } from "./localStateValidation";

/** Worker-only pure conversion. Library path mapping is captured using Zotero APIs. */
export function prepareItemCitationUpgrade(
  payload: LocalStatePayload,
  libraries: Record<string, number>,
): LocalStatePayload {
  const state = parseItemCitationState(payload.citationState);
  if (payload.citationState && JSON.parse(payload.citationState).version === 2)
    return payload;
  if (payload.syncCanonicalState) {
    const bundle = parseSyncBundleV2(payload.syncCanonicalState);
    for (const [path, citation] of Object.entries(
      materializeSyncCitationsV2(bundle),
    )) {
      const parts = path.split("/");
      const libraryID = libraries[parts.slice(0, 2).join("/")];
      if (!libraryID || parts[2] !== "items") continue;
      const key = parts[3];
      const identity = citationStateItemIdentity(libraryID, key);
      const existing = state.items[identity];
      const record: ItemCitationRecord = {
        seedOpenAlexId: citation.seedOpenAlexId,
        zoteroItem: existing?.zoteroItem || {
          libraryID,
          key,
          title: "",
          doi: "",
        },
        initializedAt: citation.initializedAt,
        lastCheckedAt: citation.lastCheckedAt,
        totalCount: citation.totalCount,
        seenWorkIds: Object.keys(citation.works).sort(),
        unreadWorkIds: Object.entries(citation.works)
          .filter(([, work]) => !work.read.value)
          .map(([id]) => id)
          .sort(),
      };
      if (existing) {
        const same =
          existing.seedOpenAlexId === record.seedOpenAlexId &&
          existing.initializedAt === record.initializedAt &&
          existing.lastCheckedAt === record.lastCheckedAt &&
          (existing.totalCount ?? existing.seenWorkIds.length) ===
            record.totalCount &&
          JSON.stringify([...existing.seenWorkIds].sort()) ===
            JSON.stringify(record.seenWorkIds) &&
          JSON.stringify([...(existing.unreadWorkIds || [])].sort()) ===
            JSON.stringify(record.unreadWorkIds);
        if (!same)
          throw new LocalStateValidationError(
            `Local and canonical citation history disagree for ${identity}. The original data was retained.`,
          );
      } else state.items[identity] = record;
    }
    state.recoveryPending = true;
  }
  const citationState = JSON.stringify(state);
  parseItemCitationState(citationState);
  return { ...payload, citationState };
}

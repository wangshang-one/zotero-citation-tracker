import {
  citationSeed,
  LocalStateValidationError,
  parseLocalCitationState,
  type LocalCitationSeedValue,
  type LocalCitationStateValue,
} from "./localStateValidation";
import { MAX_SYNC_PAPERS, normalizeSyncOpenAlexWorkId } from "./syncPrimitives";

export interface CitationItemIdentity {
  libraryID: number;
  key: string;
}
export interface ItemCitationRecord extends LocalCitationSeedValue {
  seedOpenAlexId: string;
  zoteroItem: NonNullable<LocalCitationSeedValue["zoteroItem"]>;
}
export interface ItemCitationState {
  version: 2;
  items: Record<string, ItemCitationRecord>;
  unboundLegacySeeds: Record<string, LocalCitationSeedValue>;
  recoveryPending: boolean;
}
export function citationStateItemIdentity(
  libraryID: number,
  key: string,
): string {
  return `${libraryID}:${key}`;
}
export function emptyItemCitationState(): ItemCitationState {
  return {
    version: 2,
    items: {},
    unboundLegacySeeds: {},
    recoveryPending: false,
  };
}
export function migrateCitationStateV1(
  legacy: LocalCitationStateValue,
): ItemCitationState {
  const state = emptyItemCitationState();
  for (const [seedOpenAlexId, seed] of Object.entries(legacy.seeds)) {
    const copiedSeed: LocalCitationSeedValue = {
      ...seed,
      seenWorkIds: [...seed.seenWorkIds],
      ...(seed.unreadWorkIds ? { unreadWorkIds: [...seed.unreadWorkIds] } : {}),
      ...(seed.zoteroItem ? { zoteroItem: { ...seed.zoteroItem } } : {}),
    };
    if (!seed.zoteroItem) {
      state.unboundLegacySeeds[seedOpenAlexId] = copiedSeed;
      continue;
    }
    const identity = citationStateItemIdentity(
      seed.zoteroItem.libraryID,
      seed.zoteroItem.key,
    );
    if (state.items[identity])
      throw new LocalStateValidationError(
        `Multiple legacy seeds refer to Zotero item ${identity}. Migration did not choose a history.`,
      );
    state.items[identity] = {
      ...copiedSeed,
      zoteroItem: { ...seed.zoteroItem },
      seedOpenAlexId,
    };
  }
  return state;
}
export function parseItemCitationState(content: string): ItemCitationState {
  if (!content) return emptyItemCitationState();
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    throw new LocalStateValidationError("Invalid citation state JSON.");
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new LocalStateValidationError("Invalid citation state object.");
  const root = raw as Record<string, unknown>;
  if (root.version === 1)
    return migrateCitationStateV1(parseLocalCitationState(content));
  if (
    root.version !== 2 ||
    Object.keys(root).sort().join() !==
      "items,recoveryPending,unboundLegacySeeds,version" ||
    typeof root.recoveryPending !== "boolean"
  )
    throw new LocalStateValidationError("Invalid item citation state schema.");
  const items = root.items;
  if (
    !items ||
    typeof items !== "object" ||
    Array.isArray(items) ||
    Object.keys(items).length > MAX_SYNC_PAPERS
  )
    throw new LocalStateValidationError("Invalid item citation state entries.");
  const state = emptyItemCitationState();
  state.recoveryPending = root.recoveryPending;
  for (const [identity, value] of Object.entries(items)) {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new LocalStateValidationError("Invalid citation item.");
    const { seedOpenAlexId, ...seedValue } = value as Record<string, unknown>;
    if (
      typeof seedOpenAlexId !== "string" ||
      normalizeSyncOpenAlexWorkId(seedOpenAlexId) !== seedOpenAlexId
    )
      throw new LocalStateValidationError("Invalid citation item seed ID.");
    const seed = citationSeed(seedValue, `citation items.${identity}`);
    if (
      !seed.zoteroItem ||
      identity !==
        citationStateItemIdentity(
          seed.zoteroItem.libraryID,
          seed.zoteroItem.key,
        )
    )
      throw new LocalStateValidationError(
        "Citation item identity does not match its record.",
      );
    state.items[identity] = {
      ...seed,
      zoteroItem: seed.zoteroItem,
      seedOpenAlexId,
    };
  }
  const legacy = parseLocalCitationState(
    JSON.stringify({ version: 1, seeds: root.unboundLegacySeeds }),
  );
  for (const seed of Object.values(legacy.seeds))
    if (seed.zoteroItem)
      throw new LocalStateValidationError(
        "Unbound history has an item binding.",
      );
  state.unboundLegacySeeds = legacy.seeds;
  if (
    Object.keys(state.items).length + Object.keys(legacy.seeds).length >
    MAX_SYNC_PAPERS
  )
    throw new LocalStateValidationError("Too many citation state records.");
  return state;
}
/** Verify old bytes without converting their storage format. */
export function validateCitationStateComponent(content: string): number {
  if (!content || JSON.parse(content).version === 1)
    return Object.keys(parseLocalCitationState(content).seeds).length;
  const state = parseItemCitationState(content);
  return (
    Object.keys(state.items).length +
    Object.keys(state.unboundLegacySeeds).length
  );
}
export function assertCitationWritesReady(state: ItemCitationState): void {
  if (state.recoveryPending)
    throw new LocalStateValidationError(
      "Complete manual synchronization to restore citation history before changing citation state.",
    );
}

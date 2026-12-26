import { normalizeOpenAlexWorkId } from "./citationIdentifiers";
import { getCitationUnreadStateIndex } from "./citationState";
import type {
  CitationUiChange,
  CitationUiChangeTarget,
} from "./citationUiInvalidation";
import {
  clearUnreadCitationActionIndex,
  rebuildUnreadCitationActionIndex,
  updateUnreadCitationActionIndex,
} from "./citationUnreadActions";
import {
  isCitationNotificationCovered,
  showCitationCenter,
} from "./resultsDialog";
import { getString } from "../utils/locale";
import { createNotification } from "../utils/notification";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";

export interface NewCitationNotificationTarget extends CitationUiChangeTarget {
  workIds: readonly string[];
}

export type UnreadCitationSnapshot = Map<string, Set<string>>;

const NOTIFICATION_DEBOUNCE_MS = 300;

let currentUnread: UnreadCitationSnapshot = new Map();
let pending = new Map<string, NewCitationNotificationTarget>();
let notificationTimer: ReturnType<typeof setTimeout> | undefined;
let initialized = false;

function paperIdentity(target: CitationUiChangeTarget): string {
  return `${target.libraryID}:${target.key}`;
}

export function snapshotUnreadCitations(
  targets?: readonly CitationUiChangeTarget[],
): UnreadCitationSnapshot {
  const snapshot: UnreadCitationSnapshot = new Map();
  for (const seed of getCitationUnreadStateIndex(targets).values()) {
    if (!seed.unreadWorkIds.length) continue;
    snapshot.set(
      paperIdentity(seed.zoteroItem),
      new Set(seed.unreadWorkIds.map(normalizeOpenAlexWorkId)),
    );
  }
  return snapshot;
}

export function updateUnreadCitationSnapshot(
  current: UnreadCitationSnapshot,
  targets: readonly CitationUiChangeTarget[] | undefined,
  changed: UnreadCitationSnapshot,
): UnreadCitationSnapshot {
  if (!targets?.length) return changed;
  const next = new Map(current);
  for (const target of targets) {
    const identity = paperIdentity(target);
    const unread = changed.get(identity);
    if (unread?.size) next.set(identity, unread);
    else next.delete(identity);
  }
  return next;
}

export function addedUnreadCitationTargets(
  previous: UnreadCitationSnapshot,
  current: UnreadCitationSnapshot,
): NewCitationNotificationTarget[] {
  const targets: NewCitationNotificationTarget[] = [];
  for (const [identity, workIds] of current) {
    const added = [...workIds].filter(
      (workId) => !previous.get(identity)?.has(workId),
    );
    if (!added.length) continue;
    const separator = identity.indexOf(":");
    const libraryID = Number(identity.slice(0, separator));
    const key = identity.slice(separator + 1);
    if (!Number.isSafeInteger(libraryID) || !key) continue;
    targets.push({ libraryID, key, workIds: added });
  }
  return targets;
}

function mergePendingTarget(target: NewCitationNotificationTarget): void {
  const identity = paperIdentity(target);
  const existing = pending.get(identity);
  pending.set(identity, {
    libraryID: target.libraryID,
    key: target.key,
    workIds: Array.from(
      new Set([
        ...(existing?.workIds || []),
        ...target.workIds.map(normalizeOpenAlexWorkId),
      ]),
    ),
  });
}

function showPendingNotification(): void {
  notificationTimer = undefined;
  const targets = [...pending.values()].filter(
    (target) => !isCitationNotificationCovered(target),
  );
  pending = new Map();
  // Only suppress targets actually displayed in the active center's viewport.
  if (targets.length) presentNewCitationNotification(targets);
}

/** Opens the first of the papers that Zotero still has on its unread citations, or
 * the list of unread papers without any of them. */
async function showNotifiedCitations(
  targets: readonly NewCitationNotificationTarget[],
): Promise<void> {
  let focusedItem: Zotero.Item | undefined;
  for (const { libraryID, key } of targets) {
    const item = Zotero.Items.getByLibraryAndKey(libraryID, key);
    if (!item || item.deleted) continue;
    focusedItem = item;
    break;
  }
  await showCitationCenter({ focusedItem, unread: true });
}

/**
 * A background check must never take the focus. Nothing here was requested by
 * the user, so this reports through a notification that is not activated. Only a
 * click on it opens the Citation Tracker. Unread state stays reachable through the
 * Citation Status column, the collection tree reminders and the paper context menu.
 */
export function presentNewCitationNotification(
  targets: readonly NewCitationNotificationTarget[],
): void {
  if (!Zotero.getMainWindow()) return;
  const citations = targets.reduce(
    (total, target) => total + target.workIds.length,
    0,
  );
  createNotification(
    `${addon.data.config.addonName} — ${getString(
      "notification-new-citations-title",
    )}`,
    8000,
    () =>
      void showNotifiedCitations(targets).catch((error: unknown) =>
        Zotero.logError(error as Error),
      ),
  )
    .createLine({
      type: "success",
      text: getString("notification-new-citations-summary", {
        args: { citations, papers: targets.length },
      }),
    })
    .show();
}

function queueNotification(
  targets: readonly NewCitationNotificationTarget[],
): void {
  for (const target of targets) mergePendingTarget(target);
  if (!pending.size) return;
  if (notificationTimer) clearTimeout(notificationTimer);
  notificationTimer = setTimeout(
    showPendingNotification,
    NOTIFICATION_DEBOUNCE_MS,
  );
}

export function initializeCitationNotifications(): void {
  if (initialized) return;
  currentUnread = snapshotUnreadCitations();
  initialized = true;
  void rebuildUnreadCitationActionIndex().catch((error: unknown) =>
    Zotero.logError(error as Error),
  );
}

export function handleCitationNotificationStateChange(
  change: CitationUiChange,
): void {
  if (
    change.kind === "check-status" ||
    change.kind === "library-scope" ||
    change.kind === "library-items" ||
    // The store's one notice of a publication says "monitoring" also when
    // unread counts changed with it.
    (change.kind === "monitoring" && !trackerStoreEnabled())
  ) {
    return;
  }

  const changedUnread = snapshotUnreadCitations(change.targets);
  const nextUnread = updateUnreadCitationSnapshot(
    currentUnread,
    change.targets,
    changedUnread,
  );
  if (initialized && change.kind === "hosted-state") {
    queueNotification(addedUnreadCitationTargets(currentUnread, nextUnread));
  }
  currentUnread = nextUnread;
  initialized = true;
  if (change.kind === "hosted-state") {
    void rebuildUnreadCitationActionIndex().catch((error: unknown) =>
      Zotero.logError(error as Error),
    );
  } else if (change.kind === "citations") {
    void updateUnreadCitationActionIndex(change.targets, false).catch(
      (error: unknown) => Zotero.logError(error as Error),
    );
  } else {
    void updateUnreadCitationActionIndex(change.targets).catch(
      (error: unknown) => Zotero.logError(error as Error),
    );
  }
}

export function notifyAutomaticNewCitations(
  targets: readonly NewCitationNotificationTarget[],
): void {
  currentUnread = updateUnreadCitationSnapshot(
    currentUnread,
    targets,
    snapshotUnreadCitations(targets),
  );
  queueNotification(targets);
}

export function disposeCitationNotifications(): void {
  if (notificationTimer) clearTimeout(notificationTimer);
  notificationTimer = undefined;
  pending = new Map();
  currentUnread = new Map();
  initialized = false;
  clearUnreadCitationActionIndex();
}

import { normalizeOpenAlexWorkId } from "./citationIdentifiers";
import { getCitationAvailability } from "./citationCoverageState";
import { matchSavedWorksForNotice, savedWorksRequests } from "./savedWorks";
import {
  activeTrackerRuntime,
  subscribeTrackerStore,
  trackerCitations,
  trackerItemPath,
  trackerStoreRevision,
} from "./trackerStoreAccess";
import type {
  CitationUiChange,
  CitationUiChangeTarget,
} from "./citationUiInvalidation";
import {
  clearUnreadCitationActionIndex,
  rebuildUnreadCitationActionIndex,
} from "./citationUnreadActions";
import {
  isCitationNotificationCovered,
  showCitationCenter,
} from "./resultsDialog";
import { getString } from "../utils/locale";
import { createNotification } from "../utils/notification";

export interface NewCitationNotificationTarget extends CitationUiChangeTarget {
  workIds: readonly string[];
}

const NOTIFICATION_DEBOUNCE_MS = 300;

let pending = new Map<string, NewCitationNotificationTarget>();
let notificationTimer: ReturnType<typeof setTimeout> | undefined;
let initialized = false;

function paperIdentity(target: CitationUiChangeTarget): string {
  return `${target.libraryID}:${target.key}`;
}

function mergeTarget(
  into: Map<string, NewCitationNotificationTarget>,
  target: NewCitationNotificationTarget,
): void {
  const identity = paperIdentity(target);
  const existing = into.get(identity);
  into.set(identity, {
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

interface Collection {
  targets: Map<string, NewCitationNotificationTarget>;
}
let collecting: Collection | undefined;

async function announceUnread(group: Collection): Promise<void> {
  retry: while (collecting === group) {
    const requests = await matchSavedWorksForNotice();
    if (requests === false || collecting !== group) return;
    if (requests !== savedWorksRequests) continue;
    // A write can have settled while its projection is still being rebuilt.
    // Wait for publication even when the revision has already advanced.
    const projection = activeTrackerRuntime()?.projection;
    if (!projection || projection.summaries().kind === "failed") return;
    if (projection.summaries().kind === "pending") {
      await new Promise<void>((resolve) => {
        const unsubscribe = subscribeTrackerStore(() => {
          if (projection.summaries().kind === "pending") return;
          unsubscribe();
          resolve();
        });
      });
      continue;
    }

    // A new match can finish without a write during the lookup.
    const revision = trackerStoreRevision();
    const finds = group.targets;
    const targets: NewCitationNotificationTarget[] = [];
    for (const target of finds.values()) {
      const path = trackerItemPath(target.libraryID, target.key);
      if (!path) continue;
      const cards = await trackerCitations(path);
      if (collecting !== group || cards.kind === "failed") return;
      if (
        cards.kind === "pending" ||
        revision !== trackerStoreRevision() ||
        requests !== savedWorksRequests
      )
        continue retry;
      const unread = new Set(
        cards.value.filter((card) => card.unread).map((card) => card.work),
      );
      const workIds = target.workIds.filter((id) => unread.has(id));
      const current = { ...target, workIds };
      if (workIds.length && !isCitationNotificationCovered(current))
        targets.push(current);
    }
    if (finds !== group.targets) continue;
    // Read the item's DOI at presentation, including for papers whose cards
    // were read before another target's asynchronous read.
    const visible = targets.filter(({ libraryID, key }) => {
      const item = Zotero.Items.getByLibraryAndKey(libraryID, key);
      return !item || getCitationAvailability(item).kind !== "other-work";
    });
    if (visible.length) presentNewCitationNotification(visible);
    return;
  }
}

function showPendingNotification(): void {
  notificationTimer = undefined;
  const finds = pending;
  pending = new Map();
  if (collecting) {
    collecting.targets = new Map(collecting.targets);
    for (const target of finds.values())
      mergeTarget(collecting.targets, target);
    return;
  }
  const group: Collection = { targets: finds };
  collecting = group;
  void announceUnread(group)
    .finally(() => {
      if (collecting === group) collecting = undefined;
    })
    .catch((error: unknown) => Zotero.logError(error as Error));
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
 * click on it opens the Zotero Craft. Unread state stays reachable through the
 * Citation Status column, the collection tree reminders and the paper context menu.
 */
export function presentNewCitationNotification(
  targets: readonly NewCitationNotificationTarget[],
): void {
  if (!Zotero.getMainWindow()) return;
  const citations = new Set(
    targets.flatMap((target) => target.workIds.map(normalizeOpenAlexWorkId)),
  ).size;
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

export function notifyAutomaticNewCitations(
  targets: readonly NewCitationNotificationTarget[],
): void {
  if (!initialized) return;
  for (const target of targets) mergeTarget(pending, target);
  if (!pending.size) return;
  if (notificationTimer) clearTimeout(notificationTimer);
  notificationTimer = setTimeout(
    showPendingNotification,
    NOTIFICATION_DEBOUNCE_MS,
  );
}

export function initializeCitationNotifications(): void {
  if (initialized) return;
  initialized = true;
  void rebuildUnreadCitationActionIndex().catch((error: unknown) =>
    Zotero.logError(error as Error),
  );
}

export function handleCitationNotificationStateChange(
  change: CitationUiChange,
): void {
  if (change.kind === "hosted-state") {
    void rebuildUnreadCitationActionIndex().catch((error: unknown) =>
      Zotero.logError(error as Error),
    );
  }
}

export function disposeCitationNotifications(): void {
  if (notificationTimer) clearTimeout(notificationTimer);
  notificationTimer = undefined;
  pending = new Map();
  collecting = undefined;
  initialized = false;
  clearUnreadCitationActionIndex();
}

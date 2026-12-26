import { startTrackerReadRuntime } from "./modules/trackerReadRuntime";
import { trackerStoreEnabled } from "./utils/trackerStoreSwitch";
import type { RuntimeEnvironment } from "./modules/trackerStore/runtimeContract";
import {
  startMonitoringProjection,
  stopMonitoringProjection,
} from "./modules/monitoringProjection";
import {
  isPaperMonitored,
  monitorPapers,
  unmonitorPapers,
} from "./modules/monitoredPapers";
import { initializeMonitoringState } from "./modules/monitoringState";
import { disposeCitationDestinations } from "./modules/citationDestination";
import { citationImportOperations } from "./modules/citationImportOperations";
import {
  refreshTrackingColumn,
  refreshTrackingColumnTargets,
  unregisterTrackingColumn,
} from "./modules/trackingColumn";
import {
  startAutomaticCitationChecks,
  stopAutomaticCitationChecks,
} from "./modules/automaticCheck";
import { registerPrefsScripts } from "./modules/preferenceScript";
import {
  startAutomaticStateSync,
  stopAutomaticStateSync,
} from "./modules/syncAutomatic";
import { cleanupObsoleteRuntimePreferences } from "./modules/runtimePreferenceCleanup";
import { getString, initLocale } from "./utils/locale";
import { createNotification } from "./utils/notification";
import {
  restoreHostedSyncSession,
  stopHostedSyncSessionRuntime,
} from "./modules/supabaseRuntime";
import {
  startRealtimeStateSync,
  stopRealtimeStateSync,
} from "./modules/syncRealtime";
import {
  disposeLocalCitationLibraryIndex,
  initializeLocalCitationLibraryIndex,
} from "./modules/citationLibrary";
import {
  startLocalStateService,
  stopLocalStateService,
} from "./modules/localStateService";
import { LocalStatePreviousGenerationRecoveryRequiredError } from "./modules/localStateRuntime";
import {
  startLocalStateWithRetry,
  type LocalStateStartupDecision,
} from "./modules/localStateStartup";
import { runAsyncUiAction } from "./modules/asyncUiAction";
import {
  clearOpenAlexCredentialCache,
  initializeOpenAlexCredential,
} from "./modules/openAlexCredentialStore";
import {
  startOpenAlexHealthMonitoring,
  stopOpenAlexHealthMonitoring,
} from "./modules/openAlexHealth";
import {
  citationUiRefreshPlan,
  subscribeToReliableCitationUiChanges,
} from "./modules/citationUiInvalidation";
import {
  disposeCollectionTreeCitationBadges,
  initializeCollectionTreeCitationBadges,
  refreshCollectionTreeCitationBadges,
} from "./modules/collectionTreeCitationBadges";
import {
  registerMainWindowUi,
  startMainWindowUi,
  stopMainWindowUi,
  unregisterMainWindowUi,
} from "./modules/mainWindowUi";
import { RuntimeLifecycle } from "./modules/runtimeLifecycle";
import { RelationshipService } from "./modules/relationshipService";
import { openCenterPaper } from "./modules/referenceCenter";
import { relationshipDoi } from "./modules/relationshipData";
import { clearOpenAlexRequestAdmission } from "./modules/openalex";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "./modules/resultsDialog";
import {
  disposeCitationNotifications,
  handleCitationNotificationStateChange,
  initializeCitationNotifications,
} from "./modules/citationNotifications";
import {
  getPaperUnreadCitationAction,
  type PaperUnreadCitationAction,
} from "./modules/citationUnreadActions";
import {
  isCollectionMonitored,
  monitorCollections,
  unmonitorCollections,
} from "./modules/monitoredCollections";
import {
  getMenuContextCollections,
  type CollectionSelectionRow,
} from "./modules/zoteroSelection";
import { hydrateEffectiveMonitoredItems } from "./modules/effectiveMonitoring";
import {
  subscribeTrackerAvailability,
  trackerMonitoringSnapshot,
  trackerPaperMonitoringSource as paperMonitoringSource,
  trackerStoreRevision,
} from "./modules/trackerStoreAccess";
import {
  disposeCollectionMonitoringObserver,
  initializeCollectionMonitoringObserver,
} from "./modules/collectionMonitoringObserver";
import { getCitationCheckDiagnostic } from "./modules/citationCheckDiagnostics";
import {
  citationCoverageUnavailableMessage,
  getCitationAvailability,
} from "./modules/citationCoverageState";
import { recheckItemCitationAvailability } from "./modules/doi";
import { openAlexErrorMessage } from "./modules/openalex";
import { createZoteroAbortController } from "./modules/zoteroRuntime";
import {
  startSyncOperationRuntime,
  stopSyncOperationRuntime,
} from "./modules/syncOperation";
import { SYNC_SETTINGS } from "./modules/settingsPane";
import { paperCitationMenuState } from "./modules/citationPaperMenuModel";
import { releaseAllWindowMaterial } from "./modules/windowMaterial";
import {
  CENTER_VIEW_CHOICES,
  centerViewMenuLabel,
  centerViewNeedsDoi,
  type CenterViewChoice,
} from "./modules/citationCenterView";

const ITEM_MENU_ID = "zotero-citation-tracker-item-menu";
const COLLECTION_MENU_ID = "zotero-citation-tracker-collection-menu";
const MENU_ICON = "chrome://citationtracker/content/icons/favicon.png";
let unsubscribeCitationUiChanges: (() => void) | undefined;
let registeredMenuIDs: string[] = [];
const runtimeLifecycle = new RuntimeLifecycle(createZoteroAbortController);
let startupPromise: Promise<void> | undefined;

function setMenuLabel(
  context: _ZoteroTypes.MenuManager.BaseMenuContext,
  label: string,
): void {
  context.menuElem.setAttribute("label", label);
}

// The unread entries of the item menu (design F2): the count, the most recent
// unread citation and its two actions.

interface UnreadMenuEntryKind {
  /** The entry says something about the paper's citation cards. */
  cards?: true;
  /** The entry is in the submenu of the most recent unread citation. */
  submenu?: true;
  label?(count: number): string;
  /** The entry's name in a state without a value to show. */
  name?(): string;
  /** What the entry does with these values; undefined: nothing to act on. */
  command(
    item: Zotero.Item,
    action: PaperUnreadCitationAction,
  ): (() => void) | undefined;
}

/** One opening of the item menu, or of its part with the unread entries. */
interface UnreadMenuOpening {
  item: Zotero.Item | undefined;
  popup: EventTarget | null;
  entries: Set<UnreadMenuEntry>;
  ended: boolean;
  /** Draws every entry again, unless the opening is over. */
  redraw(read?: boolean): void;
  end(): void;
}

interface UnreadMenuEntry {
  kind: UnreadMenuEntryKind;
  opening: UnreadMenuOpening;
  context: _ZoteroTypes.MenuManager.BaseMenuContext;
  /** An entry shown once keeps its place until the menu closes. */
  shown: boolean;
  /** The entry has shown a current value in this opening. */
  valued: boolean;
  /** What the entry shows as enabled, and the store generation of that. */
  command?: () => void;
  revision: number;
}

let unreadMenuOpening: UnreadMenuOpening | undefined;
/** What each menu element shows. Zotero uses the elements again at the next
 * opening, which replaces the entry. */
const unreadMenuEntries = new WeakMap<Element, UnreadMenuEntry>();
const handledMenuCommands = new WeakSet<Event>();

const latestUnreadName = () => getString("menu-most-recent-unread-citation");

const UNREAD_MENU_ENTRIES = {
  separator: { command: () => () => undefined },
  count: {
    label: (count) => getString("menu-view-new-citations", { args: { count } }),
    command: (item) =>
      item.deleted
        ? undefined
        : () =>
            void runAsyncUiAction(() =>
              showCitationCenter({
                focusedItem: item,
                unread: true,
                view: "citations",
              }),
            ),
  },
  latest: {
    cards: true,
    label: latestUnreadName,
    name: latestUnreadName,
    command: (_item, { latest }) => (latest ? () => undefined : undefined),
  },
  official: {
    cards: true,
    submenu: true,
    label: () => getString("action-official-page"),
    name: () => getString("action-official-page"),
    command: (_item, { latest }) => launchCommand(latest?.officialUrl),
  },
  openAlex: {
    cards: true,
    submenu: true,
    label: () => getString("menu-open-in-openalex"),
    name: () => getString("menu-open-in-openalex"),
    command: (_item, { latest }) => launchCommand(latest?.openAlexUrl),
  },
} satisfies Record<string, UnreadMenuEntryKind>;

function launchCommand(url: string | null | undefined) {
  return url ? () => Zotero.launchURL(url) : undefined;
}

function beginUnreadMenuOpening(
  item: Zotero.Item | undefined,
  popup: EventTarget | null,
): UnreadMenuOpening {
  unreadMenuOpening?.end();
  const hidden = (event: Event) => {
    // The submenu's own popup also reports here.
    if (event.target === popup) opening.end();
  };
  const opening: UnreadMenuOpening = {
    item,
    popup,
    entries: new Set(),
    ended: false,
    redraw(read = true) {
      // Without a popup the end is not known: the opening counts while its
      // paper is selected.
      if (opening.ended || (!popup && selectedPaper() !== item)) return;
      for (const entry of opening.entries) {
        try {
          drawUnreadMenuEntry(entry, read);
        } catch (error) {
          Zotero.logError(error as Error);
        }
      }
    },
    end() {
      unsubscribe();
      if (!popup) return;
      opening.ended = true;
      popup.removeEventListener("popuphidden", hidden);
    },
  };
  popup?.addEventListener("popuphidden", hidden);
  // An opening that may be over follows each change, but reads no more cards.
  const unsubscribe = subscribeTrackerAvailability(() =>
    opening.redraw(Boolean(popup)),
  );
  return (unreadMenuOpening = opening);
}

/** Shows an unread entry in its opening, which begins with the first of them
 * and which the entries of the submenu join. */
function showUnreadMenuEntry(
  kind: UnreadMenuEntryKind,
  event: Event,
  context: _ZoteroTypes.MenuManager.BaseMenuContext,
): void {
  const item = selectedPaper();
  const popup = event.target ?? null;
  const elem = context.menuElem;
  let opening = unreadMenuOpening;
  if (
    !opening ||
    opening.ended ||
    (kind.submenu
      ? !opening.popup && opening.item !== item
      : opening.popup !== popup ||
        opening.item !== item ||
        unreadMenuEntries.get(elem)?.opening === opening)
  )
    opening = beginUnreadMenuOpening(item, kind.submenu ? null : popup);
  const earlier = unreadMenuEntries.get(elem);
  if (earlier) earlier.opening.entries.delete(earlier);
  const entry: UnreadMenuEntry = {
    kind,
    opening,
    context,
    shown: earlier?.opening === opening && earlier.shown,
    valued: earlier?.opening === opening && earlier.valued,
    revision: -1,
  };
  unreadMenuEntries.set(elem, entry);
  opening.entries.add(entry);
  drawUnreadMenuEntry(entry);
}

/**
 * Draws an entry from the present state. The count comes from the summary,
 * the other entries from the cards. A value that is not current keeps its
 * label with a visible "updating" mark, or shows only the mark; the entry is
 * then disabled. A submenu opened behind a marked entry is covered by that
 * mark: its entries are disabled without one of their own.
 */
function drawUnreadMenuEntry(entry: UnreadMenuEntry, read = true): void {
  const { kind, context, opening } = entry;
  const { item } = opening;
  const elem = context.menuElem;
  // Zotero holds the element weakly.
  if (!elem) return;
  const action = item
    ? getPaperUnreadCitationAction(
        item,
        kind.cards && read ? opening.redraw : undefined,
      )
    : null;
  const count = action?.unreadCount || 0;
  let availability = action?.countAvailability ?? "current";
  const zero = !count && availability === "current";
  if (kind.cards && !zero)
    availability = action?.latestAvailability ?? "current";
  const command =
    item && action && (kind.cards ? !zero : count)
      ? kind.command(item, action)
      : undefined;
  const current = availability === "current";
  const covered = kind.submenu && !entry.valued && Boolean(command);
  entry.command = current ? command : undefined;
  entry.revision = trackerStoreRevision();
  if (command || (!current && !kind.submenu)) entry.shown = true;
  entry.valued ||= Boolean(entry.command);
  elem.removeAttribute("data-unread-marker");
  for (const child of [...elem.children])
    if (child.hasAttribute("data-unread-marker")) child.remove();
  if (kind.label) {
    const doc = elem.ownerDocument;
    if (current || (availability === "updating" && command && doc)) {
      elem.setAttribute("label", kind.label(count));
      if (!current && !covered && doc) {
        const marker = doc.createElementNS(
          "http://www.w3.org/1999/xhtml",
          "span",
        );
        marker.setAttribute("data-unread-marker", "");
        marker.textContent = getString("unread-state-updating");
        elem.append(marker);
      }
    } else {
      const args = { label: kind.name?.() ?? "" };
      elem.setAttribute("data-unread-marker", "");
      elem.setAttribute(
        "label",
        availability === "updating"
          ? args.label
            ? getString("map-unread-pending", { args }).trim()
            : getString("unread-state-updating")
          : args.label
            ? getString("map-unread-unavailable", { args }).trim()
            : getString("unread-state-unavailable"),
      );
    }
  }
  context.setVisible(entry.shown);
  context.setEnabled(Boolean(entry.command));
}

/**
 * Runs what the entry shows. Zotero can leave the command listener of an
 * earlier opening on the element for a moment, so one activation can arrive
 * twice; and it arrives after the menu has closed. The one chosen paper may be
 * another by then, or in the bin: then nothing runs.
 */
function runUnreadMenuCommand(
  event: Event,
  context: _ZoteroTypes.MenuManager.BaseMenuContext,
): void {
  if (handledMenuCommands.has(event)) return;
  handledMenuCommands.add(event);
  const entry = unreadMenuEntries.get(context.menuElem);
  const item = entry?.opening.item;
  if (
    item &&
    !item.deleted &&
    item === selectedPaper() &&
    entry.revision === trackerStoreRevision()
  )
    entry.command?.();
}

/** The Open Citation Tracker entry, the same in the item and the collection
 * menu: one label, and the window opens on its Citations View. */
function openCenterMenuItem() {
  return {
    menuType: "menuitem" as const,
    onShowing: (
      _event: unknown,
      context: _ZoteroTypes.MenuManager.BaseMenuContext,
    ) => setMenuLabel(context, getString("menu-open-center")),
    onCommand: () =>
      void runAsyncUiAction(() => showCitationCenter({ view: "citations" })),
  };
}

function selectedPapers(): Zotero.Item[] {
  const items = Zotero.getActiveZoteroPane()?.getSelectedItems() ?? [];
  return items.filter((item) => item.isRegularItem());
}

function selectedPaper(): Zotero.Item | undefined {
  const items = selectedPapers();
  return items.length === 1 ? items[0] : undefined;
}

/** The one chosen paper that a window can open on this view. */
function openablePaper(choice: CenterViewChoice): Zotero.Item | undefined {
  const item = selectedPaper();
  if (!item || item.deleted) return undefined;
  return !centerViewNeedsDoi(choice) || localPaperMapDoi(item)
    ? item
    : undefined;
}

function hasPaperMonitoringMenuAction(items: Zotero.Item[]): boolean {
  if (items.length === 1) {
    return Boolean(
      paperCitationMenuState(paperMonitoringSource(items[0])).monitoringAction,
    );
  }
  return items.some((item) => {
    const action = paperCitationMenuState(
      paperMonitoringSource(item),
    ).monitoringAction;
    return action !== null;
  });
}

/** A Map view needs a usable DOI: the item menu's Map entries are enabled
 * by it (doc/archive/MAP_MERGE_PLAN.md, "Entry points"). */
function localPaperMapDoi(item?: Zotero.Item): string | undefined {
  if (!item || item.deleted || !item.isRegularItem()) return undefined;
  try {
    return relationshipDoi(String(item.getField("DOI") || ""));
  } catch {
    return undefined;
  }
}

function hasVisiblePaperSpecificAction(items: Zotero.Item[]): boolean {
  return items.length === 1 || hasPaperMonitoringMenuAction(items);
}

function recheckSelectedPaperCitations(): Promise<void> {
  const item = selectedPaper();
  if (!item) return Promise.resolve();
  return showCitationCenter({
    focusedItem: item,
    refreshFocused: true,
    view: "citations",
  });
}

function mainPromptWindow(): mozIDOMWindowProxy {
  return Zotero.getMainWindow() as unknown as mozIDOMWindowProxy;
}

function showCitationAvailabilityMessage(message: string): void {
  Services.prompt.alert(
    mainPromptWindow(),
    addon.data.config.addonName,
    message,
  );
}

function confirmCitationCheckNow(doi: string): boolean {
  const buttonFlags =
    (Services.prompt.BUTTON_POS_0! * Services.prompt.BUTTON_TITLE_IS_STRING!) |
    (Services.prompt.BUTTON_POS_1! * Services.prompt.BUTTON_TITLE_IS_STRING!) |
    Services.prompt.BUTTON_POS_1_IS_SECONDARY!;
  return (
    Services.prompt.confirmEx(
      mainPromptWindow(),
      addon.data.config.addonName,
      `${getString("citation-availability-found", {
        args: { doi },
      })}\n\n${getString("citation-availability-check-question")}`,
      buttonFlags,
      getString("action-check-now"),
      getString("action-not-now"),
      "",
      "",
      { value: false },
    ) === 0
  );
}

function confirmLocalStateStartupRetry(
  error: unknown,
): LocalStateStartupDecision {
  Zotero.logError(error as Error);
  if (error instanceof LocalStatePreviousGenerationRecoveryRequiredError) {
    const buttonFlags =
      (Services.prompt.BUTTON_POS_0! *
        Services.prompt.BUTTON_TITLE_IS_STRING!) |
      (Services.prompt.BUTTON_POS_1! *
        Services.prompt.BUTTON_TITLE_IS_STRING!) |
      Services.prompt.BUTTON_POS_1_IS_SECONDARY!;
    return Services.prompt.confirmEx(
      mainPromptWindow(),
      addon.data.config.addonName,
      getString("local-state-startup-previous-recovery", {
        args: {
          revision: error.previousRevision,
          committedAt: error.previousCommittedAt,
          reason:
            error.cause instanceof Error && error.cause.message
              ? error.cause.message
              : getString("local-state-startup-unknown-error"),
        },
      }),
      buttonFlags,
      getString("local-state-startup-restore-previous"),
      getString("action-cancel"),
      "",
      "",
      { value: false },
    ) === 0
      ? "restore-previous"
      : "cancel";
  }
  const reason =
    error instanceof Error && error.message
      ? error.message
      : getString("local-state-startup-unknown-error");
  const buttonFlags =
    (Services.prompt.BUTTON_POS_0! * Services.prompt.BUTTON_TITLE_IS_STRING!) |
    (Services.prompt.BUTTON_POS_1! * Services.prompt.BUTTON_TITLE_IS_STRING!) |
    Services.prompt.BUTTON_POS_1_IS_SECONDARY!;
  return Services.prompt.confirmEx(
    mainPromptWindow(),
    addon.data.config.addonName,
    getString("local-state-startup-failed", { args: { reason } }),
    buttonFlags,
    getString("local-state-startup-retry"),
    getString("action-cancel"),
    "",
    "",
    { value: false },
  ) === 0
    ? "retry"
    : "cancel";
}

async function recheckSelectedPaperAvailability(): Promise<void> {
  const item = selectedPaper();
  if (!item) return;
  let result: Awaited<ReturnType<typeof recheckItemCitationAvailability>>;
  try {
    result = await recheckItemCitationAvailability(item);
  } catch (error) {
    Zotero.logError(error as Error);
    showCitationAvailabilityMessage(
      `${getString("citation-availability-check-failed")}\n\n${openAlexErrorMessage(error)}`,
    );
    return;
  }

  if (result.kind === "unavailable") {
    showCitationAvailabilityMessage(
      result.reason === "openalex-not-found"
        ? `${getString("citation-availability-not-found", {
            args: { doi: result.doi },
          })}\n\n${getString("citation-availability-not-found-next")}`
        : `${getString("citation-availability-unavailable")}\n\n${citationCoverageUnavailableMessage(result.reason)}`,
    );
    return;
  }

  if (confirmCitationCheckNow(result.doi)) {
    await showCitationCenter({
      focusedItem: item,
      refreshFocused: true,
      view: "citations",
    });
  }
}

function selectedPaperNeedsAvailabilityRecheck(item: Zotero.Item): boolean {
  return getCitationAvailability(item).kind === "not-found";
}

function selectedPaperNeedsAvailabilityLookup(item: Zotero.Item): boolean {
  const availability = getCitationAvailability(item);
  return (
    availability.kind === "unverified" || availability.kind === "not-found"
  );
}

function showMonitoringStatus(text: string): void {
  createNotification(addon.data.config.addonName, 2800)
    .createLine({ text, type: "success" })
    .show();
}

function contextCollections(
  context: _ZoteroTypes.MenuManager.LibraryMenuContext,
): Zotero.Collection[] {
  const rows = (
    context as _ZoteroTypes.MenuManager.LibraryMenuContext & {
      collectionTreeRows?: CollectionSelectionRow[];
    }
  ).collectionTreeRows;
  return getMenuContextCollections(rows);
}

function collectionMenuLabel(
  collections: Zotero.Collection[],
  singular: Parameters<typeof getString>[0],
  plural: Parameters<typeof getString>[0],
): string {
  return getString(collections.length === 1 ? singular : plural, {
    args: { count: collections.length },
  });
}

function showCollectionMonitoringStatus(
  collections: Zotero.Collection[],
  monitored: boolean,
): void {
  showMonitoringStatus(
    collections.length === 1
      ? getString(
          monitored
            ? "monitor-status-collection-started"
            : "monitor-status-collection-stopped",
          { args: { name: collections[0].name } },
        )
      : getString(
          monitored
            ? "monitor-status-collections-started"
            : "monitor-status-collections-stopped",
          { args: { count: collections.length } },
        ),
  );
}

export function registerMenus(): void {
  if (registeredMenuIDs.length) return;
  const registered: string[] = [];
  try {
    const itemMenuID = Zotero.MenuManager.registerMenu({
      pluginID: addon.data.config.addonID,
      menuID: ITEM_MENU_ID,
      target: "main/library/item",
      menus: [
        {
          menuType: "submenu",
          icon: MENU_ICON,
          onShowing: (_event, context) => {
            setMenuLabel(context, addon.data.config.addonName);
            context.setVisible(selectedPapers().length > 0);
          },
          menus: [
            // Opening: the four views in the order the Center's own View
            // dropdown offers them, from one list (user decision
            // 2026-09-24, after the two menus and the dropdown had drifted
            // into different orders). They open one paper; with several
            // chosen they say so. A graph needs the paper's own DOI; a list
            // does not.
            ...CENTER_VIEW_CHOICES.map((choice) => ({
              menuType: "menuitem" as const,
              onShowing: (
                _event: Event,
                context: _ZoteroTypes.MenuManager.MenuContext,
              ) => {
                setMenuLabel(context, centerViewMenuLabel(choice));
                const enabled = Boolean(openablePaper(choice));
                context.setEnabled(enabled);
                const reason = enabled
                  ? ""
                  : selectedPapers().length > 1
                    ? getString("menu-select-one-paper")
                    : centerViewNeedsDoi(choice)
                      ? getString("map-requires-doi")
                      : "";
                if (reason)
                  context.menuElem.setAttribute("tooltiptext", reason);
                else context.menuElem.removeAttribute("tooltiptext");
              },
              // The choice of papers may be another one by now.
              onCommand: () =>
                void runAsyncUiAction(async () => {
                  const item = openablePaper(choice);
                  if (item) openCenterPaper(item, choice);
                }),
            })),
            {
              menuType: "separator",
              onShowing: (event, context) =>
                showUnreadMenuEntry(
                  UNREAD_MENU_ENTRIES.separator,
                  event,
                  context,
                ),
            },
            {
              menuType: "menuitem",
              onShowing: (event, context) =>
                showUnreadMenuEntry(UNREAD_MENU_ENTRIES.count, event, context),
              onCommand: runUnreadMenuCommand,
            },
            {
              menuType: "submenu",
              onShowing: (event, context) =>
                showUnreadMenuEntry(UNREAD_MENU_ENTRIES.latest, event, context),
              menus: [
                UNREAD_MENU_ENTRIES.official,
                UNREAD_MENU_ENTRIES.openAlex,
              ].map((kind) => ({
                menuType: "menuitem" as const,
                onShowing: (
                  event: Event,
                  context: _ZoteroTypes.MenuManager.MenuContext,
                ) => showUnreadMenuEntry(kind, event, context),
                onCommand: runUnreadMenuCommand,
              })),
            },
            {
              menuType: "separator",
              onShowing: (_event, context) =>
                context.setVisible(
                  hasVisiblePaperSpecificAction(selectedPapers()),
                ),
            },
            {
              menuType: "menuitem",
              onShowing: (_event, context) => {
                const item = selectedPaper();
                context.setVisible(Boolean(item));
                if (!item) return;
                const availability = getCitationAvailability(item);
                const diagnostic = getCitationCheckDiagnostic(item);
                if (availability.kind === "unsupported") {
                  setMenuLabel(
                    context,
                    getString("menu-citation-unavailable-patent"),
                  );
                  context.setEnabled(false);
                } else if (
                  availability.kind === "missing-doi" ||
                  availability.kind === "invalid-doi"
                ) {
                  setMenuLabel(
                    context,
                    getString("menu-citation-requires-doi"),
                  );
                  context.setEnabled(false);
                } else {
                  const needsAvailabilityRecheck =
                    selectedPaperNeedsAvailabilityRecheck(item);
                  const menuState = paperCitationMenuState(
                    paperMonitoringSource(item),
                  );
                  setMenuLabel(
                    context,
                    getString(
                      needsAvailabilityRecheck
                        ? "menu-recheck-availability"
                        : menuState.immediateAction === "refresh"
                          ? "menu-refresh-paper"
                          : diagnostic?.lastStatus === "failed"
                            ? "menu-retry-paper"
                            : "menu-check-paper",
                    ),
                  );
                  context.setEnabled(true);
                }
              },
              onCommand: () =>
                void runAsyncUiAction(() => {
                  const item = selectedPaper();
                  return item && selectedPaperNeedsAvailabilityLookup(item)
                    ? recheckSelectedPaperAvailability()
                    : recheckSelectedPaperCitations();
                }),
            },
            {
              menuType: "menuitem",
              onShowing: (_event, context) => {
                const items = selectedPapers();
                const singleAction =
                  items.length === 1
                    ? paperCitationMenuState(paperMonitoringSource(items[0]))
                        .monitoringAction
                    : null;
                setMenuLabel(
                  context,
                  getString(
                    items.length === 1
                      ? singleAction === "monitor-independent"
                        ? "menu-monitor-paper-independently"
                        : "menu-monitor-paper"
                      : "menu-monitor-papers",
                    { args: { count: items.length } },
                  ),
                );
                context.setVisible(
                  items.length === 1
                    ? singleAction === "monitor" ||
                        singleAction === "monitor-independent"
                    : items.some((item) =>
                        ["none", "unknown"].includes(
                          paperMonitoringSource(item),
                        ),
                      ),
                );
                // Until the monitored set is known, so is not whether these
                // papers are in it.
                context.setEnabled(!trackerMonitoringSnapshot().pending);
              },
              onCommand: () =>
                void runAsyncUiAction(async () => {
                  await monitorPapers(selectedPapers(), (items, covered) =>
                    showMonitoringStatus(
                      items.length === 1
                        ? getString(
                            covered.has(items[0])
                              ? "monitor-status-paper-independent-started"
                              : "monitor-status-paper-started",
                            {
                              args: { title: items[0].getDisplayTitle() },
                            },
                          )
                        : getString("monitor-status-papers-started", {
                            args: { count: items.length },
                          }),
                    ),
                  );
                }),
            },
            {
              menuType: "menuitem",
              onShowing: (_event, context) => {
                const items = selectedPapers();
                const singleAction =
                  items.length === 1
                    ? paperCitationMenuState(paperMonitoringSource(items[0]))
                        .monitoringAction
                    : null;
                setMenuLabel(
                  context,
                  getString(
                    items.length === 1
                      ? singleAction === "stop-independent"
                        ? "menu-stop-monitor-paper-independently"
                        : "menu-stop-monitor-paper"
                      : "menu-stop-monitor-papers",
                    { args: { count: items.length } },
                  ),
                );
                context.setVisible(
                  items.length === 1
                    ? singleAction === "stop" ||
                        singleAction === "stop-independent"
                    : items.some(isPaperMonitored),
                );
              },
              onCommand: () =>
                void runAsyncUiAction(async () => {
                  await unmonitorPapers(selectedPapers(), (items, covered) =>
                    showMonitoringStatus(
                      items.length === 1
                        ? getString(
                            covered.has(items[0])
                              ? "monitor-status-paper-independent-stopped"
                              : "monitor-status-paper-stopped",
                            {
                              args: { title: items[0].getDisplayTitle() },
                            },
                          )
                        : getString("monitor-status-papers-stopped", {
                            args: {
                              count: items.length,
                              covered: covered.size,
                            },
                          }),
                    ),
                  );
                }),
            },
            { menuType: "separator" },
            openCenterMenuItem(),
          ],
        },
      ],
    });
    if (!itemMenuID)
      throw new Error("Could not register the item context menu.");
    registered.push(itemMenuID);

    const collectionMenuID = Zotero.MenuManager.registerMenu({
      pluginID: addon.data.config.addonID,
      menuID: COLLECTION_MENU_ID,
      target: "main/library/collection",
      menus: [
        {
          menuType: "submenu",
          icon: MENU_ICON,
          onShowing: (_event, context) => {
            setMenuLabel(context, addon.data.config.addonName);
            context.setVisible(
              contextCollections(
                context as _ZoteroTypes.MenuManager.LibraryMenuContext,
              ).length > 0,
            );
          },
          menus: [
            openCenterMenuItem(),
            { menuType: "separator" },
            {
              menuType: "menuitem",
              onShowing: (_event, context) => {
                const collections = contextCollections(
                  context as _ZoteroTypes.MenuManager.LibraryMenuContext,
                );
                setMenuLabel(
                  context,
                  collectionMenuLabel(
                    collections,
                    "menu-monitor-collection",
                    "menu-monitor-collections",
                  ),
                );
                context.setVisible(
                  collections.some(
                    (collection) => !isCollectionMonitored(collection),
                  ),
                );
              },
              onCommand: (_event, context) =>
                void runAsyncUiAction(async () => {
                  await monitorCollections(
                    contextCollections(
                      context as _ZoteroTypes.MenuManager.LibraryMenuContext,
                    ),
                    (changed) => showCollectionMonitoringStatus(changed, true),
                  );
                }),
            },
            {
              menuType: "menuitem",
              onShowing: (_event, context) => {
                const collections = contextCollections(
                  context as _ZoteroTypes.MenuManager.LibraryMenuContext,
                );
                setMenuLabel(
                  context,
                  collectionMenuLabel(
                    collections,
                    "menu-stop-monitor-collection",
                    "menu-stop-monitor-collections",
                  ),
                );
                context.setVisible(collections.some(isCollectionMonitored));
              },
              onCommand: (_event, context) =>
                void runAsyncUiAction(async () => {
                  await unmonitorCollections(
                    contextCollections(
                      context as _ZoteroTypes.MenuManager.LibraryMenuContext,
                    ),
                    (changed) => showCollectionMonitoringStatus(changed, false),
                  );
                }),
            },
          ],
        },
      ],
    });
    if (!collectionMenuID) {
      throw new Error("Could not register the collection context menu.");
    }
    registered.push(collectionMenuID);
    registeredMenuIDs = registered;
  } catch (error) {
    for (const menuID of registered.reverse()) {
      try {
        Zotero.MenuManager.unregisterMenu(menuID);
      } catch (cleanupError) {
        Zotero.logError(cleanupError as Error);
      }
    }
    throw error;
  }
}

export function unregisterMenus(): void {
  unreadMenuOpening?.end();
  unreadMenuOpening = undefined;
  const menuIDs = registeredMenuIDs.splice(0).reverse();
  for (const menuID of menuIDs) {
    try {
      Zotero.MenuManager.unregisterMenu(menuID);
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
}

function startOptionalSubsystem(
  start: () => void,
  cleanup: () => void | Promise<void>,
): boolean {
  try {
    start();
    runtimeLifecycle.addCleanup(cleanup);
    return true;
  } catch (error) {
    Zotero.logError(error as Error);
    try {
      void Promise.resolve(cleanup()).catch((cleanupError: unknown) =>
        Zotero.logError(cleanupError as Error),
      );
    } catch (cleanupError) {
      Zotero.logError(cleanupError as Error);
    }
    return false;
  }
}

let stopTrackerReadRuntime: (() => void) | undefined;

/**
 * The tracker store in place of the JSON local-state service, only in a build
 * with `__trackerStore__` on. The cleanup is registered before the first
 * await. Resolves to false when the start is inert: the caller then starts
 * nothing else (no menus, no checks), and stops what it started.
 */
async function startTrackerStore(
  generation: number,
  supplied?: RuntimeEnvironment,
): Promise<boolean> {
  const tracker: { stop?: () => Promise<void> } = {};
  runtimeLifecycle.addCleanup(async () => {
    await tracker.stop?.();
  });
  const runtime = await import("./modules/trackerStore/runtime");
  runtimeLifecycle.checkpoint(generation);
  const { environment, dispose } = supplied
    ? { environment: supplied, dispose: () => undefined }
    : runtime.productionRuntimeEnvironment();
  tracker.stop = async () => {
    try {
      await runtime.stopTrackerRuntime();
    } finally {
      dispose();
    }
  };
  const result = await runtime.startTrackerRuntime(environment);
  if (result.kind === "inert")
    Zotero.debug(`Citation Tracker store is inert: ${result.reason}`);
  runtimeLifecycle.checkpoint(generation);
  return result.kind === "running";
}

let preferencePaneID: string | undefined;

/** Where synchronization was set up before and the running store is not linked, the
 * user is asked once per start. */
async function offerToSynchronize(): Promise<void> {
  const { trackerRuntime } = await import("./modules/trackerStore/runtime");
  const runtime = trackerRuntime();
  if (!runtime) return;
  const { offerSynchronization, productionSyncNotice } =
    await import("./modules/trackerStore/syncNotice");
  await offerSynchronization(
    productionSyncNotice(
      () => runtime.account(),
      () =>
        void Zotero.Utilities.Internal.openPreferences(preferencePaneID ?? "", {
          scrollTo: SYNC_SETTINGS,
        }),
    ),
  );
}

/**
 * Starts the plugin. `environment` replaces the store's production
 * environment; only the tracker-store tests pass one, to run the store start
 * through this hook.
 */
export async function startRuntime(
  environment?: RuntimeEnvironment,
): Promise<void> {
  const generation = runtimeLifecycle.beginStart();
  try {
    await Promise.all([
      Zotero.initializationPromise,
      Zotero.unlockPromise,
      Zotero.uiReadyPromise,
    ]);
    runtimeLifecycle.checkpoint(generation);

    initLocale();
    cleanupObsoleteRuntimePreferences();
    // An inert store start leaves the plugin inert: what was started stops
    // again, and a later start may try once more.
    const stopInert = () =>
      runtimeLifecycle.stop((error) => Zotero.logError(error as Error));
    // The inline tests let esbuild drop the store, and its dynamic import,
    // from every build whose define is false. A test bundle carries no
    // defines, so there only a supplied environment starts the store.
    if (
      (typeof __trackerStore__ !== "boolean" || __trackerStore__) &&
      environment
    ) {
      if (!(await startTrackerStore(generation, environment)))
        return await stopInert();
    } else if (typeof __trackerStore__ === "boolean" && __trackerStore__) {
      if (String(__env__) !== "test" && !(await startTrackerStore(generation)))
        return await stopInert();
    } else if (String(__env__) !== "test") {
      const startingLocalState = startLocalStateWithRetry(
        (allowPreviousRecovery) =>
          startLocalStateService(allowPreviousRecovery),
        confirmLocalStateStartupRetry,
        () => runtimeLifecycle.checkpoint(generation),
      );
      // Register before yielding. Join the acquisition itself, not startRuntime
      // (whose failure path joins runtime stop), to avoid a shutdown deadlock.
      runtimeLifecycle.addCleanup(async () => {
        try {
          await startingLocalState;
        } catch {
          // The startup caller owns the error; failed acquisition also needs
          // the service's idempotent cleanup before shutdown can finish.
        }
        await stopLocalStateService();
      });
      await startingLocalState;
      runtimeLifecycle.checkpoint(generation);
    }
    runtimeLifecycle.addCleanup(clearOpenAlexCredentialCache);
    runtimeLifecycle.addCleanup(clearOpenAlexRequestAdmission);
    await initializeOpenAlexCredential();
    runtimeLifecycle.checkpoint(generation);
    const relationships = new RelationshipService();
    addon.data.relationships = relationships;
    runtimeLifecycle.addCleanup(async () => {
      if (addon.data.relationships === relationships)
        addon.data.relationships = undefined;
      await relationships.dispose();
    });
    runtimeLifecycle.addCleanup(disposeLocalCitationLibraryIndex);
    initializeLocalCitationLibraryIndex();
    runtimeLifecycle.addCleanup(stopSyncOperationRuntime);
    startSyncOperationRuntime();

    runtimeLifecycle.run(
      generation,
      async () => {
        const paneID = await Zotero.PreferencePanes.register({
          pluginID: addon.data.config.addonID,
          label: addon.data.config.addonName,
          src: `${rootURI}content/preferences.xhtml`,
          image: `${rootURI}content/icons/citation-tracker.png`,
        });
        if (!runtimeLifecycle.isCurrent(generation)) {
          Zotero.PreferencePanes.unregister(paneID);
          return;
        }
        preferencePaneID = paneID;
        runtimeLifecycle.addCleanup(() =>
          Zotero.PreferencePanes.unregister(paneID),
        );
      },
      (error) => Zotero.logError(error as Error),
    );
    runtimeLifecycle.checkpoint(generation);
    await initializeMonitoringState();
    runtimeLifecycle.checkpoint(generation);
    registerMenus();
    runtimeLifecycle.addCleanup(unregisterMenus);
    // Zotero's changes are observed before the monitored set is first made.
    startOptionalSubsystem(
      initializeCollectionMonitoringObserver,
      disposeCollectionMonitoringObserver,
    );
    try {
      await hydrateEffectiveMonitoredItems();
    } catch (error) {
      Zotero.logError(error as Error);
    }
    runtimeLifecycle.checkpoint(generation);
    startMonitoringProjection();
    runtimeLifecycle.addCleanup(stopMonitoringProjection);
    startOptionalSubsystem(
      initializeCitationNotifications,
      disposeCitationNotifications,
    );
    runtimeLifecycle.addCleanup(disposeCitationCenter);
    citationImportOperations.restart();
    runtimeLifecycle.addCleanup(() => citationImportOperations.stop());
    runtimeLifecycle.addCleanup(disposeCitationDestinations);
    unsubscribeCitationUiChanges = subscribeToReliableCitationUiChanges(
      async (change) => {
        handleCitationNotificationStateChange(change);
        const refreshPlan = citationUiRefreshPlan(change);
        if (refreshPlan.trackingColumn === "all") {
          refreshTrackingColumn();
        } else if (refreshPlan.trackingColumn === "targets" && change.targets) {
          await refreshTrackingColumnTargets(change.targets);
        }
        // Under the store switch the badges follow the gateway themselves.
        if (refreshPlan.collectionTree && !trackerStoreEnabled()) {
          refreshCollectionTreeCitationBadges(change.targets);
        }
      },
    );
    runtimeLifecycle.addCleanup(() => {
      unsubscribeCitationUiChanges?.();
      unsubscribeCitationUiChanges = undefined;
    });
    startOptionalSubsystem(
      initializeCollectionTreeCitationBadges,
      disposeCollectionTreeCitationBadges,
    );
    runtimeLifecycle.addCleanup(unregisterTrackingColumn);
    runtimeLifecycle.addCleanup(stopMainWindowUi);
    startMainWindowUi();
    runtimeLifecycle.addCleanup(stopAutomaticCitationChecks);
    startAutomaticCitationChecks();
    runtimeLifecycle.addCleanup(stopOpenAlexHealthMonitoring);
    startOpenAlexHealthMonitoring();
    // Under the tracker store switch hosted v2 sync, its session restore and
    // Realtime are not started.
    if (!trackerStoreEnabled()) {
      runtimeLifecycle.addCleanup(stopRealtimeStateSync);
      runtimeLifecycle.run(
        generation,
        async () => {
          const restored = await restoreHostedSyncSession();
          if (runtimeLifecycle.isCurrent(generation) && restored) {
            startRealtimeStateSync();
          }
        },
        (error) => Zotero.logError(error as Error),
      );
      runtimeLifecycle.addCleanup(stopAutomaticStateSync);
      startAutomaticStateSync();
    }

    if (runtimeLifecycle.markRunning(generation)) {
      addon.data.initialized = true;
      // Under the tracker store switch the read API answers from the store.
      try {
        runtimeLifecycle.addCleanup(() => {
          stopTrackerReadRuntime?.();
          stopTrackerReadRuntime = undefined;
        });
        startTrackerReadRuntime((dispose) => {
          stopTrackerReadRuntime = dispose;
        });
        if (!runtimeLifecycle.isCurrent(generation)) {
          stopTrackerReadRuntime?.();
          stopTrackerReadRuntime = undefined;
        }
      } catch (error) {
        Zotero.logError(error as Error);
      }
      // Tested inline as above, so that a build without the store, which only the
      // tests of the old state use, does not hold the notice.
      if (typeof __trackerStore__ !== "boolean" || __trackerStore__)
        runtimeLifecycle.run(generation, offerToSynchronize, (error) =>
          Zotero.logError(error as Error),
        );
    }
  } catch (error) {
    const stoppingSync = stopSyncOperationRuntime();
    const stoppingSession = stopHostedSyncSessionRuntime();
    await runtimeLifecycle.stop((cleanupError) =>
      Zotero.logError(cleanupError as Error),
    );
    await stoppingSync;
    await stoppingSession;
    addon.data.initialized = false;
    throw error;
  }
}

function onStartup(): Promise<void> {
  if (runtimeLifecycle.phase === "running") return Promise.resolve();
  if (startupPromise) return startupPromise;
  const pending = startRuntime();
  startupPromise = pending;
  const clearPending = () => {
    if (startupPromise === pending) startupPromise = undefined;
  };
  void pending.then(clearPending, clearPending);
  return pending;
}

function onPrefsEvent(type: string, data: { window: Window }): void {
  if (type === "load") registerPrefsScripts(data.window);
}

function onMainWindowLoad(win: _ZoteroTypes.MainWindow): void {
  registerMainWindowUi(win);
}

function onMainWindowUnload(win: Window): Promise<void> {
  return unregisterMainWindowUi(win);
}

async function onShutdown(): Promise<void> {
  releaseAllWindowMaterial();
  stopTrackerReadRuntime?.();
  stopTrackerReadRuntime = undefined;
  if (!addon.data.alive) return;
  const stoppingSync = stopSyncOperationRuntime();
  const stoppingSession = stopHostedSyncSessionRuntime();
  await runtimeLifecycle.stop((error) => Zotero.logError(error as Error));
  await stoppingSync;
  await stoppingSession;
  startupPromise = undefined;
  addon.data.ztoolkit.unregisterAll();
  addon.data.initialized = false;
  addon.data.alive = false;
  // @ts-expect-error - Plugin instance is not typed
  delete Zotero[addon.data.config.addonInstance];
}

export default {
  onStartup,
  onShutdown,
  onMainWindowLoad,
  onMainWindowUnload,
  onPrefsEvent,
};

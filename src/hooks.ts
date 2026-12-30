import { startTrackerReadRuntime } from "./modules/trackerReadRuntime";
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
import { endOpenSettings } from "./modules/preferencePaneLife";
import { registerPrefsScripts } from "./modules/preferenceScript";
import { cleanupObsoleteRuntimePreferences } from "./modules/runtimePreferenceCleanup";
import { getString, initLocale } from "./utils/locale";
import { createNotification } from "./utils/notification";
import { loginsSettled } from "./modules/loginStore";
import { stopHostedSyncSessionRuntime } from "./modules/supabaseRuntime";
import {
  disposeLocalCitationLibraryIndex,
  initializeLocalCitationLibraryIndex,
} from "./modules/citationLibrary";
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
  registerLibraryViewUi,
  unregisterLibraryViewUi,
  registerMainWindowUi,
  startMainWindowUi,
  stopMainWindowUi,
  unregisterMainWindowUi,
} from "./modules/mainWindowUi";
import { startPapers, stopPapers } from "./modules/paperData/paperPlugin";
import { RuntimeLifecycle } from "./modules/runtimeLifecycle";
import { RelationshipService } from "./modules/relationshipService";
import { openCenterPaper } from "./modules/referenceCenter";
import { relationshipDoi } from "./modules/relationshipData";
import { clearOpenAlexRequestAdmission } from "./modules/openalex";
import {
  disposeCitationCenter,
  showCitationCenter,
} from "./modules/resultsDialog";
import { initializeSavedWorks, disposeSavedWorks } from "./modules/savedWorks";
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
import { getCitationAvailability } from "./modules/citationCoverageState";
import { askAvailability } from "./modules/availabilityQuestion";
import { createZoteroAbortController } from "./modules/zoteroRuntime";
import { SYNC_SETTINGS } from "./modules/settingsPane";
import { paperCitationMenuState } from "./modules/citationPaperMenuModel";
import { releaseAllWindowMaterial } from "./modules/windowMaterial";
import {
  CENTER_VIEW_CHOICES,
  centerViewMenuLabel,
  centerViewNeedsDoi,
  type CenterViewChoice,
} from "./modules/citationCenterView";

const ITEM_MENU_ID = "zotero-craft-item-menu";
const COLLECTION_MENU_ID = "zotero-craft-collection-menu";
const MENU_ICON = "chrome://zoterocraft/content/icons/favicon.png";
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
    owner: Window,
  ): (() => void) | undefined;
}

/** One opening of the item menu, or of its part with the unread entries. */
interface UnreadMenuOpening {
  item: Zotero.Item | undefined;
  popup: EventTarget;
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

const openUnreadMenus = new Set<UnreadMenuOpening>();
const latestOpening = new WeakMap<EventTarget, UnreadMenuOpening>();
/** What each menu element shows. Zotero uses the elements again at the next
 * opening, which replaces the entry. */
const unreadMenuEntries = new WeakMap<Element, UnreadMenuEntry>();

const latestUnreadName = () => getString("menu-most-recent-unread-citation");

const UNREAD_MENU_ENTRIES = {
  separator: { command: () => () => undefined },
  count: {
    label: (count) => getString("menu-view-new-citations", { args: { count } }),
    command: (item, _action, owner) =>
      item.deleted
        ? undefined
        : () =>
            void runAsyncUiAction(() =>
              showCitationCenter({
                owner,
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
  popup: EventTarget,
): UnreadMenuOpening {
  latestOpening.get(popup)?.end();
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
      if (opening.ended) return;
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
      openUnreadMenus.delete(opening);
      opening.ended = true;
      popup.removeEventListener("popuphidden", hidden);
    },
  };
  popup.addEventListener("popuphidden", hidden);
  const unsubscribe = subscribeTrackerAvailability(() => opening.redraw());
  latestOpening.set(popup, opening);
  openUnreadMenus.add(opening);
  return opening;
}

/** Shows an unread entry in its opening, which begins with the first of them
 * and which the entries of the submenu join. */
function showUnreadMenuEntry(
  kind: UnreadMenuEntryKind,
  event: Event,
  context: _ZoteroTypes.MenuManager.BaseMenuContext,
): void {
  const item = singlePaper(papers(context));
  const elem = context.menuElem;
  // The links live one popup below the latest citation. Their parent
  // opening continues to own redraws until that popup closes.
  const popup =
    (kind.submenu &&
      elem.closest("menupopup")?.parentElement?.closest("menupopup")) ||
    elem.closest("menupopup") ||
    event.target ||
    elem.parentElement ||
    elem;
  let opening = latestOpening.get(popup);
  if (
    !opening ||
    opening.ended ||
    opening.item !== item ||
    (!kind.submenu && unreadMenuEntries.get(elem)?.opening === opening)
  )
    opening = beginUnreadMenuOpening(item, popup);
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
      ? kind.command(item, action, elem.ownerDocument!.defaultView!)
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

// Zotero delivers the command after popuphidden. Closing stops redraws,
// while another showing invalidates the previous commands as well.
function runUnreadMenuCommand(_event: Event, context: MenuContext): void {
  const elem = context?.menuElem;
  if (!registeredMenuIDs.length) return;
  const entry = elem && unreadMenuEntries.get(elem);
  if (!entry?.command || entry.revision !== trackerStoreRevision()) return;
  const { opening } = entry;
  if (
    !opening.item ||
    opening.item !== singlePaper(papers(context)) ||
    latestOpening.get(opening.popup) !== opening ||
    elem.ownerDocument?.defaultView?.closed
  )
    return;
  unreadMenuEntries.delete(elem);
  entry.command();
}

type MenuContext = _ZoteroTypes.MenuManager.BaseMenuContext;
function papers(context: MenuContext): Zotero.Item[] {
  return (
    (context as { items?: Zotero.Item[] }).items?.filter((item) =>
      item.isRegularItem(),
    ) ?? []
  );
}

function collectionRows(context: MenuContext) {
  return (context as { collectionTreeRows?: CollectionSelectionRow[] })
    .collectionTreeRows;
}

function collections(context: MenuContext): Zotero.Collection[] {
  return getMenuContextCollections(collectionRows(context));
}

function singlePaper(items: Zotero.Item[]): Zotero.Item | undefined {
  return items.length === 1 && !items[0].deleted ? items[0] : undefined;
}

// The host keeps the items and rows of a showing, even if its tab changes.
// A previous listener can still run first. Only the matching delivery uses
// up the opening, and only the objects saved by onShowing reach the action.
function menuCommand<T extends Zotero.Item | Zotero.Collection>(
  selection: (context: MenuContext) => T[],
  show: (context: MenuContext, targets: T[]) => void,
  run: (targets: T[], owner: Window) => Promise<unknown>,
) {
  const openings = new WeakMap<
    Element,
    { targets: T[]; rows?: CollectionSelectionRow[] }
  >();
  return {
    menuType: "menuitem" as const,
    onShowing(_event: Event, context: MenuContext) {
      const targets = selection(context);
      const available = targets.filter((target) => !target.deleted);
      openings.delete(context.menuElem);
      context.setEnabled(true);
      show(context, available);
      if (!available.length) context.setEnabled(false);
      else if (!context.menuElem.hasAttribute("disabled"))
        openings.set(context.menuElem, {
          targets,
          rows:
            selection === collections
              ? collectionRows(context)?.slice()
              : undefined,
        });
    },
    onCommand(_event: Event, context: MenuContext) {
      const elem = context?.menuElem;
      if (!registeredMenuIDs.length) return;
      const opening = elem && openings.get(elem);
      if (!opening) return;
      const { targets: opened, rows } = opening;
      if (rows) {
        const supplied = collectionRows(context);
        if (
          rows.length !== supplied?.length ||
          rows.some((row, i) => row !== supplied[i])
        )
          return;
      }
      const given = selection(context);
      if (
        given.length !== opened.length ||
        opened.some((target, i) => target !== given[i])
      )
        return;
      const targets = opened.filter((target) => !target.deleted);
      const owner = elem.ownerDocument?.defaultView;
      if (!targets.length || !owner || owner.closed) return;
      openings.delete(elem);
      void runAsyncUiAction(() => run(targets, owner));
    },
  };
}

function openCenterMenuItem<T extends Zotero.Item | Zotero.Collection>(
  selection: (context: MenuContext) => T[],
) {
  return menuCommand(
    selection,
    (context) => setMenuLabel(context, getString("menu-open-center")),
    (_, owner) => showCitationCenter({ owner, view: "citations" }),
  );
}

function openablePaper(
  choice: CenterViewChoice,
  items: Zotero.Item[],
): Zotero.Item | undefined {
  const item = singlePaper(items);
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

function checkPaper(item: Zotero.Item, owner: Window): Promise<void> {
  return showCitationCenter({
    owner,
    focusedItem: item,
    refreshFocused: true,
    view: "citations",
  });
}

function confirmCitationCheckNow(doi: string, owner: Window): boolean {
  if (owner.closed) return false;
  const buttonFlags =
    (Services.prompt.BUTTON_POS_0! * Services.prompt.BUTTON_TITLE_IS_STRING!) |
    (Services.prompt.BUTTON_POS_1! * Services.prompt.BUTTON_TITLE_IS_STRING!) |
    Services.prompt.BUTTON_POS_1_IS_SECONDARY!;
  return (
    Services.prompt.confirmEx(
      owner as unknown as mozIDOMWindowProxy,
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

async function recheckAvailability(
  item: Zotero.Item,
  owner: Window,
): Promise<void> {
  await askAvailability(item, {
    running: () =>
      !item.deleted &&
      !["stopping", "stopped"].includes(runtimeLifecycle.phase),
    tell: (message) => {
      if (!owner.closed)
        Services.prompt.alert(
          owner as unknown as mozIDOMWindowProxy,
          addon.data.config.addonName,
          message,
        );
    },
    ask: (doi) => confirmCitationCheckNow(doi, owner),
    check: async (paper) => {
      if (!owner.closed) await checkPaper(paper, owner);
    },
  });
}

function paperNeedsAvailabilityRecheck(item: Zotero.Item): boolean {
  return getCitationAvailability(item).kind === "not-found";
}

function paperNeedsAvailabilityLookup(item: Zotero.Item): boolean {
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
            context.setVisible(papers(context).some((item) => !item.deleted));
          },
          menus: [
            // Opening: the four views in the order the Center's own View
            // dropdown offers them, from one list (user decision
            // 2026-09-24, after the two menus and the dropdown had drifted
            // into different orders). They open one paper; with several
            // chosen they say so. A graph needs the paper's own DOI; a list
            // does not.
            ...CENTER_VIEW_CHOICES.map((choice) =>
              menuCommand(
                papers,
                (context, items) => {
                  setMenuLabel(context, centerViewMenuLabel(choice));
                  const enabled = Boolean(openablePaper(choice, items));
                  context.setEnabled(enabled);
                  const reason = enabled
                    ? ""
                    : items.length > 1
                      ? getString("menu-select-one-paper")
                      : centerViewNeedsDoi(choice)
                        ? getString("map-requires-doi")
                        : "";
                  if (reason)
                    context.menuElem.setAttribute("tooltiptext", reason);
                  else context.menuElem.removeAttribute("tooltiptext");
                },
                async (items, owner) => {
                  const item = openablePaper(choice, items);
                  if (item) openCenterPaper(item, choice, owner);
                },
              ),
            ),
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
                  hasVisiblePaperSpecificAction(papers(context)),
                ),
            },
            menuCommand(
              papers,
              (context, items) => {
                const item = singlePaper(items);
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
                    paperNeedsAvailabilityRecheck(item);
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
              async (items, owner) => {
                const item = singlePaper(items);
                if (!item) return;
                return paperNeedsAvailabilityLookup(item)
                  ? recheckAvailability(item, owner)
                  : checkPaper(item, owner);
              },
            ),

            menuCommand(
              papers,
              (context, items) => {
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
              async (targets) => {
                await monitorPapers(targets, (items, covered) =>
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
              },
            ),
            menuCommand(
              papers,
              (context, items) => {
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
              async (targets) => {
                await unmonitorPapers(targets, (items, covered) =>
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
              },
            ),
            { menuType: "separator" },
            openCenterMenuItem(papers),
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
              collections(context).some((collection) => !collection.deleted),
            );
          },
          menus: [
            openCenterMenuItem(collections),
            { menuType: "separator" },
            menuCommand(
              collections,
              (context, collections) => {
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
              (targets) =>
                monitorCollections(targets, (changed) =>
                  showCollectionMonitoringStatus(changed, true),
                ),
            ),
            menuCommand(
              collections,
              (context, collections) => {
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
              (targets) =>
                unmonitorCollections(targets, (changed) =>
                  showCollectionMonitoringStatus(changed, false),
                ),
            ),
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
  for (const opening of openUnreadMenus) opening.end();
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
 * Register cleanup before the first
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
    Zotero.debug(`Zotero Craft store is inert: ${result.reason}`);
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
    // Test windows supply their own isolated environment.
    if (
      (environment || __env__ !== "test") &&
      !(await startTrackerStore(generation, environment))
    )
      return await stopInert();
    runtimeLifecycle.addCleanup(async () => {
      await loginsSettled();
      clearOpenAlexCredentialCache();
    });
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

    runtimeLifecycle.run(
      generation,
      async () => {
        const paneID = await Zotero.PreferencePanes.register({
          pluginID: addon.data.config.addonID,
          label: addon.data.config.addonName,
          src: `${rootURI}content/preferences.xhtml`,
          image: `${rootURI}content/icons/zotero-craft.png`,
        });
        if (!runtimeLifecycle.isCurrent(generation)) {
          Zotero.PreferencePanes.unregister(paneID);
          return;
        }
        preferencePaneID = paneID;
        runtimeLifecycle.addCleanup(() => {
          endOpenSettings();
          Zotero.PreferencePanes.unregister(paneID);
        });
      },
      (error) => Zotero.logError(error as Error),
    );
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
    startOptionalSubsystem(initializeSavedWorks, disposeSavedWorks);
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
      },
    );
    runtimeLifecycle.addCleanup(() => {
      unsubscribeCitationUiChanges?.();
      unsubscribeCitationUiChanges = undefined;
    });
    runtimeLifecycle.addCleanup(unregisterTrackingColumn);
    runtimeLifecycle.addCleanup(stopMainWindowUi);
    startMainWindowUi();
    runtimeLifecycle.addCleanup(stopAutomaticCitationChecks);
    startAutomaticCitationChecks();
    runtimeLifecycle.addCleanup(stopOpenAlexHealthMonitoring);
    startOpenAlexHealthMonitoring();
    if (runtimeLifecycle.markRunning(generation)) {
      addon.data.initialized = true;
      // The read API answers from the store.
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
      runtimeLifecycle.run(generation, offerToSynchronize, (error) =>
        Zotero.logError(error as Error),
      );
    }
  } catch (error) {
    await stopRuntime();
    addon.data.initialized = false;
    throw error;
  }
}

function onStartup(): Promise<void> {
  if (runtimeLifecycle.phase === "running") return Promise.resolve();
  if (startupPromise) return startupPromise;
  startPapers();
  const pending = startRuntime();
  startupPromise = pending;
  const clearPending = () => {
    if (startupPromise === pending) startupPromise = undefined;
  };
  void pending.then(clearPending, clearPending);
  return pending;
}

function onPrefsEvent(type: string, data: { window: Window }): void {
  if (
    type === "load" &&
    (runtimeLifecycle.phase === "starting" ||
      runtimeLifecycle.phase === "running")
  )
    registerPrefsScripts(data.window);
}

export function onLibraryViewLoad(view: Element, win: Window): void {
  registerLibraryViewUi(view, win);
}

export function onLibraryViewUnload(view: Element, win: Window): void {
  unregisterLibraryViewUi(view, win);
}

async function stopRuntime(): Promise<void> {
  const stopped = runtimeLifecycle.stop((error) =>
    Zotero.logError(error as Error),
  );
  await Promise.all([stopped, stopHostedSyncSessionRuntime(stopped)]);
}

async function onShutdown(): Promise<void> {
  const papersEnded = stopPapers();
  try {
    await endCitations();
  } finally {
    await papersEnded;
  }
}

async function endCitations(): Promise<void> {
  // First: a key that is just being saved must not start again what stops here.
  endOpenSettings();
  releaseAllWindowMaterial();
  stopTrackerReadRuntime?.();
  stopTrackerReadRuntime = undefined;
  if (!addon.data.alive) return;
  await stopRuntime();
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
  onMainWindowLoad: registerMainWindowUi,
  onMainWindowUnload: unregisterMainWindowUi,
  onLibraryViewLoad,
  onLibraryViewUnload,
  onPrefsEvent,
};

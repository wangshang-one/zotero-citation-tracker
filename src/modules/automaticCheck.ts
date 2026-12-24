import { fetchItemCitationCheck, getItemDoi } from "./doi";
import {
  admitAutomaticOpenAlexRequests,
  classifyOpenAlexError,
  isOpenAlexRequestCancelled,
  type OpenAlexErrorKind,
  type OpenAlexRequestError,
} from "./openalex";
import {
  currentAutomaticCheckPause,
  storeAutomaticCheckPause,
  type AutomaticCheckPause,
} from "./automaticCheckPause";
import {
  automaticCheckTargetId,
  dueAutomaticCheckTargetIds,
  emptyAutomaticCheckRecoveryState,
  nextAutomaticCheckRetryAt,
  nextAutomaticCheckWakeAt,
  parseAutomaticCheckRecoveryState,
  recordAutomaticCheckFailure,
  removeAutomaticCheckTarget,
  retainAutomaticCheckTargets,
  serializeAutomaticCheckRecoveryState,
  type AutomaticCheckRecoveryStateV1,
} from "./automaticCheckRecovery";
import {
  getEffectiveMonitoringSnapshot,
  isPaperEffectivelyMonitored,
  type EffectiveMonitoringSnapshot,
} from "./effectiveMonitoring";
import {
  citationHistoryRecoveryPending,
  IncompleteCitationCheckError,
} from "./citationState";
import {
  notifyAutomaticNewCitations,
  type NewCitationNotificationTarget,
} from "./citationNotifications";
import { getPref, setPref } from "../utils/prefs";
import { getString } from "../utils/locale";
import { createNotification } from "../utils/notification";
import {
  CitationCoverageUnavailableError,
  getCitationAvailability,
  immediateCoverageReason,
  shouldSkipAutomaticCitationCheck,
} from "./citationCoverageState";
import {
  trackerStoreEnabled,
  trackerStoreWritable,
  activeTrackerRuntime,
  trackerKnown,
  trackerSummary,
} from "./trackerStoreAccess";
import { normalizeOpenAlexWorkIds } from "./openAlexWorkIds";
import { createZoteroAbortController } from "./zoteroRuntime";
import { publicationTicket, publishIf } from "../utils/publication";

const STARTUP_DELAY_MS = 15_000;
const NEW_MONITOR_DELAY_MS = 3_000;
const RETRY_DELAY_MS = 60 * 60 * 1000;
const REQUEST_GAP_MS = 300;

let checkTimer: ReturnType<typeof setTimeout> | undefined;
let checkRunning = false;
let activeCheckCompletion: Promise<void> | undefined;
let resolveActiveCheckCompletion: (() => void) | undefined;
let pendingForcedCheck = false;
const pendingTargetedCheckIds = new Set<string>();
let scheduledForcedCheck = false;
let activeCheckController: AbortController | undefined;
let checkLifecycleVersion = 0;
// Under the tracker store switch every automatic wake is armed on
// `checkTimer` from `nextAutomaticWakeAt` alone (design R3).
let forcedWakeAt: number | undefined;
let targetedWakeAt: number | undefined;
let failedPassRetryAt: number | undefined;
let healthWake: { at: number; probe: () => void } | undefined;
let storeNormalPassBlocked = false;
let armedWakeAt: number | undefined;
/** What cannot start yet (`carryOutWaitingRequest`): a Check Now while the
 * monitored set is pending or a pass runs, the forced and targeted requests
 * that came while the set was pending, and what a pass had not done when it
 * became pending (design F1a, S3). */
let waitingRequest:
  | {
      force: boolean;
      all: boolean;
      targetIds: Set<string>;
      manual: boolean;
      rest: boolean;
      /** Each caller takes the run that its request became part of. */
      callers: ((run: Promise<unknown>) => void)[];
    }
  | undefined;

interface AutomaticCheckOptions {
  /** A direct user click (Check Now) under the tracker store switch. It
   * bypasses the pause for itself and reports a check-wide failure by
   * rejecting; the failure sets the pause (design R3). */
  manual?: boolean;
  /** Takes the later run of what had to wait, so that the caller reports its
   * end as that of a direct run. */
  waited?: (run: Promise<unknown>) => void;
  /** The rest of a suspended full pass: its end is the end of that pass. */
  rest?: boolean;
}

function waitToStart(
  force: boolean,
  targetIds: readonly string[] | undefined,
  options: AutomaticCheckOptions,
): void {
  waitingRequest ??= {
    force: false,
    all: false,
    targetIds: new Set(),
    manual: false,
    rest: false,
    callers: [],
  };
  waitingRequest.force ||= force;
  waitingRequest.all ||= !targetIds;
  waitingRequest.manual ||= options.manual === true;
  waitingRequest.rest ||= options.rest === true;
  if (options.waited) waitingRequest.callers.push(options.waited);
  for (const targetId of targetIds ?? [])
    waitingRequest.targetIds.add(targetId);
}

/** Starts what waited, once the monitored set is known and no pass runs: a
 * user's request as the direct run it was. */
function carryOutWaitingRequest(): void {
  if (
    !waitingRequest ||
    checkRunning ||
    getEffectiveMonitoringSnapshot().pending
  )
    return;
  const { force, all, targetIds, manual, callers, rest } = waitingRequest;
  waitingRequest = undefined;
  if (trackerStoreEnabled() && periodicChecksEnabled() && !manual) {
    // One pass checks them together with the due papers.
    if (all) forcedWakeAt = Date.now();
    else {
      for (const targetId of targetIds) pendingTargetedCheckIds.add(targetId);
      targetedWakeAt = Date.now();
    }
    armAutomaticWake();
    return;
  }
  const waited = callers.length
    ? (run: Promise<unknown>) => {
        for (const caller of callers) caller(run);
      }
    : undefined;
  const run = runAutomaticCitationCheck(
    force,
    all ? undefined : [...targetIds],
    { manual, waited, rest: rest && !all },
  );
  if (waited) waited(run);
  else run.catch((error: unknown) => Zotero.logError(error as Error));
}

export interface AutomaticCheckSummary {
  checked: number;
  skippedWithoutDoi: number;
  skippedUnavailable?: number;
  newCitations: number;
  baselinesCreated: number;
  failures: number;
}

export interface AutomaticCheckRecoverySummary {
  retryPending: number;
  actionRequired: number;
  nextRetryAt?: string;
  actionFailureKinds: OpenAlexErrorKind[];
}

export type AutomaticCheckCompletionKind =
  "new-citations" | "summary-success" | "summary-warning";

export function automaticCheckCompletionKind(
  summary: AutomaticCheckSummary,
): AutomaticCheckCompletionKind {
  if (summary.newCitations > 0) return "new-citations";
  return summary.failures > 0 ? "summary-warning" : "summary-success";
}

/**
 * Failures that make the remaining requests in the current pass unreliable.
 * Item-scoped identity/response failures must not suspend future full passes
 * for otherwise healthy monitored papers.
 */
export function automaticCheckFailureBlocksPass(
  kind: OpenAlexErrorKind,
): boolean {
  return (
    kind === "authentication" ||
    kind === "network" ||
    kind === "rate-limit" ||
    kind === "server"
  );
}

function intervalMs(): number {
  const hours = Number(getPref("autoCheckIntervalHours")) || 24;
  return Math.max(1, hours) * 60 * 60 * 1000;
}

function periodicChecksEnabled(): boolean {
  return (
    getPref("checkMode") === "automatic" && !citationHistoryRecoveryPending()
  );
}

function loadRecoveryState(): AutomaticCheckRecoveryStateV1 {
  try {
    return parseAutomaticCheckRecoveryState(
      getPref("autoCheckRecoveryState") || "",
    );
  } catch (error) {
    Zotero.logError(error as Error);
    return emptyAutomaticCheckRecoveryState();
  }
}

function saveRecoveryState(state: AutomaticCheckRecoveryStateV1): void {
  setPref(
    "autoCheckRecoveryState",
    serializeAutomaticCheckRecoveryState(state),
  );
}

export function getAutomaticCheckRecoverySummary(): AutomaticCheckRecoverySummary {
  const state = loadRecoveryState();
  const pending = Object.values(state.pending);
  return {
    retryPending: pending.filter((target) => target.status === "retry-pending")
      .length,
    actionRequired: pending.filter(
      (target) => target.status === "action-required",
    ).length,
    nextRetryAt: nextAutomaticCheckRetryAt(state),
    actionFailureKinds: Array.from(
      new Set(
        pending
          .filter((target) => target.status === "action-required")
          .map((target) => target.failureKind),
      ),
    ),
  };
}

export function isAutomaticCheckDue(
  lastCheckAt: string | undefined,
  now = Date.now(),
  interval = intervalMs(),
): boolean {
  if (!lastCheckAt) return true;
  const lastCheckTime = Date.parse(lastCheckAt);
  return !Number.isFinite(lastCheckTime) || now - lastCheckTime >= interval;
}

export function selectAutomaticCheckTargetIds(
  availableTargetIds: readonly string[],
  normalCheckDue: boolean,
  dueRecoveryTargetIds: readonly string[],
  requestedTargetIds?: readonly string[],
): string[] {
  const available = new Set(availableTargetIds);
  const selected = requestedTargetIds?.length
    ? requestedTargetIds
    : normalCheckDue
      ? availableTargetIds
      : dueRecoveryTargetIds;
  return [...new Set(selected)].filter((targetId) => available.has(targetId));
}

function addTarget(
  targets: Map<string, Zotero.Item>,
  item: Zotero.Item | false,
): void {
  if (!item || !item.isRegularItem()) return;
  targets.set(automaticCheckTargetId(item.libraryID, item.key), item);
}

function monitoredTargets(
  items: readonly Zotero.Item[],
): Map<string, Zotero.Item> {
  const targets = new Map<string, Zotero.Item>();
  for (const item of items) addTarget(targets, item);
  return targets;
}

function completionDetails(summary: AutomaticCheckSummary): string[] {
  const details = [
    getString("auto-check-checked", { args: { count: summary.checked } }),
    getString("auto-check-new-count", {
      args: { count: summary.newCitations },
    }),
  ];
  if (summary.failures) {
    details.push(
      getString("auto-check-failed", { args: { count: summary.failures } }),
    );
  }
  if (summary.skippedWithoutDoi) {
    details.push(
      getString("auto-check-without-doi", {
        args: { count: summary.skippedWithoutDoi },
      }),
    );
  }
  if (summary.skippedUnavailable) {
    details.push(
      getString("auto-check-unavailable", {
        args: { count: summary.skippedUnavailable },
      }),
    );
  }
  return details;
}

function showCompletion(
  summary: AutomaticCheckSummary,
  newCitationTargets: readonly NewCitationNotificationTarget[],
): void {
  const completionKind = automaticCheckCompletionKind(summary);
  if (completionKind === "new-citations") {
    notifyAutomaticNewCitations(newCitationTargets);
    return;
  }

  if (completionKind === "summary-success") return;

  const details = completionDetails(summary);

  createNotification(addon.data.config.addonName, 4000)
    .createLine({
      text: `${getString("auto-check-complete")} · ${details.join(" · ")}`,
      type: completionKind === "summary-warning" ? "warning" : "success",
    })
    .show();
}

function schedule(delayMs: number, force = false): void {
  if (checkTimer) clearTimeout(checkTimer);
  scheduledForcedCheck = force;
  checkTimer = setTimeout(() => {
    checkTimer = undefined;
    scheduledForcedCheck = false;
    void runAutomaticCitationCheck(force).catch((error: unknown) => {
      Zotero.logError(error as Error);
      if (periodicChecksEnabled()) schedule(RETRY_DELAY_MS, force);
    });
  }, delayMs);
}

function scheduleTargetedCheck(delayMs: number): void {
  if (checkTimer) clearTimeout(checkTimer);
  scheduledForcedCheck = false;
  checkTimer = setTimeout(() => {
    checkTimer = undefined;
    const targetIds = [...pendingTargetedCheckIds];
    pendingTargetedCheckIds.clear();
    if (!targetIds.length) {
      startAutomaticCitationChecks();
      return;
    }
    void runAutomaticCitationCheck(false, targetIds).catch((error: unknown) => {
      Zotero.logError(error as Error);
      for (const targetId of targetIds) {
        pendingTargetedCheckIds.add(targetId);
      }
      if (periodicChecksEnabled()) scheduleTargetedCheck(RETRY_DELAY_MS);
    });
  }, delayMs);
}

function scheduleNextFrom(
  lastCheckAt?: string,
  recoveryState = loadRecoveryState(),
  normalPassBlocked = false,
): void {
  if (trackerStoreEnabled()) {
    storeNormalPassBlocked = normalPassBlocked;
    armAutomaticWake(recoveryState);
    return;
  }
  if (!periodicChecksEnabled()) return;
  const lastCheckTime = lastCheckAt ? Date.parse(lastCheckAt) : Number.NaN;
  const nextNormalAt = Number.isFinite(lastCheckTime)
    ? lastCheckTime + intervalMs()
    : Date.now();
  const nextWakeAt = nextAutomaticCheckWakeAt(
    nextNormalAt,
    recoveryState,
    normalPassBlocked,
  );
  if (nextWakeAt === undefined) return;
  const delay = Math.max(STARTUP_DELAY_MS, nextWakeAt - Date.now());
  schedule(delay);
}

export async function runAutomaticCitationCheck(
  force = false,
  requestedTargetIds?: readonly string[],
  options: AutomaticCheckOptions = {},
): Promise<AutomaticCheckSummary | undefined> {
  if (checkRunning) {
    if (requestedTargetIds?.length) {
      for (const targetId of requestedTargetIds) {
        pendingTargetedCheckIds.add(targetId);
      }
    } else if (options.manual || options.waited) {
      // A user's request keeps its origin and its caller (design S3).
      waitToStart(force, undefined, options);
    } else {
      pendingForcedCheck ||= force;
    }
    return undefined;
  }
  if (!force && !periodicChecksEnabled()) return undefined;
  const monitoring = getEffectiveMonitoringSnapshot();
  if (monitoring.pending) {
    // Which papers are monitored is not known yet: the pass records nothing,
    // and a request waits until it is known.
    const targetIds = requestedTargetIds?.length
      ? requestedTargetIds
      : undefined;
    if (force || targetIds) waitToStart(force, targetIds, options);
    if (trackerStoreEnabled()) armAutomaticWake();
    return undefined;
  }
  if (force && !requestedTargetIds?.length) {
    pendingTargetedCheckIds.clear();
  }

  // Under the tracker store switch each paper is due by its own last
  // complete check; the global cursor only records when a pass ended.
  const storeMode = trackerStoreEnabled();
  // An inert, suspended or stopped store takes no checks; the pass neither
  // runs nor schedules another (a stopped store needs a restart).
  if (storeMode && !trackerStoreWritable()) return undefined;
  const manual = storeMode && options.manual === true;
  if (
    storeMode &&
    !manual &&
    !automaticRequestAllowed(currentAutomaticCheckPause(), Date.now())
  ) {
    // Refused while the pause holds; the request waits as a wake reason.
    if (requestedTargetIds?.length) {
      for (const targetId of requestedTargetIds)
        pendingTargetedCheckIds.add(targetId);
      targetedWakeAt = Math.min(targetedWakeAt ?? Date.now(), Date.now());
    } else if (force) {
      forcedWakeAt = Math.min(forcedWakeAt ?? Date.now(), Date.now());
    }
    armAutomaticWake();
    return undefined;
  }
  const lastCheckAt = getPref("autoCheckLastRun") || undefined;
  const targets = monitoredTargets(monitoring.items);
  let recoveryState = retainAutomaticCheckTargets(
    loadRecoveryState(),
    new Set(targets.keys()),
  );
  saveRecoveryState(recoveryState);

  const now = Date.now();
  const targetedCheck = Boolean(requestedTargetIds?.length);
  const storeDueTargetIds =
    storeMode && !targetedCheck
      ? dueStoreTargetIds(targets, recoveryState, now, force)
      : [];
  if (storeMode && !targetedCheck) {
    // One wake admits all eligible work: targeted requests that waited are
    // checked with the due papers.
    for (const targetId of pendingTargetedCheckIds)
      if (targets.has(targetId) && !storeDueTargetIds.includes(targetId))
        storeDueTargetIds.push(targetId);
    pendingTargetedCheckIds.clear();
    targetedWakeAt = undefined;
  }
  const normalCheckDue =
    options.rest === true ||
    (storeMode
      ? storeDueTargetIds.length > 0
      : !targetedCheck && (force || isAutomaticCheckDue(lastCheckAt, now)));
  const dueRecoveryTargetIds = dueAutomaticCheckTargetIds(recoveryState, now);
  if (
    storeMode
      ? !targetedCheck && !storeDueTargetIds.length
      : !normalCheckDue &&
        !requestedTargetIds?.length &&
        !dueRecoveryTargetIds.length
  ) {
    // A pass that found nothing due decides its wake afresh.
    if (storeMode && checkTimer) {
      clearTimeout(checkTimer);
      checkTimer = undefined;
    }
    scheduleNextFrom(lastCheckAt, recoveryState);
    return undefined;
  }

  if (!targets.size) {
    const completedAt = new Date(now).toISOString();
    if (normalCheckDue) setPref("autoCheckLastRun", completedAt);
    scheduleNextFrom(normalCheckDue ? completedAt : lastCheckAt, recoveryState);
    return {
      checked: 0,
      skippedWithoutDoi: 0,
      skippedUnavailable: 0,
      newCitations: 0,
      baselinesCreated: 0,
      failures: 0,
    };
  }

  checkRunning = true;
  activeCheckCompletion = new Promise<void>((resolve) => {
    resolveActiveCheckCompletion = resolve;
  });
  const lifecycleVersion = checkLifecycleVersion;
  // The store-backed pass also runs where no `ztoolkit` global exists.
  const controller = storeMode
    ? createZoteroAbortController()
    : new (ztoolkit.getGlobal("AbortController") as typeof AbortController)();
  activeCheckController = controller;
  // Each automatic request, every page and retry, passes the one gate.
  if (storeMode && !manual)
    admitAutomaticOpenAlexRequests(controller.signal, () =>
      automaticRequestAllowed(currentAutomaticCheckPause(), Date.now()),
    );
  setPref("autoCheckLastAttempt", new Date(now).toISOString());
  const summary: AutomaticCheckSummary = {
    checked: 0,
    skippedWithoutDoi: 0,
    skippedUnavailable: 0,
    newCitations: 0,
    baselinesCreated: 0,
    failures: 0,
  };
  const newCitationTargets: NewCitationNotificationTarget[] = [];
  const selectedTargetIds =
    storeMode && !targetedCheck
      ? storeDueTargetIds
      : selectAutomaticCheckTargetIds(
          [...targets.keys()],
          normalCheckDue && !targetedCheck,
          dueRecoveryTargetIds,
          requestedTargetIds,
        );
  const selectedTargets = selectedTargetIds.flatMap((targetId) => {
    const item = targets.get(targetId);
    return item ? ([[targetId, item]] as [string, Zotero.Item][]) : [];
  });
  let fullPassBlocked = false;
  /** The check-wide failure a manual pass reports. */
  let passFailure: OpenAlexRequestError | undefined;
  /** The store stopped or suspended during the pass: the rest stays due. */
  let storageFailed = false;
  /** The monitored set became pending during the pass: the rest waits. */
  let suspended = false;

  try {
    for (let index = 0; index < selectedTargets.length; index += 1) {
      // The rest of a stopped pass does not wait for another start.
      if (controller.signal.aborted) break;
      const [targetId, item] = selectedTargets[index];
      // The list of the pass is only an order of work: whether the paper is
      // monitored is asked before anything is changed for it, and again when
      // its turn has come (design S2).
      let monitored = isPaperEffectivelyMonitored(item);
      const immediateReason =
        monitored === true ? immediateCoverageReason(item) : undefined;
      if (
        monitored === true &&
        (immediateReason || shouldSkipAutomaticCitationCheck(item))
      ) {
        if (immediateReason === "missing-doi") {
          summary.skippedWithoutDoi += 1;
        } else {
          summary.skippedUnavailable = (summary.skippedUnavailable || 0) + 1;
        }
        recoveryState = removeAutomaticCheckTarget(recoveryState, targetId);
        saveRecoveryState(recoveryState);
        continue;
      }

      try {
        const result =
          monitored === true
            ? await fetchItemCitationCheck(
                item,
                undefined,
                controller.signal,
                () => {
                  monitored = isPaperEffectivelyMonitored(item);
                  return monitored === true;
                },
              )
            : undefined;
        if (!result) {
          if (monitored !== "unknown") continue;
          suspended = true;
          waitToStart(
            force,
            selectedTargets.slice(index).map(([targetId]) => targetId),
            { ...options, rest: normalCheckDue },
          );
          break;
        }
        // Under the store switch a check that stays incomplete keeps the
        // paper due; the retry backoff spaces its repetitions.
        recoveryState =
          storeMode && !fetchedCheckComplete(result)
            ? recordAutomaticCheckFailure(
                recoveryState,
                targetId,
                "server",
                Date.now(),
              )
            : removeAutomaticCheckTarget(recoveryState, targetId);
        saveRecoveryState(recoveryState);
        summary.checked += 1;
        summary.newCitations += result.citationCheck.newWorkIds.length;
        if (result.citationCheck.newWorkIds.length) {
          newCitationTargets.push({
            libraryID: item.libraryID,
            key: item.key,
            workIds: result.citationCheck.newWorkIds,
          });
        }
        if (result.citationCheck.baselineCreated) summary.baselinesCreated += 1;
      } catch (error) {
        if (
          isOpenAlexRequestCancelled(error) ||
          (storeMode && controller.signal.aborted)
        )
          break;
        if (storeMode && !trackerStoreWritable()) {
          // A storage failure is not the paper's: nothing is recorded for it
          // or for the untouched papers, which stay due after a restart.
          Zotero.logError(error as Error);
          storageFailed = true;
          break;
        }
        if (storeMode && error instanceof IncompleteCitationCheckError) {
          // No baseline from an incomplete first check: nothing was recorded,
          // so it counts as a failure, not as checked. It stays due and is
          // retried with the failure backoff.
          Zotero.logError(error);
          recoveryState = recordAutomaticCheckFailure(
            recoveryState,
            targetId,
            "server",
            Date.now(),
          );
          saveRecoveryState(recoveryState);
          summary.failures += 1;
          await new Promise<void>((resolve) =>
            setTimeout(resolve, REQUEST_GAP_MS),
          );
          continue;
        }
        const classifiedError = classifyOpenAlexError(error);
        if (classifiedError.credentialReplaced) {
          // The failure says nothing of the paper or of the present
          // credential: the same paper is asked for again (design S4).
          index -= 1;
          continue;
        }
        if (error instanceof CitationCoverageUnavailableError) {
          summary.skippedUnavailable = (summary.skippedUnavailable || 0) + 1;
          recoveryState = removeAutomaticCheckTarget(recoveryState, targetId);
          saveRecoveryState(recoveryState);
          continue;
        }
        Zotero.logError(classifiedError);
        summary.failures += 1;
        recoveryState = recordAutomaticCheckFailure(
          recoveryState,
          targetId,
          classifiedError.kind,
          Date.now(),
          classifiedError.retryAfterMs,
        );
        const blocksPass = automaticCheckFailureBlocksPass(
          classifiedError.kind,
        );
        fullPassBlocked ||= blocksPass;

        if (blocksPass && storeMode) {
          // One pause of the scheduler; untouched papers stay due by their
          // own checks and record no failure. A rate limit or a refused
          // credential also paused the automatic requests (openalex.ts).
          saveRecoveryState(recoveryState);
          passFailure = classifiedError;
          break;
        }
        if (blocksPass) {
          const queuedAt = Date.now();
          for (const [
            remainingTargetId,
            remainingItem,
          ] of selectedTargets.slice(index + 1)) {
            if (
              isPaperEffectivelyMonitored(remainingItem) !== true ||
              !getItemDoi(remainingItem) ||
              immediateCoverageReason(remainingItem) ||
              shouldSkipAutomaticCitationCheck(remainingItem)
            ) {
              continue;
            }
            recoveryState = recordAutomaticCheckFailure(
              recoveryState,
              remainingTargetId,
              classifiedError.kind,
              queuedAt,
              classifiedError.retryAfterMs,
            );
          }
          saveRecoveryState(recoveryState);
          break;
        }
        saveRecoveryState(recoveryState);
      }

      await new Promise<void>((resolve) => setTimeout(resolve, REQUEST_GAP_MS));
    }

    if (
      lifecycleVersion !== checkLifecycleVersion ||
      controller.signal.aborted ||
      storageFailed
    ) {
      return summary;
    }
    saveRecoveryState(recoveryState);
    if (suspended) {
      showCompletion(summary, newCitationTargets);
      if (storeMode) armAutomaticWake(recoveryState);
      return summary;
    }
    if (normalCheckDue && !fullPassBlocked) {
      const completedAt = new Date().toISOString();
      setPref("autoCheckLastRun", completedAt);
      showCompletion(summary, newCitationTargets);
      scheduleNextFrom(completedAt, recoveryState);
    } else {
      showCompletion(summary, newCitationTargets);
      // Under the store switch a check-wide failure pauses the scheduler
      // whichever entry hit it, a targeted check included: only the pending
      // retries wake it, and untouched papers stay due by their own checks.
      scheduleNextFrom(
        lastCheckAt,
        recoveryState,
        storeMode ? fullPassBlocked : normalCheckDue && fullPassBlocked,
      );
    }
    if (manual && passFailure) throw passFailure;
    return summary;
  } finally {
    if (activeCheckController === controller) {
      activeCheckController = undefined;
    }
    checkRunning = false;
    resolveActiveCheckCompletion?.();
    resolveActiveCheckCompletion = undefined;
    activeCheckCompletion = undefined;
    if (lifecycleVersion === checkLifecycleVersion) {
      if (storeMode) {
        if (pendingForcedCheck) {
          pendingForcedCheck = false;
          pendingTargetedCheckIds.clear();
          targetedWakeAt = undefined;
          forcedWakeAt = Date.now() + NEW_MONITOR_DELAY_MS;
          armAutomaticWake();
        } else if (pendingTargetedCheckIds.size) {
          targetedWakeAt = Date.now() + NEW_MONITOR_DELAY_MS;
          armAutomaticWake();
        }
      } else if (pendingForcedCheck) {
        pendingForcedCheck = false;
        pendingTargetedCheckIds.clear();
        schedule(NEW_MONITOR_DELAY_MS, true);
      } else if (pendingTargetedCheckIds.size) {
        scheduleTargetedCheck(NEW_MONITOR_DELAY_MS);
      }
      carryOutWaitingRequest();
    }
  }
}

/** Also called when the monitored set becomes ready. */
export function startAutomaticCitationChecks(): void {
  carryOutWaitingRequest();
  if (trackerStoreEnabled()) {
    // Armed also with periodic checks off: the health probe shares the timer.
    storeNormalPassBlocked = false;
    armAutomaticWake();
    return;
  }
  if (!periodicChecksEnabled()) return;
  const lastCheckAt = getPref("autoCheckLastRun") || undefined;
  const recoveryState = loadRecoveryState();
  if (isAutomaticCheckDue(lastCheckAt)) {
    // Only a failure of the whole service holds up the others: a paper that
    // needs the user has no retry, and nothing else would wake the checks.
    if (
      Object.values(recoveryState.pending).some(({ failureKind }) =>
        automaticCheckFailureBlocksPass(failureKind),
      )
    ) {
      scheduleNextFrom(lastCheckAt, recoveryState, true);
    } else {
      schedule(STARTUP_DELAY_MS);
    }
  } else {
    scheduleNextFrom(lastCheckAt, recoveryState);
  }
}

export function restartAutomaticCitationChecks(): void {
  // A settings change restarts the scheduler. Nothing in the stop path
  // rejects today and `start` is synchronous, but an unhandled rejection
  // here would leave automatic checking off with no record of why, so the
  // failure is recorded rather than left to the platform.
  // What waits stays with its callers and starts afterwards (design S3).
  void stopScheduler()
    .then(startAutomaticCitationChecks)
    .catch((error) => Zotero.logError(error as Error));
}

export function scheduleAutomaticCheckForNewMonitor(
  items: readonly Zotero.Item[],
): void {
  if (!periodicChecksEnabled()) return;
  for (const item of items) {
    pendingTargetedCheckIds.add(
      automaticCheckTargetId(item.libraryID, item.key),
    );
  }
  if (trackerStoreEnabled()) {
    if (!pendingTargetedCheckIds.size || checkRunning) return;
    targetedWakeAt = Date.now() + NEW_MONITOR_DELAY_MS;
    armAutomaticWake();
    return;
  }
  if (!pendingTargetedCheckIds.size || checkRunning || scheduledForcedCheck) {
    return;
  }
  scheduleTargetedCheck(NEW_MONITOR_DELAY_MS);
}

export function scheduleAutomaticCheckAfterConfigurationChange(): void {
  if (!periodicChecksEnabled()) return;
  pendingTargetedCheckIds.clear();
  if (checkRunning) {
    pendingForcedCheck = true;
    return;
  }
  if (trackerStoreEnabled()) {
    targetedWakeAt = undefined;
    forcedWakeAt = Date.now() + NEW_MONITOR_DELAY_MS;
    armAutomaticWake();
    return;
  }
  schedule(NEW_MONITOR_DELAY_MS, true);
}

export async function stopAutomaticCitationChecks(): Promise<void> {
  waitingRequest = undefined;
  await stopScheduler();
}

async function stopScheduler(): Promise<void> {
  checkLifecycleVersion += 1;
  activeCheckController?.abort();
  activeCheckController = undefined;
  if (checkTimer) clearTimeout(checkTimer);
  checkTimer = undefined;
  pendingForcedCheck = false;
  pendingTargetedCheckIds.clear();
  scheduledForcedCheck = false;
  forcedWakeAt = undefined;
  targetedWakeAt = undefined;
  failedPassRetryAt = undefined;
  await activeCheckCompletion;
}

function storeLastCheckAt(item: Zotero.Item): string | undefined {
  return trackerSummary(item)?.lastCheck?.at;
}

/** Due papers under the store switch, oldest last complete check first. */
function dueStoreTargetIds(
  targets: ReadonlyMap<string, Zotero.Item>,
  recoveryState: AutomaticCheckRecoveryStateV1,
  now: number,
  force: boolean,
): string[] {
  const dueRetries = new Set(dueAutomaticCheckTargetIds(recoveryState, now));
  const interval = intervalMs();
  const due: [string, string][] = [];
  for (const [targetId, item] of targets) {
    const lastCheckAt = storeLastCheckAt(item);
    if (!force) {
      // Coverage decides first: a paper OpenAlex cannot check now is not due.
      if (!(storeCoverageEligibleAt(item) <= now)) continue;
      if (targetId in recoveryState.pending) {
        if (!dueRetries.has(targetId)) continue;
      } else if (!isAutomaticCheckDue(lastCheckAt, now, interval)) continue;
    }
    due.push([targetId, lastCheckAt ?? ""]);
  }
  return due
    .sort(
      ([firstId, first], [secondId, second]) =>
        first.localeCompare(second) || firstId.localeCompare(secondId),
    )
    .map(([targetId]) => targetId);
}

/**
 * Under the store switch: when the scheduler wakes next, or undefined when
 * nothing will become due by itself. Each paper counts once, by its pending
 * retry when it has one (an action-required failure waits for the user), else
 * by its last complete check, and never before coverage lets the pass check
 * it, so it agrees with `dueStoreTargetIds`. While a check-wide failure
 * pauses the scheduler, only the pending retries wake it.
 */
function storeNextWakeAt(
  monitoring: EffectiveMonitoringSnapshot,
  recoveryState: AutomaticCheckRecoveryStateV1,
  normalPassBlocked: boolean,
): number | undefined {
  // Every OpenAlex response asks again (it moves the health probe), but the
  // answer changes only with what it is computed from.
  const inputs = [
    monitoring,
    trackerKnown(activeTrackerRuntime()?.projection.summaries()),
    JSON.stringify(recoveryState.pending),
    normalPassBlocked,
    intervalMs(),
  ];
  if (!inputs[1] || !nextWake?.inputs.every((one, i) => one === inputs[i]))
    nextWake = {
      inputs,
      at: computeStoreNextWakeAt(
        monitoring.items,
        recoveryState,
        normalPassBlocked,
      ),
    };
  return nextWake.at;
}

let nextWake:
  { inputs: readonly unknown[]; at: number | undefined } | undefined;

function computeStoreNextWakeAt(
  items: readonly Zotero.Item[],
  recoveryState: AutomaticCheckRecoveryStateV1,
  normalPassBlocked: boolean,
): number | undefined {
  const targets = monitoredTargets(items);
  const interval = intervalMs();
  let next = Number.NaN;
  for (const [targetId, item] of targets) {
    const eligibleAt = storeCoverageEligibleAt(item);
    if (Number.isNaN(eligibleAt)) continue;
    const pending = recoveryState.pending[targetId];
    let dueAt: number;
    if (pending) {
      if (pending.status !== "retry-pending") continue;
      dueAt = Date.parse(pending.nextAttemptAt ?? "");
      if (!Number.isFinite(dueAt)) continue;
    } else {
      if (normalPassBlocked) continue;
      const lastCheckTime = Date.parse(storeLastCheckAt(item) ?? "");
      dueAt = Number.isFinite(lastCheckTime)
        ? lastCheckTime + interval
        : Date.now();
    }
    dueAt = Math.max(dueAt, eligibleAt);
    if (!(dueAt >= next)) next = dueAt;
  }
  return Number.isNaN(next) ? undefined : next;
}

/**
 * When coverage lets the automatic pass check a paper: at once when OpenAlex
 * covers it or it was not assessed, at the recheck date of a paper OpenAlex
 * did not find, and never (NaN) while it has no usable DOI or is excluded;
 * those wait for a change of the item or a forced check.
 */
function storeCoverageEligibleAt(item: Zotero.Item): number {
  const availability = getCitationAvailability(item);
  if (availability.kind === "available" || availability.kind === "unverified")
    return Number.NEGATIVE_INFINITY;
  if (availability.kind === "not-found") {
    // As `shouldSkipAutomaticCitationCheck`: an unreadable date skips nothing.
    const recheckAt = Date.parse(availability.nextRecheckAt);
    return Number.isFinite(recheckAt) ? recheckAt : Number.NEGATIVE_INFINITY;
  }
  return Number.NaN;
}

function fetchedCheckComplete(result: {
  totalCount: number;
  works: { id: string }[];
}): boolean {
  return (
    new Set(normalizeOpenAlexWorkIds(result.works.map((work) => work.id)))
      .size >= result.totalCount
  );
}

// ---- The one admission decision under the tracker store switch (R3) ----

type AutomaticWakeReason =
  | "due"
  | "coverage"
  | "paper-retry"
  | "credential-retry"
  | "targeted"
  | "forced"
  | "health";

interface AutomaticWake {
  reason: AutomaticWakeReason;
  /** The first time the reason's own prerequisites hold; undefined: never. */
  at: number | undefined;
}

function pauseDeadline(pause: AutomaticCheckPause): number | undefined {
  return pause.kind === "rate-limit" ? pause.until : pause.retryAt;
}

/** The one gate of automatic OpenAlex requests: false while a pause holds. */
export function automaticRequestAllowed(
  pause: AutomaticCheckPause | undefined,
  now: number,
): boolean {
  if (!pause) return true;
  const deadline = pauseDeadline(pause);
  return deadline !== undefined && now >= deadline;
}

/**
 * The single next-wake decision: the earliest time at which a wake reason is
 * due and the gate admits it, or undefined when nothing will be admitted by
 * itself (no reason, or a credential pause without a designated retry).
 */
export function nextAutomaticWakeAt(
  wakes: readonly AutomaticWake[],
  pause: AutomaticCheckPause | undefined,
  now: number,
): number | undefined {
  const deadline = pause ? pauseDeadline(pause) : now;
  if (deadline === undefined) return undefined;
  let next: number | undefined;
  for (const wake of wakes) {
    if (wake.at === undefined) continue;
    const at = Math.max(now, wake.at, deadline);
    if (next === undefined || at < next) next = at;
  }
  return next;
}

/** Sets a check-wide pause and arms the timer from the decision again. */
export function recordAutomaticCheckPause(pause: AutomaticCheckPause): void {
  storeAutomaticCheckPause(pause);
  if (trackerStoreEnabled()) armAutomaticWake();
}

/**
 * The health probe as a wake reason (design G-2): `at` is when it is next
 * due, undefined to withdraw it. A probe due now and admitted runs at once.
 */
export function scheduleAutomaticHealthProbe(
  at: number | undefined,
  probe: () => void,
): void {
  healthWake = at === undefined ? undefined : { at, probe };
  const now = Date.now();
  if (
    healthWake &&
    healthWake.at <= now &&
    automaticRequestAllowed(currentAutomaticCheckPause(now), now)
  ) {
    healthWake = undefined;
    probe();
  }
  // A withdrawn probe leaves the timer as it is: a wake that finds nothing
  // arms again. A running pass arms the timer when it ends; every response
  // of it moves the probe's time.
  if (healthWake && !checkRunning) armAutomaticWake();
}

function automaticWakes(
  recoveryState: AutomaticCheckRecoveryStateV1,
  now: number,
): AutomaticWake[] {
  const wakes: AutomaticWake[] = [];
  if (healthWake) wakes.push({ reason: "health", at: healthWake.at });
  const monitoring = getEffectiveMonitoringSnapshot();
  if (!periodicChecksEnabled() || monitoring.pending) return wakes;
  const dueAt = storeNextWakeAt(
    monitoring,
    recoveryState,
    storeNormalPassBlocked,
  );
  wakes.push(
    {
      reason: "due",
      at:
        dueAt === undefined
          ? undefined
          : Math.max(dueAt, now + STARTUP_DELAY_MS),
    },
    { reason: "targeted", at: targetedWakeAt },
    { reason: "forced", at: forcedWakeAt },
    { reason: "paper-retry", at: failedPassRetryAt },
  );
  return wakes;
}

/** Arms the one timer from the one decision, or leaves it unarmed. */
function armAutomaticWake(recoveryState = loadRecoveryState()): void {
  const now = Date.now();
  const at = nextAutomaticWakeAt(
    automaticWakes(recoveryState, now),
    currentAutomaticCheckPause(now),
    now,
  );
  // Never a zero-delay loop: a wake is always strictly later.
  const wakeAt = at === undefined ? undefined : Math.max(now + 1_000, at);
  if (checkTimer && wakeAt === armedWakeAt) return;
  if (checkTimer) clearTimeout(checkTimer);
  checkTimer = undefined;
  armedWakeAt = wakeAt;
  if (wakeAt === undefined) return;
  checkTimer = setTimeout(
    () =>
      publishIf(ticket, () => {
        checkTimer = undefined;
        armedWakeAt = undefined;
        automaticWake();
      }),
    wakeAt - now,
  );
  // A replaced timer's callback changes nothing.
  const ticket = publicationTicket(() => checkTimer);
}

function automaticWake(): void {
  const now = Date.now();
  if (!automaticRequestAllowed(currentAutomaticCheckPause(now), now)) {
    armAutomaticWake();
    return;
  }
  if (healthWake && healthWake.at <= now) {
    const { probe } = healthWake;
    healthWake = undefined;
    try {
      probe();
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
  if (!periodicChecksEnabled() || checkRunning) {
    armAutomaticWake();
    return;
  }
  const force = forcedWakeAt !== undefined && forcedWakeAt <= now;
  if (force) {
    forcedWakeAt = undefined;
    targetedWakeAt = undefined;
  }
  failedPassRetryAt = undefined;
  // The pass arms the timer again when it ends, refused or not.
  void runAutomaticCitationCheck(force).catch((error: unknown) => {
    Zotero.logError(error as Error);
    if (force) forcedWakeAt = Date.now() + RETRY_DELAY_MS;
    else failedPassRetryAt = Date.now() + RETRY_DELAY_MS;
    armAutomaticWake();
  });
}

import { fetchItemCitationCheck, getItemDoi } from "./doi";
import {
  admitAutomaticOpenAlexRequests,
  classifyOpenAlexError,
  isOpenAlexRequestCancelled,
  type OpenAlexErrorKind,
  type OpenAlexRequestError,
} from "./openalex";
import {
  clearServiceWait,
  currentAutomaticCheckPause,
  onAutomaticChecksReleased,
  recordServiceFailure,
  serviceWaitEnd,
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
  type PendingAutomaticCheckTarget,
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
import { monitoringReconciled } from "./monitoringProjection";
import type { CheckCoordination } from "./trackerStore/scheduleContract";

const STARTUP_DELAY_MS = 15_000;
const NEW_MONITOR_DELAY_MS = 3_000;
const RETRY_DELAY_MS = 60 * 60 * 1000;
const REQUEST_GAP_MS = 300;
/** A longer timer would be due at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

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
/** An event wakes a pass soon; `nextAskAt` says what it asks for. */
let wakeSoonAt: number | undefined;
let failedPassRetryAt: number | undefined;
let healthWake: { at: number; probe: () => void } | undefined;
let armedWakeAt: number | undefined;
/** The running pass has asked for nothing yet: it waits for the synchronization. */
let passWaits = false;
/** What cannot start yet (`carryOutWaitingRequest`): a Check Now while the
 * monitored set is pending or a pass runs, the forced requests, without the
 * tracker store switch also the targeted ones, that came while the set was
 * pending, and what such a pass had not done when it became pending (design
 * F1a, S3). */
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
  if (
    trackerStoreEnabled() &&
    periodicChecksEnabled() &&
    !waitingRequest.manual
  ) {
    // It runs at the wake, when no pause holds.
    wakeSoonAt = Date.now();
    armAutomaticWake();
    return;
  }
  const run = runWaitingRequest(waitingRequest);
  if (!run.taken)
    run.pass.catch((error: unknown) => Zotero.logError(error as Error));
}

/** `taken`: the callers that waited report how it ends. */
function runWaitingRequest(request: NonNullable<typeof waitingRequest>): {
  pass: Promise<unknown>;
  taken: boolean;
} {
  const { force, all, targetIds, manual, callers, rest } = request;
  waitingRequest = undefined;
  const waited = callers.length
    ? (run: Promise<unknown>) => {
        for (const caller of callers) caller(run);
      }
    : undefined;
  const pass = runAutomaticCitationCheck(
    force,
    all ? undefined : [...targetIds],
    { manual, waited, rest: rest && !all },
  );
  waited?.(pass);
  return { pass, taken: Boolean(waited) };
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
  const retryAt = nextAutomaticCheckRetryAt(state);
  // While OpenAlex as a whole fails, nothing is retried before that wait ends.
  const waitEnd = serviceWaitEnd();
  return {
    retryPending: pending.filter((target) => target.status === "retry-pending")
      .length,
    actionRequired: pending.filter(
      (target) => target.status === "action-required",
    ).length,
    nextRetryAt:
      retryAt && waitEnd !== undefined && Date.parse(retryAt) < waitEnd
        ? new Date(waitEnd).toISOString()
        : retryAt,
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
  if (trackerStoreEnabled())
    return runStoreCheck(force, requestedTargetIds, options);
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
    return undefined;
  }
  if (force && !requestedTargetIds?.length) {
    pendingTargetedCheckIds.clear();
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
  const normalCheckDue =
    options.rest === true ||
    (!targetedCheck && (force || isAutomaticCheckDue(lastCheckAt, now)));
  const dueRecoveryTargetIds = dueAutomaticCheckTargetIds(recoveryState, now);
  if (
    !normalCheckDue &&
    !requestedTargetIds?.length &&
    !dueRecoveryTargetIds.length
  ) {
    scheduleNextFrom(lastCheckAt, recoveryState);
    return undefined;
  }

  if (!targets.size) {
    const completedAt = new Date(now).toISOString();
    if (normalCheckDue) setPref("autoCheckLastRun", completedAt);
    scheduleNextFrom(normalCheckDue ? completedAt : lastCheckAt, recoveryState);
    return emptySummary();
  }

  const lifecycleVersion = checkLifecycleVersion;
  const controller = new (
    ztoolkit.getGlobal("AbortController") as typeof AbortController
  )();
  beginCheck(controller);
  setPref("autoCheckLastAttempt", new Date(now).toISOString());
  const summary = emptySummary();
  const newCitationTargets: NewCitationNotificationTarget[] = [];
  const selectedTargetIds = selectAutomaticCheckTargetIds(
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
        recoveryState = removeAutomaticCheckTarget(recoveryState, targetId);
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
        if (isOpenAlexRequestCancelled(error)) break;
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
      controller.signal.aborted
    ) {
      return summary;
    }
    saveRecoveryState(recoveryState);
    if (suspended) {
      showCompletion(summary, newCitationTargets);
      return summary;
    }
    if (normalCheckDue && !fullPassBlocked) {
      const completedAt = new Date().toISOString();
      setPref("autoCheckLastRun", completedAt);
      showCompletion(summary, newCitationTargets);
      scheduleNextFrom(completedAt, recoveryState);
    } else {
      showCompletion(summary, newCitationTargets);
      scheduleNextFrom(
        lastCheckAt,
        recoveryState,
        normalCheckDue && fullPassBlocked,
      );
    }
    return summary;
  } finally {
    endCheck(controller);
    if (lifecycleVersion === checkLifecycleVersion) {
      if (pendingForcedCheck) {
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

function emptySummary(): AutomaticCheckSummary {
  return {
    checked: 0,
    skippedWithoutDoi: 0,
    skippedUnavailable: 0,
    newCitations: 0,
    baselinesCreated: 0,
    failures: 0,
  };
}

function beginCheck(controller: AbortController): void {
  checkRunning = true;
  activeCheckCompletion = new Promise<void>((resolve) => {
    resolveActiveCheckCompletion = resolve;
  });
  activeCheckController = controller;
}

function endCheck(controller: AbortController): void {
  if (activeCheckController === controller) activeCheckController = undefined;
  checkRunning = false;
  resolveActiveCheckCompletion?.();
  resolveActiveCheckCompletion = undefined;
  activeCheckCompletion = undefined;
}

/** Also called when the monitored set becomes ready. */
export function startAutomaticCitationChecks(): void {
  carryOutWaitingRequest();
  if (trackerStoreEnabled()) {
    // Not at the load of the module, which would keep it in every bundle.
    onAutomaticChecksReleased(releaseAutomaticChecks);
    // Armed also with periodic checks off: the health probe shares the timer.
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
  if (trackerStoreEnabled()) {
    noteMonitoredSetChange({ added: items });
    return;
  }
  if (!periodicChecksEnabled()) return;
  for (const item of items) {
    pendingTargetedCheckIds.add(
      automaticCheckTargetId(item.libraryID, item.key),
    );
  }
  if (!pendingTargetedCheckIds.size || checkRunning || scheduledForcedCheck) {
    return;
  }
  scheduleTargetedCheck(NEW_MONITOR_DELAY_MS);
}

export function scheduleAutomaticCheckAfterConfigurationChange(): void {
  if (trackerStoreEnabled()) {
    // A paper that is not due stays so. What was refused may be asked again.
    releaseAutomaticChecks(true);
    return;
  }
  if (!periodicChecksEnabled()) return;
  pendingTargetedCheckIds.clear();
  if (checkRunning) {
    pendingForcedCheck = true;
    return;
  }
  schedule(NEW_MONITOR_DELAY_MS, true);
}

export async function stopAutomaticCitationChecks(): Promise<void> {
  waitingRequest = undefined;
  onAutomaticChecksReleased(undefined);
  marks.clear();
  marksRevision += 1;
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
  wakeSoonAt = undefined;
  failedPassRetryAt = undefined;
  armedWakeAt = undefined;
  clearServiceWait();
  await activeCheckCompletion;
}

// ---- The checks under the tracker store switch (`scheduleContract.ts`) ----

let coordination:
  | (CheckCoordination & {
      /** The start of the plugin, from which the drawn delay counts. */
      startedAt: number;
    })
  | undefined;

/** What the checks need to share the work with other computers. */
export function setAutomaticCheckCoordination(
  given: CheckCoordination | undefined,
): void {
  coordination = given && { ...given, startedAt: Date.now() };
}

/** What an event left at a paper. It ends when an attempt that began after it has
 * ended with a result or a recorded failure. */
interface CheckMarks {
  /** Its DOI was changed here. Each change is another object. */
  doi?: object;
  /** It is new in the monitored set: by a page that came at `pageAt`, or here. */
  fresh?: { pageAt?: number };
}

const marks = new Map<string, CheckMarks>();
let marksRevision = 0;

function setMarks(targetId: string, given: CheckMarks): void {
  if (given.doi || given.fresh) marks.set(targetId, given);
  else marks.delete(targetId);
  marksRevision += 1;
}

/** Ends the marks that an attempt began with; one that came later stays. */
function endMarks(targetId: string, began: CheckMarks): void {
  const { doi, fresh } = marks.get(targetId) ?? {};
  setMarks(targetId, {
    doi: doi === began.doi ? undefined : doi,
    fresh: fresh === began.fresh ? undefined : fresh,
  });
}

/** What the reconciliation of the monitored set found. */
export interface MonitoredSetChange {
  /** New here in any way but by a page. */
  added?: readonly Zotero.Item[];
  /** New because a page turned their monitoring on, with its arrival. */
  addedByPage?: ReadonlyMap<Zotero.Item, number>;
  doiChanged?: readonly Zotero.Item[];
  removed?: readonly { libraryID: number; key: string }[];
}

/** Notes what `nextAskAt` needs of it and wakes a pass. It makes no paper due. */
export function noteMonitoredSetChange(change: MonitoredSetChange): void {
  const id = (item: { libraryID: number; key: string }) =>
    automaticCheckTargetId(item.libraryID, item.key);
  for (const target of change.removed ?? []) setMarks(id(target), {});
  const begun = new Set<string>();
  const begin = (item: Zotero.Item, given: CheckMarks) => {
    begun.add(id(item));
    setMarks(id(item), { ...marks.get(id(item)), ...given });
  };
  for (const item of change.added ?? []) begin(item, { fresh: {} });
  for (const [item, pageAt] of change.addedByPage ?? [])
    begin(item, { fresh: { pageAt } });
  for (const item of change.doiChanged ?? []) begin(item, { doi: {} });
  if (!begun.size) return;
  dropFailures(({ targetId }) => begun.has(targetId));
  wakeSoon();
}

function wakeSoon(): void {
  wakeSoonAt = Date.now() + NEW_MONITOR_DELAY_MS;
  armAutomaticWake();
}

/** The present failures are changed, never a copy of a pass: an event can take one
 * away while the pass runs. */
function changeFailures(
  change: (
    state: AutomaticCheckRecoveryStateV1,
  ) => AutomaticCheckRecoveryStateV1,
): void {
  const state = loadRecoveryState();
  const changed = change(state);
  if (changed !== state) saveRecoveryState(changed);
}

/** Answers whether there was one to drop. */
function dropFailures(
  over: (failure: PendingAutomaticCheckTarget) => boolean,
): boolean {
  let dropped = false;
  changeFailures((state) => {
    const pending = Object.entries(state.pending).filter(
      ([, failure]) => !over(failure),
    );
    dropped = pending.length < Object.keys(state.pending).length;
    return dropped ? { ...state, pending: Object.fromEntries(pending) } : state;
  });
  return dropped;
}

/** A failure decides nothing any more once a later check is complete, whichever
 * computer made it. A refused key belongs to this computer. */
function failureIsOver(
  failure: PendingAutomaticCheckTarget,
  lastCheckAt: number,
): boolean {
  return (
    failure.failureKind !== "authentication" &&
    Date.parse(failure.lastFailedAt) <= lastCheckAt
  );
}

/** Drops the failures of these papers that are over. */
function dropSettledFailures(
  targets: ReadonlyMap<string, Zotero.Item>,
): boolean {
  return dropFailures((failure) => {
    const item = targets.get(failure.targetId);
    return Boolean(item) && failureIsOver(failure, storeLastCheckTime(item!));
  });
}

/** After every publication of the store: a page can bring a later check, or a
 * coverage that lets a paper be checked earlier than the timer is set for. */
export function trackerChecksChanged(): void {
  const monitoring = getEffectiveMonitoringSnapshot();
  if (monitoring.pending) return;
  const dropped =
    Boolean(getPref("autoCheckRecoveryState")) &&
    dropSettledFailures(monitoredTargets(monitoring.items));
  if (dropped || checkTimer) armAutomaticWake();
}

/** OpenAlex may be asked again earlier than planned. */
function releaseAutomaticChecks(byCredential: boolean): void {
  if (byCredential)
    dropFailures(({ failureKind }) => failureKind === "authentication");
  wakeSoon();
}

/** NaN without a complete check. */
function storeLastCheckTime(item: Zotero.Item): number {
  return Date.parse(trackerSummary(item)?.lastCheck?.at ?? "");
}

/** What `nextAskAt` decides on beside the paper. */
interface AskContext {
  now: number;
  interval: number;
  failures: AutomaticCheckRecoveryStateV1["pending"];
  /** The end of the wait for the service. */
  notBefore: number;
  shared: typeof coordination;
}

function askContext(interval = intervalMs()): AskContext {
  const now = Date.now();
  return {
    now,
    interval,
    failures: loadRecoveryState().pending,
    notBefore: serviceWaitEnd(now) ?? Number.NEGATIVE_INFINITY,
    shared: coordination?.active() ? coordination : undefined,
  };
}

/**
 * The one question of the automatic checks: from when on a monitored paper is asked
 * for; Infinity for never. The wake, the list of a pass and the look before each
 * request all use it, so that they cannot disagree.
 */
function nextAskAt(
  targetId: string,
  item: Zotero.Item,
  { now, interval, failures, notBefore, shared }: AskContext,
): number {
  const eligibleAt = storeCoverageEligibleAt(item);
  if (Number.isNaN(eligibleAt)) return Number.POSITIVE_INFINITY;
  const earliest = Math.max(eligibleAt, notBefore);
  if (marks.get(targetId)?.doi) return earliest;

  const lastCheckAt = storeLastCheckTime(item);
  let at = Number.isNaN(lastCheckAt)
    ? Number.NEGATIVE_INFINITY
    : lastCheckAt + interval;
  // Otherwise the paper would count as new when it falls due a day later.
  if (at > now) marks.delete(targetId);
  const fresh = marks.get(targetId)?.fresh;
  const failure = failures[targetId];
  if (failure && !failureIsOver(failure, lastCheckAt))
    at = failure.nextAttemptAt
      ? Date.parse(failure.nextAttemptAt)
      : Number.POSITIVE_INFINITY;
  // Linked computers hold the same last checks, so the same paper falls due on all of
  // them in the same second. What is new here only this one knows of.
  if (shared && !(fresh && fresh.pageAt === undefined))
    at = Math.max(at, shared.startedAt, fresh?.pageAt ?? at) + shared.delayMs;
  return Math.max(at, earliest);
}

let leastAsk: { inputs: readonly unknown[]; at: number } | undefined;

/** The least `nextAskAt` of the monitored papers. Every OpenAlex response asks again,
 * because it moves the health probe, but the answer changes only with its inputs. */
function leastAskAt(monitoring: EffectiveMonitoringSnapshot): number {
  const interval = intervalMs();
  const inputs = [
    monitoring,
    trackerKnown(activeTrackerRuntime()?.projection.summaries()),
    getPref("autoCheckRecoveryState"),
    interval,
    serviceWaitEnd(),
    coordination?.active() && coordination,
    marksRevision,
  ];
  if (!inputs[1] || !leastAsk?.inputs.every((one, i) => one === inputs[i])) {
    const context = askContext(interval);
    let at = Number.POSITIVE_INFINITY;
    for (const [targetId, item] of monitoredTargets(monitoring.items))
      at = Math.min(at, nextAskAt(targetId, item, context));
    leastAsk = { inputs, at };
  }
  return leastAsk!.at;
}

/** Drawn, so that two computers that begin at the same time seldom ask for the same
 * paper. */
function inDrawnOrder(
  selected: readonly [string, Zotero.Item][],
): [string, Zotero.Item][] {
  const order = selected
    .map((target) => ({ target, at: storeLastCheckTime(target[1]) || 0 }))
    .sort((a, b) => a.at - b.at || a.target[0].localeCompare(b.target[0]))
    .map(({ target }) => target);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

async function runStoreCheck(
  force: boolean,
  requestedTargetIds: readonly string[] | undefined,
  options: AutomaticCheckOptions,
): Promise<AutomaticCheckSummary | undefined> {
  if (checkRunning) {
    if (options.manual && passWaits) {
      // The user does not queue behind a long synchronization.
      activeCheckController?.abort();
      await activeCheckCompletion;
      return runStoreCheck(force, requestedTargetIds, options);
    }
    if (force) waitToStart(force, requestedTargetIds, options);
    return undefined;
  }
  if (!force && !periodicChecksEnabled()) return undefined;

  const lifecycleVersion = checkLifecycleVersion;
  const controller = createZoteroAbortController();
  const { signal } = controller;
  beginCheck(controller);
  try {
    if (!options.manual && coordination) {
      passWaits = true;
      try {
        await coordination.beforeChecks(signal);
        await monitoringReconciled(signal);
      } finally {
        passWaits = false;
      }
      if (signal.aborted) return undefined;
    }
    return await runStorePass(signal, force, requestedTargetIds, options);
  } finally {
    endCheck(controller);
    if (lifecycleVersion === checkLifecycleVersion) {
      armAutomaticWake();
      carryOutWaitingRequest();
    }
  }
}

/** The pass itself; everything it decides on is read here. */
async function runStorePass(
  signal: AbortSignal,
  force: boolean,
  requestedTargetIds: readonly string[] | undefined,
  options: AutomaticCheckOptions,
): Promise<AutomaticCheckSummary | undefined> {
  const requested = requestedTargetIds?.length
    ? new Set(requestedTargetIds)
    : undefined;
  const monitoring = getEffectiveMonitoringSnapshot();
  if (monitoring.pending) {
    // Which papers are monitored is not known yet: the pass records nothing. Due
    // papers stay due, and the user's request waits.
    if (force) waitToStart(force, requestedTargetIds, options);
    return undefined;
  }
  // An inert, suspended or stopped store takes no checks.
  if (!trackerStoreWritable()) return undefined;
  const admitted = () =>
    automaticRequestAllowed(currentAutomaticCheckPause(), Date.now());
  if (!options.manual && !admitted()) return undefined;

  const targets = monitoredTargets(monitoring.items);
  dropFailures(({ targetId }) => !targets.has(targetId));
  dropSettledFailures(targets);
  const interval = intervalMs();
  const context = askContext(interval);
  const selected = [...targets].filter(
    ([targetId, item]) =>
      (!requested || requested.has(targetId)) &&
      (force || nextAskAt(targetId, item, context) <= context.now),
  );
  if (!selected.length) {
    // A pass that found nothing due decides its wake afresh.
    if (checkTimer) clearTimeout(checkTimer);
    checkTimer = undefined;
    return requested && force ? emptySummary() : undefined;
  }

  // Each automatic request, every page and retry, passes the one gate.
  if (!options.manual) admitAutomaticOpenAlexRequests(signal, admitted);
  setPref("autoCheckLastAttempt", new Date(context.now).toISOString());
  const summary = emptySummary();
  const newCitationTargets: NewCitationNotificationTarget[] = [];
  /** A failure that holds for every other paper too. */
  let passFailure: OpenAlexRequestError | undefined;
  /** The monitored set became pending during the pass. */
  let suspended = false;
  const order = inDrawnOrder(selected);

  for (let index = 0; index < order.length; index += 1) {
    if (signal.aborted) return summary;
    const [targetId, item] = order[index];
    // Whether the paper is monitored is asked before anything is changed for it,
    // and again when its turn has come (design S2).
    let monitored = isPaperEffectivelyMonitored(item);
    if (monitored === true && shouldSkipAutomaticCitationCheck(item)) {
      if (immediateCoverageReason(item) === "missing-doi")
        summary.skippedWithoutDoi += 1;
      else summary.skippedUnavailable = (summary.skippedUnavailable || 0) + 1;
      changeFailures((state) => removeAutomaticCheckTarget(state, targetId));
      continue;
    }

    let began: CheckMarks = {};
    /** The attempt ended for this paper, with a failure or without one. */
    const ended = (failure?: OpenAlexErrorKind, retryAfterMs?: number) => {
      changeFailures((state) =>
        failure
          ? recordAutomaticCheckFailure(
              state,
              targetId,
              failure,
              Date.now(),
              retryAfterMs,
            )
          : removeAutomaticCheckTarget(state, targetId),
      );
      endMarks(targetId, began);
    };
    try {
      const result =
        monitored === true
          ? await fetchItemCitationCheck(item, undefined, signal, () => {
              monitored = isPaperEffectivelyMonitored(item);
              began = { ...marks.get(targetId) };
              const now = askContext(interval);
              return (
                monitored === true &&
                (force || nextAskAt(targetId, item, now) <= now.now)
              );
            })
          : undefined;
      if (!result) {
        // Not monitored any more, or another computer has checked it meanwhile.
        if (monitored !== "unknown") continue;
        suspended = true;
        if (force)
          waitToStart(
            force,
            order.slice(index).map(([rest]) => rest),
            { ...options, rest: !requested || options.rest },
          );
        break;
      }
      // An incomplete list is an answer, but the paper stays due; the retry
      // spaces its repetitions.
      ended(fetchedCheckComplete(result) ? undefined : "server");
      summary.checked += 1;
      const { newWorkIds, baselineCreated } = result.citationCheck;
      summary.newCitations += newWorkIds.length;
      if (newWorkIds.length)
        newCitationTargets.push({
          libraryID: item.libraryID,
          key: item.key,
          workIds: newWorkIds,
        });
      if (baselineCreated) summary.baselinesCreated += 1;
    } catch (error) {
      if (isOpenAlexRequestCancelled(error) || signal.aborted) break;
      if (!trackerStoreWritable()) {
        // A storage failure is not the paper's: nothing is recorded for it or for
        // the untouched papers, which stay due after a restart.
        Zotero.logError(error as Error);
        return summary;
      }
      if (error instanceof CitationCoverageUnavailableError) {
        summary.skippedUnavailable = (summary.skippedUnavailable || 0) + 1;
        ended();
        continue;
      }
      if (error instanceof IncompleteCitationCheckError) {
        // No baseline from an incomplete first check: nothing was recorded, so it
        // counts as a failure, not as checked.
        Zotero.logError(error);
        summary.failures += 1;
        ended("server");
      } else {
        const failure = classifyOpenAlexError(error);
        if (failure.credentialReplaced) {
          // The failure says nothing of the paper or of the present credential:
          // the same paper is asked for again (design S4).
          index -= 1;
          continue;
        }
        Zotero.logError(failure);
        summary.failures += 1;
        ended(failure.kind, failure.retryAfterMs);
        if (automaticCheckFailureBlocksPass(failure.kind)) {
          // It holds for the service, not for the papers that were not asked. A
          // refused key and a rate limit have their own pause too (openalex.ts).
          if (failure.kind !== "authentication") recordServiceFailure();
          passFailure = failure;
          break;
        }
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, REQUEST_GAP_MS));
  }

  if (signal.aborted) return summary;
  if ((!requested || options.rest) && !passFailure && !suspended)
    setPref("autoCheckLastRun", new Date().toISOString());
  showCompletion(summary, newCitationTargets);
  if (options.manual && passFailure) throw passFailure;
  return summary;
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

type AutomaticWakeReason = "due" | "paper-retry" | "soon" | "health";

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

function automaticWakes(now: number): AutomaticWake[] {
  const wakes: AutomaticWake[] = [];
  if (healthWake) wakes.push({ reason: "health", at: healthWake.at });
  // A running pass arms the timer when it ends.
  if (checkRunning || !periodicChecksEnabled() || !trackerStoreWritable())
    return wakes;
  const monitoring = getEffectiveMonitoringSnapshot();
  if (monitoring.pending) return wakes;
  const dueAt = leastAskAt(monitoring);
  // Setting the timer again does not put off a wake that is near already.
  const soonest = Math.min(
    now + STARTUP_DELAY_MS,
    (checkTimer && armedWakeAt) ?? Number.POSITIVE_INFINITY,
  );
  wakes.push(
    {
      reason: "due",
      at: Number.isFinite(dueAt)
        ? Math.max(dueAt, soonest)
        : dueAt < 0
          ? soonest
          : undefined,
    },
    {
      reason: "soon",
      at: wakeSoonAt && Math.max(wakeSoonAt, serviceWaitEnd(now) ?? 0),
    },
    { reason: "paper-retry", at: failedPassRetryAt },
  );
  return wakes;
}

/** Arms the one timer from the one decision, or leaves it unarmed. */
function armAutomaticWake(): void {
  const now = Date.now();
  const at = nextAutomaticWakeAt(
    automaticWakes(now),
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
  const delay = Math.min(wakeAt - now, LONGEST_TIMER_MS);
  checkTimer = setTimeout(
    () =>
      publishIf(ticket, () => {
        checkTimer = undefined;
        armedWakeAt = undefined;
        if (delay === LONGEST_TIMER_MS) armAutomaticWake();
        else automaticWake();
      }),
    delay,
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
  if (wakeSoonAt !== undefined && wakeSoonAt <= now) wakeSoonAt = undefined;
  failedPassRetryAt = undefined;
  // The pass arms the timer again when it ends, refused or not.
  const pass = waitingRequest
    ? runWaitingRequest(waitingRequest).pass
    : runAutomaticCitationCheck();
  void pass.catch((error: unknown) => {
    Zotero.logError(error as Error);
    failedPassRetryAt = Date.now() + RETRY_DELAY_MS;
    armAutomaticWake();
  });
}

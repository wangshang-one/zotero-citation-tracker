import { getPref, setPref } from "../utils/prefs";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";
import { automaticCheckRetryDelayMs } from "./automaticCheckRecovery";

/**
 * The check-wide pause of automatic OpenAlex requests under the tracker store
 * switch (design R3). A rate-limit pause ends at its time; a credential pause
 * ends on a credential change, with a successful response to the present key or
 * at its designated retry. Both can hold at
 * once; each ends only by its own release condition. It is kept in a
 * preference, as the per-paper retries are, so that a scheduler restart keeps
 * it.
 */
export type AutomaticCheckPause =
  | { kind: "rate-limit"; until: number }
  | { kind: "authentication"; retryAt?: number };

interface StoredPauses {
  rateLimitUntil?: number;
  authentication?: { retryAt?: number };
}

function loadPauses(): StoredPauses {
  const text = getPref("autoCheckPause");
  if (!text) return {};
  try {
    const value = JSON.parse(text) as StoredPauses;
    return value && typeof value === "object" ? value : {};
  } catch (error) {
    Zotero.logError(error as Error);
    return {};
  }
}

function savePauses(pauses: StoredPauses): void {
  setPref(
    "autoCheckPause",
    pauses.rateLimitUntil === undefined && !pauses.authentication
      ? ""
      : JSON.stringify(pauses),
  );
}

/** The pause that holds at `now`, both kinds folded into one, or undefined. */
export function currentAutomaticCheckPause(
  now = Date.now(),
): AutomaticCheckPause | undefined {
  if (!trackerStoreEnabled()) return undefined;
  const pauses = loadPauses();
  let released = false;
  if (pauses.rateLimitUntil !== undefined && now >= pauses.rateLimitUntil) {
    delete pauses.rateLimitUntil;
    released = true;
  }
  const retryAt = pauses.authentication?.retryAt;
  if (retryAt !== undefined && now >= retryAt) {
    delete pauses.authentication;
    released = true;
  }
  if (released) savePauses(pauses);
  if (pauses.authentication && pauses.authentication.retryAt === undefined)
    return { kind: "authentication" };
  if (pauses.rateLimitUntil === undefined)
    return pauses.authentication
      ? { kind: "authentication", retryAt: pauses.authentication.retryAt }
      : undefined;
  return {
    kind: "rate-limit",
    until: Math.max(
      pauses.rateLimitUntil,
      pauses.authentication?.retryAt ?? pauses.rateLimitUntil,
    ),
  };
}

/** Records a pause; a later rate limit never shortens an earlier one. */
export function storeAutomaticCheckPause(pause: AutomaticCheckPause): void {
  if (!trackerStoreEnabled()) return;
  const pauses = loadPauses();
  if (pause.kind === "rate-limit")
    pauses.rateLimitUntil = Math.max(pauses.rateLimitUntil ?? 0, pause.until);
  else
    pauses.authentication =
      pause.retryAt === undefined ? {} : { retryAt: pause.retryAt };
  savePauses(pauses);
}

/** Ends a credential pause, never a rate-limit pause; says whether one held. */
export function endAutomaticCredentialPause(): boolean {
  if (!trackerStoreEnabled()) return false;
  const pauses = loadPauses();
  if (!pauses.authentication) return false;
  delete pauses.authentication;
  savePauses(pauses);
  return true;
}

/**
 * While OpenAlex as a whole fails, no paper is asked for by itself. The wait
 * grows with the failures since the last citation list came. It is kept in
 * memory only, so that a restart begins without it.
 */
let serviceWaitUntil = 0;
let serviceFailures = 0;

/** A request for a paper failed for a reason that holds for every other one. A
 * failure during the wait, of a check by hand, changes nothing. */
export function recordServiceFailure(now = Date.now()): void {
  if (serviceWaitEnd(now) !== undefined) return;
  serviceFailures += 1;
  serviceWaitUntil =
    now + (automaticCheckRetryDelayMs("server", serviceFailures) ?? 0);
}

/** The end of the wait that holds at `now`, or undefined. */
export function serviceWaitEnd(now = Date.now()): number | undefined {
  return now < serviceWaitUntil ? serviceWaitUntil : undefined;
}

/** The citation list of a paper came: the next wait is the shortest again. A
 * lookup or a page can still come while the lists fail. */
export function citationListCame(): void {
  serviceFailures = 0;
}

export function clearServiceWait(): void {
  serviceWaitUntil = 0;
  serviceFailures = 0;
}

let released: ((byCredential: boolean) => void) | undefined;

/** Sets what happens when the automatic checks may ask again earlier than
 * planned; `byCredential`: the present key is not a refused one. */
export function onAutomaticChecksReleased(listener: typeof released): void {
  released = listener;
}

/** OpenAlex answered a request made here with the present key. Any answer ends
 * the wait for the service; one that is no error ends the credential pause. */
export function openAlexAnswered(successful: boolean): void {
  if (!trackerStoreEnabled()) return;
  const waited = serviceWaitEnd() !== undefined;
  serviceWaitUntil = 0;
  const byCredential = successful && endAutomaticCredentialPause();
  if (waited || byCredential) released?.(byCredential);
}

/** Another key was stored: what the old one was refused for is over. */
export function openAlexKeyChanged(): void {
  if (!trackerStoreEnabled()) return;
  endAutomaticCredentialPause();
  released?.(true);
}

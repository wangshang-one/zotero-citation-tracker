import { getPref, setPref } from "../utils/prefs";
import { trackerStoreEnabled } from "../utils/trackerStoreSwitch";

/**
 * The check-wide pause of automatic OpenAlex requests under the tracker store
 * switch (design R3). A rate-limit pause ends at its time; a credential pause
 * ends on a credential change or at its designated retry. Both can hold at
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

/** A credential change ends a credential pause, never a rate-limit pause. */
export function endAutomaticCredentialPause(): void {
  if (!trackerStoreEnabled()) return;
  const pauses = loadPauses();
  if (!pauses.authentication) return;
  delete pauses.authentication;
  savePauses(pauses);
}

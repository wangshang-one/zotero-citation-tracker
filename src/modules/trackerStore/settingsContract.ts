/**
 * The contract of the settings of the synchronization, of the question about an import
 * that cannot be made, and of the notice after a start: stage 2 of
 * doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md. All of it stands behind the build switch.
 *
 * Entry points:
 * - `syncSettingsView(state: SyncSettingsState): SyncSettingsView` in `syncSettings.ts`
 *   beside this file: what the page shows, a pure function.
 * - `registerPreferenceTrackerSyncController(window: Window,
 *   options: TrackerSyncControllerOptions): void` in
 *   `src/modules/preferenceTrackerSyncController.ts`: the page itself.
 *   `preferenceScript.ts` registers it under the switch in place of the old controller.
 * - `hostedSyncUser(): { id: string; email: string } | null` in
 *   `src/modules/supabaseRuntime.ts`: who is signed in.
 * - `offerSynchronization(environment: SyncNoticeEnvironment): Promise<void>` in
 *   `syncNotice.ts` beside this file: the notice. `hooks.ts` calls it once at the end of
 *   a start that runs.
 * - `RuntimeEnvironment.chooseImport?: ChooseImport` in `runtimeContract.ts`.
 *
 * Preferences: `trackerSyncAccount`, the JSON of the linked user's `{ id, email }` or
 * empty; `trackerSyncDeclined`, false until the user answers "Not on This Computer". A
 * link leaves it. `syncMode` becomes "automatic" directly before the first `link()`, the
 * one for a store that is not linked, and stays so when that is refused. No other act
 * changes it. The user can choose it at any time, also while nobody is signed in.
 *
 * The page finds its elements by these ids. The fields, the button Sign Out and the
 * choice of `syncMode` are those of the present page. The four fields are disabled while
 * somebody is signed in, while the session is restored and while an act runs. Address,
 * key and e-mail are filled from the preferences when the page opens and whenever
 * somebody becomes signed in, so that they name the account that the button uses.
 * The rest is named `citationtracker-store-sync-<name>`. The box `citationtracker-store-sync`
 * holds `status`, `conflicts` with its heading, `again` and `no-account`; the others stand
 * outside it, `merge`, `action`, `copy-sql` and `copy-sql-note` below the fields and `now`
 * in the row of the choice:
 * - `status`: the one line, `SyncSettingsView.message`, with the sign of the rail
 *   (`messageSyncState`; none while an act runs, and none for "manual", which the choice
 *   says), then as further sentences the messages `store-sync-failure-fields-locked` when
 *   `SyncSettingsView.fieldsLocked` and `store-sync-failure-not-linked` when
 *   `SyncSettingsView.notLinked`;
 * - `action`: the main button, `SyncSettingsView.action`. Its label is the attribute
 *   `label` of the message `store-sync-action-<action>`;
 * - `merge`: the message `SyncSettingsView.merge`, that this computer's data is merged into
 *   the account and that this cannot be taken back, with the label of the main button as
 *   `button`; shown with every main button that links, `link-other` too;
 * - `now`, `again`, `copy-sql`: the buttons;
 * - `copy-sql-note`: the message `store-sync-copy-sql-note`, that the SQL needs
 *   PostgreSQL 16; after a copy that worked, until the next act, together with
 *   `store-sync-copy-sql-copied`, that the text is copied and where to run it;
 * - `conflicts`: the list, one child for each paper with its title;
 * - `no-account`: that papers without a Zotero account stay here, only while Zotero has
 *   none; asked at each change of the page and whenever the user comes back to it.
 * What concerns the account stands together below the fields: `merge`, `action`, Sign Out,
 * which is hidden while nobody is signed in, and `copy-sql`. `now` stands beside the choice
 * of `syncMode`, the line below both, and `again` below what it is about.
 * `merge` and what changes with the state is put there as text, so that it can be read at
 * once. No text of an error is shown.
 * Messages are named without the prefix of the plugin, as for `getString`.
 */
import type { HostedSyncSessionState } from "../supabaseRuntime";
import type { ObjectPath, StoreAccount } from "./contract";
import type { ImportOutcome } from "./legacyImportContract";
import type { TrackerSync } from "./scheduleContract";
import type { SyncStatus } from "./syncContract";

/* ------------------------------------------------------------ the page --- */

export interface SignedInUser {
  id: string;
  email: string;
}

/**
 * Why an act was refused. The first that applies:
 * - "no-functions": PGRST202 or PGRST205;
 * - "sign-in": an error of the kind `authentication` or `authorization`, one whose own
 *   `problem` is `signed-out`, and an empty e-mail or password;
 * - "address": any other error of the kind `configuration`;
 * - "no-answer": one of the kind `network` or `server`;
 * - "other". The error itself is in Zotero's log.
 * The reason comes from the failure of the act itself, never from `status.problem`: a
 * `signed-out` can stand there already, from a cycle before the act.
 * A sign-in that failed is always refused. An act that links was not when the store is
 * linked afterwards to the account that the act named.
 */
export type SyncSettingsFailure =
  "sign-in" | "address" | "no-functions" | "no-answer" | "other";

export interface SyncSettingsState {
  /** There is a client: the runtime runs with its synchronization. */
  client: boolean;
  /** What `TrackerRuntime.account()` answered last. "unknown" until its first answer,
   * "failed" when it rejected. */
  linked: StoreAccount | null | "unknown" | "failed";
  signedIn: SignedInUser | null;
  /** How the restoring of the saved session ended. "unreachable": it rejected, except
   * with the kind `authentication` or `authorization`, which is "ready" and nobody
   * signed in. It ends when somebody is signed in, or when an operation ends with the
   * problem `signed-out`. */
  session: "restoring" | "unreachable" | "ready";
  /** `syncMode` is "automatic". */
  automatic: boolean;
  status: SyncStatus;
  /** The e-mail of the linked account; empty when it is not known. */
  linkedEmail: string;
  /** An act of this page is under way. */
  acting: boolean;
  /** Why the last act was refused, until the user's next act or a cycle that ends
   * without a problem. A copy that worked takes "other" away and no other reason. */
  failure: SyncSettingsFailure | null;
  /** That act was `sign-in-and-link`, `link` or `link-other`, whichever part of it
   * failed; not a copy, Sign Out or Synchronize Everything Again. */
  failedLink: boolean;
}

/** The main button. */
export type SyncSettingsAction =
  "sign-in-and-link" | "sign-in" | "link" | "link-other";

/** One line for each row of the table; the first row that applies gives it. */
export type SyncSettingsMessage =
  | {
      id:
        /** No client, the problem `store`, or `linked` "failed". */
        | "store-sync-stopped"
        /** An act or the restoring is under way, or `linked` is "unknown". */
        | "store-sync-working"
        /** Not linked, nobody signed in; the second with "unreachable". */
        | "store-sync-not-linked"
        | "store-sync-not-linked-unreachable"
        /** Linked, nobody signed in; the second with "unreachable". */
        | "store-sync-sign-in-again"
        | "store-sync-sign-in-again-unreachable"
        /** `signed-out` or `other-account` for the right user. */
        | "store-sync-session-refused"
        | "store-sync-other-document"
        | "store-sync-no-functions"
        /** `refused-input`, `refused-page`. */
        | "store-sync-refused"
        /** `offline`, `server`; the second when `automatic` is false. */
        | "store-sync-no-answer"
        | "store-sync-no-answer-manual"
        | "store-sync-differs"
        /** Papers of `status.conflicts`; also while `automatic` tries again by itself. */
        | "store-sync-conflicts-stand"
        /** Before every problem but `store`: the cycle may end it. */
        | "store-sync-running"
        /** Not `automatic`, and `lastSuccess` is null: `store-sync-manual`. */
        | "store-sync-manual-not-yet"
        /** `automatic`, and `lastSuccess` is null. */
        | "store-sync-not-yet";
      args?: undefined;
    }
  /** Not linked, signed in, with the e-mail of who is signed in. */
  | { id: "store-sync-signed-in"; args: { email: string } }
  /** Another user than the linked one is signed in; the second, which says "another
   * account", when `linkedEmail` is empty or is the e-mail of the signed-in user too (one
   * e-mail in two projects). */
  | { id: "store-sync-other-user"; args: { email: string; linked: string } }
  | { id: "store-sync-other-user-unknown"; args: { email: string } }
  /** `time` is `lastSuccess` as `Date.toLocaleString()` gives it. The first stands
   * whenever `automatic` is false: Synchronize Now sends and fetches what is new.
   * `status.pending` is not used, because it is what the last cycle saw, and on "manual"
   * nothing looks again until the next one. */
  | { id: "store-sync-manual"; args: { time: string } }
  | { id: "store-sync-up-to-date"; args: { time: string } }
  /** While `failure` is not null, in place of every other message but the first
   * (`store-sync-stopped`). It says first what helps. */
  | { id: `store-sync-failure-${SyncSettingsFailure}`; args?: undefined };

export type SyncSettingsButton = "hidden" | "shown" | "disabled";

export interface SyncSettingsView {
  message: SyncSettingsMessage;
  /** The message is that of a refused act and asks for a look at the fields ("sign-in",
   * "address", "no-answer"), which are locked because somebody is signed in. */
  fieldsLocked: boolean;
  /** The message is that of a refused act, and `failedLink`. The page adds that the link
   * was not made, because nothing tries by itself. */
  notLinked: boolean;
  action: SyncSettingsAction | null;
  /** What `action` does to the data, null when it does not link. The second also says that
   * it turns automatic sync on: for a first link, while `automatic` is false. */
  merge: "store-sync-merge" | "store-sync-merge-automatic" | null;
  syncNow: SyncSettingsButton;
  again: SyncSettingsButton;
  /** Shown while not linked, and with "no-functions" as problem or `failure`. */
  copySql: SyncSettingsButton;
  signOut: SyncSettingsButton;
  conflicts: readonly ObjectPath[];
}

/** What the page needs from outside. Tests replace all of it. */
export interface TrackerSyncControllerOptions {
  /** `trackerSync()`. */
  sync(): TrackerSync | undefined;
  /** `TrackerRuntime.account()` of the running runtime. */
  account(): Promise<StoreAccount | null>;
  /** The functions of `supabaseRuntime.ts`, by their names there. */
  session: {
    getHostedSyncSessionState(): HostedSyncSessionState;
    subscribeHostedSyncSessionState(
      listener: (state: HostedSyncSessionState) => void,
    ): () => void;
    configureAndSignInHostedSync(
      projectUrl: string,
      publishableKey: string,
      email: string,
      password: string,
    ): Promise<void>;
    signOutHostedSync(): Promise<void>;
    hostedSyncUser(): SignedInUser | null;
  };
  /** Asks the user a question of two answers. In production `confirmEx` with button 0,
   * which goes on, and button 1, the default and the answer of a closed window, Cancel.
   * `link-other` asks it, with the e-mail of the signed-in user and that of the linked
   * one, or "another account" where the line says so. */
  confirm(text: string): boolean;
  /** The text of `content/citation_tracker_sync.sql` in this build. */
  setupSql(): Promise<string>;
  /** Puts a text on the clipboard. */
  copy(text: string): void;
}

/* ------------------------------------------------ the refused import --- */

/** The import that cannot be made, as the user is asked about it. */
export type ImportQuestion =
  | Extract<ImportOutcome, { kind: "refused" | "different" }>
  /** `RuntimeEnvironment.loadLegacyState` rejected. */
  | { kind: "unreadable"; error: unknown };

/** `retry`: the import runs again. `without`: it runs with the empty old state, whose
 * `generationId` is null and whose `revision` is 0. `cancel`: the start is inert. */
export type ImportAnswer = "retry" | "without" | "cancel";

/**
 * Asks the user. The production function uses `Services.prompt.confirmEx`: button 0 is
 * Try Again, and it has no such button for `recovery-pending`; button 1, the default and
 * the answer of a window that is closed, is Cancel; button 2 is Start Without. After
 * button 2 it asks once more in the same way, where button 0 goes on and button 1, the
 * default, is Cancel for the whole question.
 */
export type ChooseImport = (outcome: ImportQuestion) => Promise<ImportAnswer>;

/* -------------------------------------------------------- the notice --- */

/** What the notice needs from outside. In production `ask` is `confirmEx` with button 0
 * Open Settings, button 1, the default, Later, button 2 Not on This Computer. */
export interface SyncNoticeEnvironment {
  /** `hostedAccountIsConfigured()`. */
  configured(): boolean;
  /** `TrackerRuntime.account()`. */
  account(): Promise<StoreAccount | null>;
  /** The preference `trackerSyncDeclined`. */
  declined(): boolean;
  decline(): void;
  ask(): Promise<"settings" | "later" | "never">;
  openSettings(): void;
}

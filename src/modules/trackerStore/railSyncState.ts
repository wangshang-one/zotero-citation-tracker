/**
 * What the rail of the main window says of the synchronization. It listens to what the
 * running client tells anyway and asks for nothing itself. The runtime hands it to
 * `trackerStoreAccess.ts`, where the window finds it.
 */
import { config } from "../../../package.json";
import { getPref } from "../../utils/prefs";
import type { RailSyncState } from "../centerRail";
import {
  hostedSyncSignedOut,
  hostedSyncUser,
  subscribeHostedSyncSessionState,
} from "../supabaseRuntime";
import type { TrackerSync } from "./scheduleContract";
import type {
  SignedInUser,
  SyncSettingsFailure,
  SyncSettingsMessage,
} from "./settingsContract";
import type { SyncStatus } from "./syncContract";
import { syncSettingsView } from "./syncSettings";

/** So long the last result stands while a cycle runs: many end at once, without having
 * asked the server, and would make the sign flash. */
const ARROWS_AFTER_MS = 200;

type Message = Exclude<
  SyncSettingsMessage["id"],
  | `store-sync-failure-${SyncSettingsFailure}`
  | `${string}-unreachable`
  | "store-sync-running"
>;

/** What the rail says of each line that the settings can show between two cycles. A tick needs
 * proof that all is up to date; amber means that the user has to do something; what goes
 * on by itself is `unsynced`. */
const STATES: Record<Message, RailSyncState> = {
  "store-sync-up-to-date": "synced",

  "store-sync-stopped": "attention",
  "store-sync-sign-in-again": "attention",
  "store-sync-session-refused": "attention",
  "store-sync-other-user": "attention",
  "store-sync-other-user-unknown": "attention",
  "store-sync-other-document": "attention",
  "store-sync-no-functions": "attention",
  "store-sync-refused": "attention",
  "store-sync-differs": "attention",
  "store-sync-conflicts-stand": "attention",
  "store-sync-no-answer-manual": "attention",

  "store-sync-no-answer": "unsynced",
  "store-sync-not-yet": "unsynced",
  "store-sync-working": "unsynced",

  "store-sync-not-linked": "off",
  "store-sync-signed-in": "off",
  "store-sync-manual": "off",
  "store-sync-manual-not-yet": "off",
};

/** The state between two cycles. */
export function railSyncState(
  status: SyncStatus | undefined,
  user: SignedInUser | null,
  signedOut: boolean,
  automatic: boolean,
): RailSyncState {
  if (!status) return "attention";
  const { linked, problem, ended } = status;
  // Their citation lists stay on this computer until a new join finds no conflict; the
  // first line of the settings says so, unless something else has to be done before.
  if (status.conflicts.length) return "attention";
  // The client looks at the store with its first cycle, which only the user starts here.
  if (linked === null && !automatic && !problem) return "off";
  // Of another account than the linked one the client says `other-account`, so the id
  // that the store holds is not needed.
  const id = user?.id ?? "";
  // A saved session is restored by the first cycle, or by one that gets an answer:
  // until then what that cycle met says how it stands.
  const waits =
    !signedOut &&
    (ended === 0 || problem === "offline" || problem === "server");
  const { message } = syncSettingsView({
    client: true,
    linked:
      linked === null ? "unknown" : linked ? { id, documentId: "" } : null,
    signedIn: user ?? (linked && waits ? { id, email: "" } : null),
    session: "ready",
    automatic,
    status: { ...status, running: false },
    linkedEmail: "",
    acting: false,
    failure: null,
    failedLink: false,
  });
  return STATES[message.id as Message];
}

/** Tells the state now and after each change, until the returned function is called.
 * What cannot be read is told as `unsynced`; when it cannot listen it throws, and
 * leaves nothing behind. */
export function watchRailSyncState(
  sync: TrackerSync["sync"] | undefined,
  show: (state: RailSyncState) => void,
): () => void {
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let arrows = false;
  const noArrows = () => {
    clearTimeout(waiting);
    waiting = undefined;
    arrows = false;
  };
  const read = (): RailSyncState => {
    const status = sync?.status;
    if (!status?.running) noArrows();
    else
      waiting ??= setTimeout(() => {
        arrows = true;
        look();
      }, ARROWS_AFTER_MS);
    if (arrows) return "syncing";
    return railSyncState(
      status,
      hostedSyncUser(),
      hostedSyncSignedOut(),
      getPref("syncMode") === "automatic",
    );
  };
  const look = () => {
    let state: RailSyncState = "unsynced";
    try {
      state = read();
    } catch (error) {
      Zotero.logError(error as Error);
    }
    show(state);
  };

  const endings: (() => void)[] = [noArrows];
  const end = () => {
    for (const one of endings.splice(0)) one();
  };
  try {
    if (sync) endings.push(sync.subscribe(look));
    endings.push(subscribeHostedSyncSessionState(look));
    const observer = Zotero.Prefs.registerObserver(
      `${config.prefsPrefix}.syncMode`,
      look,
      true,
    );
    endings.push(() => Zotero.Prefs.unregisterObserver(observer));
  } catch (error) {
    end();
    throw error;
  }
  look();
  return end;
}

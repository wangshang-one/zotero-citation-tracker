/**
 * The contract of the synchronization client, stage 2 of
 * doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md ("Sync protocol"): one cycle, linking,
 * joining again, two seeds for one paper, the comparison of two sides, stopping.
 * The plan owns the reasons. When a cycle runs is not decided here: the caller
 * calls `syncNow`.
 *
 * Entry point: `createStoreSync(environment: StoreSyncEnvironment): StoreSync` in
 * `sync.ts` beside this file. It keeps nothing global, so several stores in one
 * Zotero can each have their own.
 */
import type { SupabaseHttpRequest } from "../supabaseSyncTypes";
import type { ObjectPath, StoreAccount } from "./contract";
import type { TrackerRuntime } from "./runtimeContract";

/** The methods of the runtime that the client may call, and no others. */
export type SyncedStore = Pick<
  TrackerRuntime,
  | "account"
  | "cursor"
  | "outbox"
  | "page"
  | "summary"
  | "apply"
  | "acknowledge"
  | "setAccount"
  | "rejoin"
>;

/** Who is signed in. The token is that of the user. */
export interface SyncConnection {
  /** An `https:` address without a path. */
  projectUrl: string;
  publishableKey: string;
  accessToken: string;
  userId: string;
}

/**
 * What this computer remembers beside its store, all of it about one link: read for
 * another account or document it counts as empty. Plain JSON.
 */
export interface SyncMemory {
  account: StoreAccount;
  /** The papers that the server holds under another OpenAlex work, sorted, as they
   * were found since the last `link`. It begins with none, because this memory can
   * outlive the store that held the other seed; what still holds is found again. */
  conflicts: ObjectPath[];
  /** Null until the first comparison of this link. One that the server cancels leaves
   * it as it was, so the comparison stays due. */
  comparison: {
    /** Time in milliseconds. */
    at: number;
    /**
     * `rejoined`: the two sides differed and the store joins again because of it.
     * The next comparison ends in one of the others: it never joins again a second
     * time, also not after a restart in between. Without this memory a cycle still
     * joins again at most once, for whatever reason.
     * `differs`: they differed after that, too.
     */
    result: "equal" | "rejoined" | "differs";
  } | null;
}

/** What the client needs from outside. Tests replace all of it. */
export interface StoreSyncEnvironment {
  store: SyncedStore;
  /**
   * Null when nobody is signed in or nothing is configured. It is asked before
   * every request, so that a change of the user is seen, and the request is sent
   * with this very answer. The answer is for the user who was signed in when the
   * call began, or null, also when the user changes while the token is looked up:
   * `link` relies on it. `renew` asks for a new token in place of one that the
   * server has refused; at most once per cycle.
   */
  connection(renew?: boolean): Promise<SyncConnection | null>;
  /** For `SupabaseSyncTransport`. */
  request: SupabaseHttpRequest;
  /** The answer of `readDeviceId`. */
  deviceId: string;
  /** One preference. `load` answers null when nothing usable was kept. */
  kept: {
    load(): SyncMemory | null;
    save(memory: SyncMemory): void;
  };
  /** Current time in milliseconds. */
  now(): number;
}

/** Why the last operation did not reach its end. */
export type SyncProblem =
  /** Nobody is signed in, or a renewed token was refused as well. */
  | "signed-out"
  /** Another user is signed in than the linked one. Nothing is sent. */
  | "other-account"
  /** The account has another document than the linked one, or none. Only `link`
   * ends it. */
  | "other-document"
  /** The server does not have the functions of the synchronization. */
  | "no-functions"
  /** The server refuses what is sent. It stays in the outbox. */
  | "refused-input"
  /** The store refuses a page of the server. The cursor stays before it. */
  | "refused-page"
  /** No answer came: no connection, or a time-out. */
  | "offline"
  /** Any other refusal or failure of the server. */
  | "server"
  /** The store failed or takes no writes any more. */
  | "store";

export interface SyncStatus {
  /** Null until the client has asked the store for the first time. */
  linked: boolean | null;
  /** An operation is under way. */
  running: boolean;
  /** Of the last operation; null when it reached its end. A cycle that reached its
   * end without asking the server anything changes neither this nor `lastSuccess`. One
   * whose comparison the server has cancelled has reached its end, too: only the log
   * tells of it, and the comparison is made an hour later at the earliest, or after a
   * restart or a new `link`. */
  problem: SyncProblem | null;
  /** The two sides differ although the store joined again, for this reason or in the
   * same cycle for another. No further comparison is made until the next `link`, also
   * of the same account, which ends it. */
  differs: boolean;
  /** The papers of `SyncMemory.conflicts`. This is no problem: everything else goes
   * on, and so do the monitoring of these papers and all marks. A paper stays here
   * until the next `link`, also of the same account. */
  conflicts: readonly ObjectPath[];
  /** The last look at the outbox saw an entry that is not acknowledged yet. */
  pending: boolean;
  /** Time in milliseconds of the last cycle that ended without a problem. */
  lastSuccess: number | null;
  /** How many operations have ended that asked the server or failed. Any other
   * operation leaves it. */
  ended: number;
}

export interface StoreSync {
  /**
   * The user's act: joins the account of the user who is signed in at the call, links
   * the store to it, also in place of another account or document, and runs the first
   * cycle, which sends the state of this store and brings that of the account. It
   * begins without the conflicts and the comparison of an earlier link. When
   * another user or nobody is signed in by the time of the joining or of the linking,
   * it rejects and the earlier link stays.
   *
   * It rejects when it did not take effect, or when the store failed so that nobody can
   * say; then the next start of the store shows it. A cycle that fails after the linking
   * is told by `status`.
   */
  link(): Promise<void>;
  /** Leaves the account. The state stays on both sides. It rejects as `link` does. */
  unlink(): Promise<void>;
  /**
   * One cycle. It resolves when the cycle has ended, also with a problem.
   *
   * One operation runs at a time: `link` and `unlink` wait for the running one, and
   * all calls of `syncNow` during an operation lead to one more cycle together and
   * resolve with it.
   *
   * `revision` is that of a notice. When the turn of the cycle comes and no call it
   * stands for names a higher revision than the cursor, it asks the server for no
   * rows. A call without a revision always asks. A push whose answer shows that
   * nothing else changed is such an asking: no pull follows it.
   */
  syncNow(revision?: number): Promise<void>;
  /**
   * Returns at once and waits for no request. From then on no method of the store,
   * the reading ones included, no `kept.save` and no request is called, and an
   * answer that still comes is dropped. What still waits settles: `syncNow`
   * resolves, `link` and `unlink` reject. Every later call does the same and
   * nothing else.
   */
  stop(): void;
  /** A new value after each change, never one that changes. */
  readonly status: SyncStatus;
  /** Calls the listener after every change of `status` until the function it
   * returns is called. */
  subscribe(listener: (status: SyncStatus) => void): () => void;
}

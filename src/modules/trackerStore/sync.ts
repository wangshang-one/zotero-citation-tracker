/**
 * The synchronization client (syncContract.ts). Every step may be repeated from its
 * start, because the merge is idempotent on both sides, so after whatever breaks off
 * the next cycle begins again and nothing is remembered but the outbox and the cursor
 * in the store and `kept`. When a cycle runs is syncSchedule.ts's.
 */
import { SupabaseSyncTransport } from "../supabaseSyncTransport";
import { SupabaseSyncError } from "../supabaseSyncTypes";
import {
  StoreInputError,
  StoreSeedConflictError,
  type ObjectPath,
  type OutboxEntry,
  type RecordBatch,
  type RecordPage,
  type StoreAccount,
} from "./contract";
import { yieldThread } from "./database";
import { canonicalJson } from "./mergeRecords";
import { folded, isEmpty, PART_ROWS, parts, withoutSeeds } from "./syncBatches";
import type {
  StoreSync,
  StoreSyncEnvironment,
  SyncConnection,
  SyncedStore,
  SyncMemory,
  SyncProblem,
  SyncStatus,
} from "./syncContract";

const COMPARE_AFTER = 7 * 24 * 60 * 60_000;
/** After a comparison that the server has cancelled: at every cycle it would cost a
 * small server up to a minute. */
const COMPARE_AGAIN_AFTER = 60 * 60_000;
/** A part of 2 MB (syncBatches.ts) gets through at 0.14 Mbit/s. */
const REQUEST_TIMEOUT_MS = 120_000;

/** The client was stopped, so what goes on ends here. */
class SyncStoppedError extends Error {
  constructor() {
    super("The synchronization was stopped.");
    this.name = "SyncStoppedError";
  }
}

class SyncFailure extends Error {
  constructor(
    readonly problem: SyncProblem,
    options?: ErrorOptions,
  ) {
    super(`The synchronization failed: ${problem}.`, options);
    this.name = "SyncFailure";
  }
}

const hasCode = (error: unknown, ...codes: string[]) =>
  error instanceof SupabaseSyncError &&
  codes.includes(error.databaseCode ?? "");

function problemOf(error: unknown): SyncProblem {
  if (error instanceof SyncFailure) return error.problem;
  if (hasCode(error, "PGRST202", "PGRST205")) return "no-functions";
  // The function itself, PostgreSQL's reading of JSON, and PostgREST's.
  if (hasCode(error, "22023", "22P02", "22P05", "PGRST102"))
    return "refused-input";
  if (error instanceof SupabaseSyncError) {
    if (error.kind === "authentication") return "signed-out";
    if (error.kind === "network") return "offline";
  }
  return "server";
}

/** The revisions of an answer. Without them it does not come from our functions, and
 * nothing may be taken as accepted. */
function revisions<Name extends string>(
  answer: Record<string, unknown>,
  ...names: Name[]
): Record<Name, number> {
  if (!names.every((name) => Number.isSafeInteger(answer[name])))
    throw new SyncFailure("server");
  return answer as Record<Name, number>;
}

const sameAccount = (a: StoreAccount | null, b: StoreAccount | null) =>
  a?.id === b?.id && a?.documentId === b?.documentId;

const UNLINKED = {
  linked: false,
  differs: false,
  conflicts: [],
  pending: false,
} satisfies Partial<SyncStatus>;

export function createStoreSync(environment: StoreSyncEnvironment): StoreSync {
  let status: SyncStatus = {
    linked: null,
    running: false,
    problem: null,
    differs: false,
    conflicts: [],
    pending: false,
    lastSuccess: null,
    ended: 0,
  };
  const listeners = new Set<(status: SyncStatus) => void>();
  /** Settles all that waits when the client is stopped. */
  let endWaiting!: (error: Error) => void;
  const stopping = new Promise<never>((_, reject) => (endWaiting = reject));
  stopping.catch(() => {});
  let stopped = false;

  /** The operations, one after the other. */
  let queue: Promise<void> = Promise.resolve();
  /** The cycle that has not begun, and the highest revision it is asked for. */
  let waiting: { revision: number; ended: Promise<void> } | null = null;

  // Of the running operation.
  let renewed = false;
  /** It has sent a request. */
  let asked = false;
  /** What is kept for the linked account, read anew whenever the store may have
   * been linked. */
  let memory: SyncMemory;
  /** When the server cancelled a comparison last. Not kept: after a restart and after a
   * new link it may be asked for at once. */
  let cancelledAt = -Infinity;

  function tell(change: Partial<SyncStatus>): void {
    const next = { ...status, ...change };
    if (stopped || canonicalJson(next) === canonicalJson(status)) return;
    status = next;
    for (const listener of [...listeners])
      try {
        listener(status);
      } catch (error) {
        Zotero.logError(error as Error);
      }
  }

  /* ---- the ways out: nothing outside is called except through these ---- */

  async function unlessStopped<T>(action: () => T): Promise<Awaited<T>> {
    if (stopped) throw new SyncStoppedError();
    return await action();
  }

  /** Every call of the store. */
  async function store<T>(
    call: (store: SyncedStore) => Promise<T>,
  ): Promise<Awaited<T>> {
    try {
      return await unlessStopped(() => call(environment.store));
    } catch (cause) {
      if (cause instanceof SyncStoppedError) throw cause;
      throw new SyncFailure("store", { cause });
    }
  }

  async function remember(change: Partial<SyncMemory>): Promise<void> {
    memory = { ...memory, ...change };
    await unlessStopped(() => environment.kept.save(memory));
    tell(remembered());
  }

  const remembered = () => ({
    conflicts: memory.conflicts,
    differs: memory.comparison?.result === "differs",
  });

  async function signedIn(renew = false): Promise<SyncConnection> {
    const connection = await unlessStopped(() => environment.connection(renew));
    if (!connection) throw new SyncFailure("signed-out");
    return connection;
  }

  /** The connection of this user; fails when somebody else is signed in by now. */
  async function connectionOf(
    user: string,
    renew?: boolean,
  ): Promise<SyncConnection> {
    const connection = await signedIn(renew);
    if (connection.userId !== user) throw new SyncFailure("other-account");
    return connection;
  }

  /** Every request. It goes out only for `user`. */
  async function ask(
    user: string,
    method: "GET" | "POST",
    path: string,
    body?: object,
  ): Promise<unknown> {
    for (let renew = false; ; renew = true) {
      const connection = await connectionOf(user, renew);
      asked = true;
      try {
        return await unlessStopped(() =>
          new SupabaseSyncTransport(
            { ...connection, timeoutMs: REQUEST_TIMEOUT_MS },
            environment.request,
          ).requestJson(
            method,
            `/rest/v1/${path}`,
            body,
            true,
            connection.accessToken,
          ),
        );
      } catch (error) {
        if (renewed || problemOf(error) !== "signed-out") throw error;
        renewed = true;
      }
    }
  }

  /** Calls a function for the linked document. The server refuses another one, so
   * nothing can enter another account. */
  async function call(
    name: "push" | "pull" | "summary",
    values: object = {},
  ): Promise<Record<string, unknown>> {
    const answer = await ask(
      memory.account.id,
      "POST",
      `rpc/citation_tracker_sync_${name}`,
      { p_document: memory.account.documentId, ...values },
    );
    return answer as Record<string, unknown>;
  }

  /* ---- a cycle ---- */

  function memoryOf(account: StoreAccount): SyncMemory {
    const kept = environment.kept.load();
    return kept && sameAccount(kept.account, account)
      ? kept
      : { account, conflicts: [], comparison: null };
  }

  /** Goes on without what belongs to the seed of this paper; throws `error` when
   * that does not help. */
  async function setApart(
    paper: ObjectPath | undefined,
    error: unknown,
  ): Promise<void> {
    if (!paper || memory.conflicts.includes(paper)) throw error;
    await remember({ conflicts: [...memory.conflicts, paper].sort() });
  }

  /** Pushes one part; null when nothing of it is left to send. */
  async function send(part: RecordBatch) {
    for (;;) {
      const batch = withoutSeeds(part, memory.conflicts);
      if (isEmpty(batch)) return null;
      try {
        return revisions(
          await call("push", {
            p_device: environment.deviceId,
            p_batch: batch,
          }),
          "previous",
          "revision",
        );
      } catch (error) {
        if (!hasCode(error, "CT003")) throw error;
        await setApart((error as SupabaseSyncError).details, error);
      }
    }
  }

  /** The entries as one batch. Reading, folding and cutting a very large one take
   * 60 to 100 ms each, so the main thread is given up between them. */
  async function* oneBatch(
    entries: OutboxEntry[],
  ): AsyncGenerator<RecordBatch> {
    await yieldThread();
    const batch = folded(entries.map((entry) => entry.batch!));
    await yieldThread();
    yield batch;
  }

  async function* wholeState(): AsyncGenerator<RecordBatch> {
    let page: RecordPage | undefined;
    do {
      const after = page?.next ?? null;
      page = await store((s) => s.page(after, PART_ROWS));
      yield page.batch;
    } while (page.next !== null);
  }

  /**
   * Sends the oldest entries and acknowledges them once the server has accepted
   * every part. The cursor may follow only when each part began at the revision at
   * which the one before it ended: then no row of another computer lies between.
   * Answers the account's revision, or null when nothing had to be sent.
   */
  async function push(entries: OutboxEntry[]): Promise<string | null> {
    const whole = entries[0].whole;
    const taken = whole ? entries.slice(0, 1) : entries;
    let first: number | undefined;
    let last: number | undefined;
    let unbroken = true;
    for await (const batch of whole ? wholeState() : oneBatch(taken))
      for (const part of parts(batch)) {
        const accepted = await send(part);
        if (!accepted) continue;
        first ??= accepted.previous;
        unbroken &&= last === undefined || accepted.previous === last;
        last = accepted.revision;
      }
    // Without a request nothing has shown yet for whom the entries would go.
    if (last === undefined) await connectionOf(memory.account.id);
    const ids = taken.map((entry) => entry.operationId);
    const advance =
      last !== undefined && unbroken
        ? { from: String(first), to: String(last) }
        : undefined;
    await store((s) => s.acknowledge(ids, advance));
    return last === undefined ? null : String(last);
  }

  async function applyPage(batch: RecordBatch, next: string): Promise<void> {
    for (;;)
      try {
        return await store((s) =>
          s.apply(withoutSeeds(batch, memory.conflicts), next),
        );
      } catch (error) {
        const { cause } = error as SyncFailure;
        const refused = new SyncFailure("refused-page", { cause });
        if (cause instanceof StoreInputError) throw refused;
        if (!(cause instanceof StoreSeedConflictError)) throw error;
        await setApart(cause.paper, refused);
      }
  }

  /** Merges everything behind the cursor; answers where it stands then. */
  async function pull(cursor: string | null): Promise<string> {
    for (;;) {
      const page = await call("pull", {
        p_after: Number(cursor ?? 0),
        p_limit: PART_ROWS,
      });
      const { next, revision } = revisions(page, "next", "revision");
      if (next !== revision && next <= Number(cursor ?? 0))
        throw new SyncFailure("server");
      if (String(next) !== cursor)
        await applyPage(page.batch as RecordBatch, String(next));
      cursor = String(next);
      if (next === revision) return cursor;
    }
  }

  /** Compares the two sides when it is time for it. Answers true when they differ
   * and the store has joined again because of it, which happens once: not when it
   * has `joinedAgain` in this cycle or, by what is kept, before. The cycle has sent
   * and fetched everything by then, so a comparison that the server cancels for its
   * length is no failure of it: the comparison stays due. */
  async function compare(joinedAgain: boolean): Promise<boolean> {
    const last = memory.comparison;
    if (
      memory.conflicts.length ||
      last?.result === "differs" ||
      (last?.result === "equal" &&
        Math.abs(environment.now() - last.at) < COMPARE_AFTER) ||
      Math.abs(environment.now() - cancelledAt) < COMPARE_AGAIN_AFTER
    )
      return false;
    let answer: Record<string, unknown>;
    try {
      answer = await call("summary");
    } catch (error) {
      if (stopped || !hasCode(error, "57014")) throw error;
      Zotero.logError(error as Error);
      cancelledAt = environment.now();
      return false;
    }
    const { revision, ...theirs } = answer;
    const { cursor, pending, ...own } = await store((s) => s.summary());
    if (pending || cursor !== String(revision)) return false;
    const equal = canonicalJson(own) === canonicalJson(theirs);
    const result = equal
      ? "equal"
      : joinedAgain || last?.result === "rejoined"
        ? "differs"
        : "rejoined";
    // Kept before the store joins again, so that a restart does not repeat it.
    await remember({ comparison: { at: environment.now(), result } });
    if (result !== "rejoined") return false;
    await store((s) => s.rejoin());
    return true;
  }

  /**
   * One way through: sends the outbox, then fetches, until neither side has more.
   * It asks for rows only when the account may have more than the cursor, up to
   * `revision`. Answers true when the store joined again: then everything read
   * here is out of date.
   */
  async function round(
    revision: number,
    joinedAgain: boolean,
  ): Promise<boolean> {
    const account = await store((s) => s.account());
    if (!account) {
      tell(UNLINKED);
      return false;
    }
    memory = memoryOf(account);
    tell({ linked: true, ...remembered() });
    // Fetching from nothing ends with a comparison, also when it is interrupted.
    if (
      memory.comparison?.result === "equal" &&
      (await store((s) => s.cursor())) === null
    )
      await remember({ comparison: null });

    /** The revision that the server named last. */
    let known: string | null = null;
    for (;;) {
      const entries = await store((s) => s.outbox(PART_ROWS));
      tell({ pending: entries.length > 0 });
      if (entries.length) {
        known = (await push(entries)) ?? known;
        continue;
      }
      const cursor = await store((s) => s.cursor());
      if (known === null ? revision <= Number(cursor ?? 0) : known === cursor)
        break;
      known = await pull(cursor);
    }
    if (known !== null && (await compare(joinedAgain))) return true;
    if (asked) tell({ lastSuccess: environment.now() });
    return false;
  }

  async function cycle(revision: number): Promise<void> {
    let joinedAgain = false;
    for (;;)
      try {
        if (!(await round(revision, joinedAgain))) return;
        joinedAgain = true;
      } catch (error) {
        // Another document, or a cursor above the revision: the server's data were
        // set back when the document is still the linked one.
        if (joinedAgain || !hasCode(error, "CT002")) throw error;
        await requireLinkedDocument();
        await store((s) => s.rejoin());
        joinedAgain = true;
      }
  }

  async function requireLinkedDocument(): Promise<void> {
    const { id, documentId } = memory.account;
    // The policy of the table shows a user the own row only.
    const answer = await ask(
      id,
      "GET",
      "citation_tracker_sync_accounts?select=document_id",
    );
    const rows = answer as { document_id?: unknown }[];
    if (rows[0]?.document_id !== documentId)
      throw new SyncFailure("other-document");
  }

  /* ---- the operations ---- */

  /** Links the store, or with null leaves the account. `setAccount` can also fail
   * after its commit, so the store itself then says whether it took effect. */
  async function setAccount(account: StoreAccount | null): Promise<void> {
    try {
      await store((s) => s.setAccount(account));
    } catch (error) {
      const present = await store((s) => s.account());
      if (!sameAccount(present, account)) throw error;
    }
  }

  /** Runs `action` after all before it, and tells its failure by the status too. One
   * that asked the server nothing does not end an earlier problem. */
  function operate(action: () => Promise<void>): Promise<void> {
    const operation = queue.then(async () => {
      renewed = false;
      asked = false;
      tell({ running: true });
      let problem: SyncProblem | null = null;
      try {
        await action();
      } catch (error) {
        problem = problemOf(error);
        if (!stopped) Zotero.logError(error as Error);
        throw error;
      } finally {
        tell({
          running: false,
          ...((problem || asked) && { problem, ended: status.ended + 1 }),
        });
      }
    });
    queue = operation.catch(() => {});
    return Promise.race([operation, stopping]);
  }

  return {
    link() {
      let linked = false;
      // The user of the click, whoever is signed in when its turn comes.
      const clicked = signedIn();
      clicked.catch(() => {});
      return operate(async () => {
        const { userId: user } = await clicked;
        const answer = await ask(
          user,
          "POST",
          "rpc/citation_tracker_sync_join",
          {},
        );
        const { document } = answer as { document?: unknown };
        if (typeof document !== "string") throw new SyncFailure("server");
        const account = { id: user, documentId: document };
        const present = await store((s) => s.account());
        await connectionOf(user);
        memory = memoryOf(account);
        // The user's link begins anew: what is still in conflict is found again, and
        // a comparison is permitted.
        if (memory.conflicts.length || memory.comparison)
          await remember({ conflicts: [], comparison: null });
        cancelledAt = -Infinity;
        if (sameAccount(present, account)) await store((s) => s.rejoin());
        else {
          await setAccount(account);
          tell({ lastSuccess: null });
        }
        linked = true;
        await cycle(Infinity);
      }).catch((error) => {
        if (!linked || stopped) throw error;
      });
    },

    unlink: () =>
      operate(async () => {
        await setAccount(null);
        tell({ ...UNLINKED, problem: null, lastSuccess: null });
      }),

    syncNow(revision = Infinity) {
      if (stopped) return Promise.resolve();
      if (waiting) {
        waiting.revision = Math.max(waiting.revision, revision);
        return waiting.ended;
      }
      const mine = { revision, ended: Promise.resolve() };
      mine.ended = operate(() => {
        waiting = null;
        return cycle(mine.revision);
      }).catch(() => {});
      waiting = mine;
      return mine.ended;
    },

    stop() {
      tell({ running: false });
      stopped = true;
      endWaiting(new SyncStoppedError());
    },

    get status() {
      return status;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

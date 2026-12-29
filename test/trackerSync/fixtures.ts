/**
 * Accounts on the real server functions and computers with a store, a runtime and
 * a client of their own, for the tests of `npm run test:sync`.
 *
 * The runner (scripts/test-sync.mjs) starts PostgreSQL with the product's file and
 * PostgREST in front of it, so every answer a client gets here is one that this
 * component gives. What a case has to make up is marked "Made up" with the reason.
 *
 * Every computer of a case has its own runtime: one load of the plugin's code holds
 * one runtime, so zotero-plugin.config.ts gives each a load of its own.
 */
import { assert } from "chai";
import { summarize } from "../../scripts/sync-server/summarize";
import type {
  SupabaseHttpRequest,
  SupabaseHttpRequestOptions,
} from "../../src/modules/supabaseSyncTypes";
import type {
  CheckResult,
  ObjectPath,
  RecordBatch,
  RecordSums,
  StoreAccount,
  StoreChange,
  TrackerStore,
  WorkFacts,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import type {
  RuntimeEnvironment,
  RuntimeNotice,
  RuntimeStart,
  TrackerRuntime,
} from "../../src/modules/trackerStore/runtimeContract";
import type {
  StoreSync,
  StoreSyncEnvironment,
  SyncConnection,
  SyncedStore,
  SyncMemory,
} from "../../src/modules/trackerStore/syncContract";
import {
  type Installation,
  installed,
  killedNow,
  startOn,
} from "../trackerStore/installation";
import {
  assertSame,
  check,
  cleanUp,
  HIGH_WRITER,
  iso,
  mergedBatches,
  MINUTE,
  normalized,
  PAPER_A,
  PAPER_B,
  pushable,
  readLog,
  recordsOf,
  START,
} from "../trackerStoreFixtures";

/* ------------------------------------------------------------- server --- */

/**
 * `sync` has the product's file. `bare` has none of its functions. In `isolated`
 * the product's push runs in a transaction that it refuses. Behind `down` there is
 * no database, and at `closed` nobody listens.
 */
export type Host = "sync" | "bare" | "isolated" | "down" | "closed";

const services = JSON.parse(
  Services.env.get("SYNC_TEST_SERVICES") || "null",
) as { hosts: Record<Host, number>; control: number; key: string } | null;

function running(): NonNullable<typeof services> {
  if (!services) throw new Error("Run these tests with npm run test:sync.");
  return services;
}

/** Where the PostgREST of this host listens. */
export const hostAddress = (host: Host): string =>
  `http://127.0.0.1:${running().hosts[host]}`;

/** The runner's own service: SQL as the administrator, and tokens. */
function askControl(body: object): Promise<XMLHttpRequest> {
  const { control: port, key } = running();
  return Zotero.HTTP.request("POST", `http://127.0.0.1:${port}/`, {
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", "x-key": key },
    responseType: "json",
    timeout: 0,
    // As the client's requests.
    errorDelayMax: 0,
    ...{ noRetryOnThrottle: true },
  });
}

async function control<T>(body: object): Promise<T> {
  const { response } = (await askControl(body)) as unknown as {
    response: { value: T; error?: string };
  };
  if (response.error) throw new Error(`The test's own SQL: ${response.error}`);
  return response.value;
}

/** One statement in the tables of `sync`; a single value, read as JSON. */
export const sql = <T = unknown>(text: string): Promise<T> =>
  control<T>({ sql: text });

/** Fails as a request whose answer has this status, and this many seconds in its
 * `Retry-After`. */
export async function answered(status: number, after?: number): Promise<never> {
  await askControl({ status, after });
  throw new Error(`The status ${status} is no failure.`);
}

/** The same answer, compressed as the gateway of a project does it. */
export const zipped = ({ response }: XMLHttpRequest) =>
  askControl({ zipped: response as object });

const uuid = (): string => Services.uuid.generateUUID().toString().slice(1, -1);

let connections = 0;
/** Runs `use` while another connection holds what `statement` locks. */
export async function whileLocked(
  statement: string,
  use: () => Promise<void>,
): Promise<void> {
  const name = `${uuid()}-${++connections}`;
  await control({ open: name });
  try {
    await control({ connection: name, sql: `begin; ${statement}` });
    await use();
  } finally {
    await control({ connection: name, sql: "rollback" });
    await control({ close: name });
  }
}

let cancelling: Promise<unknown> | undefined;
/**
 * Fails as a request does whose statement the server has cancelled: with the answer that
 * PostgREST gives when PostgreSQL cancels a push that waits here for a lock. Only its text
 * differs from the one after the time limit: it names a user's request.
 */
export async function cancelled(): Promise<never> {
  cancelling ??= cancelledPush();
  throw await cancelling;
}

async function cancelledPush(): Promise<unknown> {
  const account = await Account.create();
  const holder = uuid();
  let failure: unknown;
  await whileLocked(
    `set local application_name = '${holder}'; select 1 from public.zotero_craft_sync_accounts where user_id = '${account.id}' for update`,
    async () => {
      let over = false;
      const push = Zotero.HTTP.request(
        "POST",
        `${hostAddress("sync")}/rpc/zotero_craft_sync_push`,
        {
          body: JSON.stringify({
            p_device: uuid(),
            p_document: account.document,
            p_batch: foreign(1),
          }),
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${await account.token()}`,
          },
          responseType: "json",
          // As the client's requests.
          errorDelayMax: 0,
          ...{ noRetryOnThrottle: true },
        },
      )
        .then(
          () => {},
          (error: unknown) => (failure = error),
        )
        .finally(() => (over = true));
      while (!over)
        await sql(
          `select count(pg_cancel_backend(waiting.pid)) from pg_stat_activity waiting
           where exists (select from pg_stat_activity holding
             where holding.application_name = '${holder}'
               and holding.pid = any(pg_blocking_pids(waiting.pid)))`,
        );
      await push;
    },
  );
  const { status, response } = (failure as { xmlhttp: XMLHttpRequest }).xmlhttp;
  assert.deepEqual([status, response?.code], [500, "57014"]);
  return failure;
}

const TABLES = ["collections", "papers", "relationships", "works"];
const prefixed = (name: string) => `public.zotero_craft_sync_${name}`;

/** A user with an account, and any other computer that is signed in to it. */
export class Account {
  /** The document of the account, once it is joined. */
  document = "";
  private readonly device = uuid();

  private constructor(readonly id: string) {}

  /** A new user. The account exists already unless `joined` is false. */
  static async create({ joined = true } = {}): Promise<Account> {
    const account = new Account(uuid());
    await sql(`insert into auth.users(id) values ('${account.id}')`);
    if (joined) await account.join();
    return account;
  }

  /** The user of a store that was linked before, with the empty account that it knows. What
   * an earlier case left of this user goes with the user. */
  static async known({ id, documentId }: StoreAccount): Promise<Account> {
    const account = new Account(id);
    await sql(`delete from auth.users where id = '${id}'`);
    await sql(`insert into auth.users(id) values ('${id}')`);
    await sql(
      `insert into ${prefixed("accounts")}(user_id, document_id) values ('${id}', '${documentId}')`,
    );
    await account.join();
    assert.equal(account.document, documentId);
    return account;
  }

  /** The claims of Supabase's tokens that the server looks at. */
  token(claims: object = {}): Promise<string> {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const own = { sub: this.id, role: "authenticated", exp };
    return control<string>({ claims: { ...own, ...claims } });
  }

  private async call<T>(name: string, body: object): Promise<T> {
    const { response } = (await Zotero.HTTP.request(
      "POST",
      `${hostAddress("sync")}/rpc/zotero_craft_sync_${name}`,
      {
        body: JSON.stringify(body),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${await this.token()}`,
        },
        responseType: "json",
      },
    )) as unknown as { response: T };
    return response;
  }

  async join(): Promise<void> {
    this.document = (
      await this.call<{ document: string }>("join", {})
    ).document;
  }

  get linked(): StoreAccount {
    return { id: this.id, documentId: this.document };
  }

  /** What another computer pushes. */
  push(batch: RecordBatch): Promise<{ revision: number; previous: number }> {
    return this.call("push", {
      p_device: this.device,
      p_document: this.document,
      p_batch: batch,
    });
  }

  private pull(after: number, limit: number) {
    return this.call<{ revision: number; next: number; batch: RecordBatch }>(
      "pull",
      { p_document: this.document, p_after: after, p_limit: limit },
    );
  }

  /** Everything the account holds, or the rows up to a revision. */
  async records(upTo = Infinity): Promise<RecordBatch> {
    for (;;) {
      const before = await this.revision();
      const batches: RecordBatch[] = [];
      let [after, revision] = [0, before];
      while (after !== revision) {
        const page = await this.pull(after, 5000);
        batches.push(page.batch);
        ({ next: after, revision } = page);
      }
      const late = upTo < before ? await this.keysBehind(upTo) : new Set();
      // Again when a push came between: it gives rows another place.
      if ((await this.revision()) !== before) continue;
      const { collections, papers, relationships, works } =
        mergedBatches(batches);
      return normalized({
        collections: collections?.filter(({ path }) => !late.has(path)),
        papers: papers?.filter(({ path }) => !late.has(path)),
        relationships: relationships?.filter(
          ({ paper, work }) => !late.has(`${paper} ${work}`),
        ),
        works: works?.filter(({ id }) => !late.has(id)),
      });
    }
  }

  /** The keys of the rows behind a revision, from the tables: a page may also hold
   * papers that lie behind its end. */
  private async keysBehind(revision: number): Promise<Set<string>> {
    const behind = `t.account = ${this.row} and t.revision > ${revision}`;
    const keys = await sql<string[] | null>(
      `select json_agg(key) from (
        select path as key from ${prefixed("collections")} t where ${behind}
        union all select path from ${prefixed("papers")} t where ${behind}
        union all select 'W' || work from ${prefixed("works")} t where ${behind}
        union all select p.path || ' W' || t.work from ${prefixed("relationships")} t
          join ${prefixed("papers")} p on p.id = t.paper where ${behind}) rows`,
    );
    return new Set(keys);
  }

  async summary(): Promise<{ revision: number; sums: RecordSums }> {
    const { revision, ...sums } = await this.call<
      RecordSums & { revision: number }
    >("summary", { p_document: this.document });
    return { revision, sums };
  }

  async revision(): Promise<number> {
    return (await this.summary()).revision;
  }

  /** SQL: the key of this account in the tables. */
  get row(): string {
    return `(select id from ${prefixed("accounts")} where user_id = '${this.id}')`;
  }

  /** A digest of everything the server holds for this user. */
  digest(): Promise<unknown> {
    const digests = [...TABLES, "history", "batches"].map(
      (name) =>
        `'${name}', (select md5(coalesce(string_agg(t::text, ',' order by t::text collate "C"), '')) from ${prefixed(name)} t where account = ${this.row})`,
    );
    return sql(
      `select json_build_object(${digests.join(", ")}, 'account',
        (select a::text from ${prefixed("accounts")} a where user_id = '${this.id}'))`,
    );
  }
}

const stampOf = (n: number) => ({ sequence: START + n, writer: HIGH_WRITER });
export const factsOf = (title: string): WorkFacts => ({
  title,
  firstAuthor: "Jane Smith",
  publicationDate: "2026-01-15",
  sourceId: "S1",
  sourceName: "A journal",
  doi: null,
});

/** The work of `foreign(n)`. No other row here has these numbers. */
export const foreignWork = (n: number): WorkId => `W${700_000 + n}`;

/** The seeds that the checks of these papers find; for any other paper W8000. */
const SEEDS: Record<ObjectPath, WorkId | undefined> = {
  [PAPER_A]: "W9001",
  [PAPER_B]: "W9002",
};
const seedOf = (paper: ObjectPath): WorkId => SEEDS[paper] ?? "W8000";

/**
 * Four new rows of another computer, one of each kind: a monitored collection and
 * a monitored paper, and a citation of PAPER_B with the user's mark on it. PAPER_B
 * comes with its seed, as in every batch with its citations.
 */
export function foreign(n: number): RecordBatch {
  const key = String(n).padStart(7, "0");
  return {
    collections: [
      {
        path: `users/7/collections/X${key}`,
        monitored: { value: true, stamp: stampOf(n) },
      },
    ],
    papers: [
      {
        path: `users/7/items/X${key}`,
        monitored: { value: true, stamp: stampOf(n) },
      },
      { path: PAPER_B, seed: seedOf(PAPER_B) },
    ],
    relationships: [
      {
        paper: PAPER_B,
        work: foreignWork(n),
        firstSeen: iso(START),
        alert: true,
      },
    ],
    works: [
      {
        id: foreignWork(n),
        mark: { value: true, stamp: stampOf(n) },
        facts: { value: factsOf(`Foreign ${n}`), stamp: stampOf(n) },
      },
    ],
  };
}

/** `count` citations of a paper with their works, two rows each, from `W<from>`, and
 * the paper with its seed. */
export function manyRows(
  paper: ObjectPath,
  count: number,
  from: number,
  title = (n: number) => `Work ${n}`,
): RecordBatch {
  const works = Array.from({ length: count }, (_, i) => from + i);
  return {
    papers: [{ path: paper, seed: seedOf(paper) }],
    relationships: works.map((n) => ({
      paper,
      work: `W${n}`,
      firstSeen: iso(START),
      alert: false,
    })),
    works: works.map((n) => ({
      id: `W${n}`,
      facts: { value: factsOf(title(n)), stamp: stampOf(0) },
    })),
  };
}

/* ----------------------------------------------------------- computers --- */

interface Load {
  startTrackerRuntime(environment: RuntimeEnvironment): Promise<RuntimeStart>;
  stopTrackerRuntime(): Promise<void>;
  createStoreSync(environment: StoreSyncEnvironment): StoreSync;
}
const loads = (): Load[] =>
  (globalThis as unknown as { syncTestLoads?: Load[] }).syncTestLoads ?? [];

const STORE_METHODS = [
  "account",
  "cursor",
  "outbox",
  "page",
  "summary",
  "apply",
  "acknowledge",
  "setAccount",
  "rejoin",
] as const satisfies (keyof SyncedStore)[];

const FUNCTIONS = ["join", "push", "pull", "summary"] as const;

/** One request of a client. */
export interface Call {
  /** The function, or `accounts` for the row of that table. */
  name: (typeof FUNCTIONS)[number] | "accounts";
  /** The user of the token it was sent with. */
  user: string | undefined;
  /** The arguments of the function. */
  body: {
    p_document?: string;
    p_batch?: RecordBatch;
    p_after?: number;
    p_limit?: number;
    p_device?: string;
  };
  /** The size of `p_batch` as JSON in UTF-8. */
  bytes: number;
  /** The status of the answer, once it is there. */
  status?: number;
  /** The answer, or the error's body. */
  answer?: unknown;
}

/** A moment at which a client waits for something outside. */
export interface Point {
  /** `store.<method>`, `request.<name>` or `connection`. */
  name: string;
  /** Before it is passed on, or when its result is there and the client does not
   * have it yet: a request then has done its work on the server. */
  when: "before" | "after";
  call?: Call;
}

const never = new Promise<never>(() => {});

let lost: unknown;
/** Fails as a request does that finds nobody at the other end. */
export async function lostConnection(): Promise<never> {
  if (!lost)
    try {
      await Zotero.HTTP.request(
        "GET",
        `${hostAddress("closed")}/`,
        // As the client's requests, whose failed ones refuse to be read as text.
        { errorDelayMax: 0, responseType: "json" },
      );
    } catch (error) {
      lost = error;
    }
  throw lost;
}

const alive = new Set<Computer>();

export class Computer {
  readonly deviceId = uuid();
  /** The user who is signed in. */
  user: Account | null;
  /** Where the project's address leads to. */
  host: Host = "sync";
  /** What `connection` answers in place of a valid token. */
  token?: (renew: boolean) => Promise<string | null>;
  /** The preference, as text. */
  memory: string | null = null;
  /** The way to a project in place of `user`, `host` and the test's own request. */
  project?: Pick<StoreSyncEnvironment, "connection" | "request">;
  /** The limit of every request in milliseconds, in place of the client's. */
  limit?: number;
  /** Leaves the texts of requests and answers out of `calls`: at size, reading them
   * holds the main thread itself. */
  light = false;
  /** Every request, in the order in which they began. */
  calls: Call[] = [];
  /** The names of all calls of the store, of `kept.save` and of all requests. */
  events: string[] = [];
  notices: RuntimeNotice[] = [];
  /** The rows of every change made here, by its operation. */
  readonly made = new Map<string, RecordBatch>();
  /** Waited for at every point. When it rejects, the call fails with that. */
  onPoint?: (point: Point) => Promise<void> | void;
  /** Changes the text of a request on its way. */
  onBody?: (call: Call, text: string) => string;

  files!: Installation;
  runtime!: TrackerRuntime;
  /** The runtime's store itself, for looking at everything it holds. */
  store!: TrackerStore;
  sync!: StoreSync;

  private readonly load: Load;
  /** Of the present start; a killed one never gets another answer. */
  private session = { killed: false };

  private constructor(
    readonly name: string,
    user: Account | null,
  ) {
    this.user = user;
    const taken = new Set([...alive].map((other) => other.load));
    const load = loads().find((one) => !taken.has(one));
    if (!load) throw new Error("No load of the plugin's code is free.");
    this.load = load;
    alive.add(this);
  }

  /** A new computer, with an empty store or on these files. It is signed in and not
   * linked. */
  static async create(
    name: string,
    user: Account | null,
    files?: Installation,
  ): Promise<Computer> {
    const computer = new Computer(name, user);
    computer.files = files ?? (await installed());
    await computer.start();
    return computer;
  }

  /** A new computer that is linked already. */
  static async linked(name: string, user: Account): Promise<Computer> {
    const computer = await Computer.create(name, user);
    await computer.link();
    return computer;
  }

  /** Starts Zotero's runtime on the present files, and a new client. */
  async start(): Promise<void> {
    this.session = { killed: false };
    const started = await this.load.startTrackerRuntime({
      ...startOn(this.files),
      choose: async (opening) => {
        assert.fail(`${this.name} has to choose: ${opening.problem}`);
        return "cancel";
      },
      notify: (notice) => this.notices.push(notice),
      onStoreOpened: (store) => {
        this.store = store;
      },
    });
    if (started.kind !== "running")
      throw new Error(`${this.name} does not start: ${started.reason}`);
    this.runtime = started.runtime;
    this.newClient();
  }

  /** A client on the running runtime. The one before it has been stopped. */
  newClient(): void {
    this.sync = this.load.createStoreSync(this.environment());
  }

  private environment(): StoreSyncEnvironment {
    const { runtime, session } = this;
    const point = async (at: Point) => {
      if (session.killed) await never;
      await this.onPoint?.(at);
      if (session.killed) await never;
    };
    const through = async <T>(name: string, action: () => Promise<T>) => {
      this.events.push(name);
      await point({ name, when: "before" });
      const result = await action();
      await point({ name, when: "after" });
      return result;
    };
    const store = Object.fromEntries(
      STORE_METHODS.map((method) => [
        method,
        (...values: unknown[]) =>
          through(`store.${method}`, () =>
            (runtime[method] as (...args: unknown[]) => Promise<unknown>)(
              ...values,
            ),
          ),
      ]),
    ) as unknown as SyncedStore;
    return {
      store,
      deviceId: this.deviceId,
      now: () => this.files.time,
      connection: (renew = false) =>
        through("connection", () =>
          this.project
            ? this.project.connection(renew)
            : this.connection(renew),
        ),
      kept: {
        load: () =>
          this.memory === null ? null : (JSON.parse(this.memory) as SyncMemory),
        save: (memory) => {
          this.events.push("kept.save");
          if (!session.killed) this.memory = JSON.stringify(memory);
        },
      },
      request: (...values) =>
        this.project
          ? this.project.request(...values)
          : this.request(point, ...values),
    };
  }

  private async connection(renew: boolean): Promise<SyncConnection | null> {
    // As it is when the call begins, whatever changes while the token is made.
    const { user } = this;
    if (!user) return null;
    const accessToken = this.token
      ? await this.token(renew)
      : await user.token();
    return (accessToken && {
      projectUrl: "https://project.test",
      publishableKey: "sb_publishable_for_the_tests_only",
      accessToken,
      userId: user.id,
    }) as SyncConnection | null;
  }

  /** Carries a call for the project's address to PostgREST. */
  private async request(
    point: (at: Point) => Promise<void>,
    method: string,
    url: string,
    options: SupabaseHttpRequestOptions,
  ): ReturnType<SupabaseHttpRequest> {
    const { origin, pathname, search } = new URL(url);
    assert.equal(origin, "https://project.test");
    const path = pathname.replace(/^\/rest\/v1\//, "");
    const name = [...FUNCTIONS, "accounts" as const].find((each) =>
      path.endsWith(`zotero_craft_sync_${each}`),
    );
    if (!name) throw new Error(`No request of the client: ${method} ${url}`);
    const bearer = options.headers.Authorization?.split(" ")[1];
    const body = this.light ? {} : JSON.parse(options.body ?? "{}");
    const call: Call = {
      name,
      user:
        bearer &&
        JSON.parse(
          atob(bearer.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
        ).sub,
      body,
      bytes: new TextEncoder().encode(JSON.stringify(body.p_batch ?? {}))
        .length,
    };
    this.calls.push(call);
    this.events.push(`request.${name}`);
    await point({ name: `request.${name}`, when: "before", call });
    const text =
      options.body && (this.onBody?.(call, options.body) ?? options.body);
    let answer: XMLHttpRequest;
    try {
      answer = await Zotero.HTTP.request(
        method,
        `${hostAddress(this.host)}/${path}${search}`,
        { ...options, body: text, timeout: this.limit ?? options.timeout },
      );
    } catch (error) {
      const { xmlhttp } = error as { xmlhttp?: XMLHttpRequest };
      call.status = xmlhttp?.status;
      call.answer = xmlhttp?.response;
      await point({ name: `request.${name}`, when: "after", call });
      throw error;
    }
    call.status = answer.status;
    if (!this.light) call.answer = answer.response;
    await point({ name: `request.${name}`, when: "after", call });
    return { status: answer.status, response: answer.response };
  }

  /* ---- what the user and time do ---- */

  /** Links the store and expects that everything went well. */
  async link(): Promise<void> {
    await this.sync.link();
    if (this.user && !this.user.document) await this.user.join();
    this.assertWell("linking");
  }

  /** One cycle that has to go well; the names of its requests. */
  async cycle(revision?: number): Promise<string[]> {
    const names = await this.requestsOf(() => this.sync.syncNow(revision));
    this.assertWell("a cycle");
    return names;
  }

  assertWell(what: string): void {
    assert.deepInclude(
      this.sync.status,
      { problem: null, running: false },
      `${this.name}: ${what} ends well`,
    );
  }

  /** The names of the requests that begin while `action` runs. */
  async requestsOf(action: () => Promise<unknown>): Promise<string[]> {
    const from = this.calls.length;
    await action();
    return this.calls.slice(from).map((call) => call.name);
  }

  /** Zotero ends and starts again. */
  async restart(): Promise<void> {
    await this.end();
    await this.start();
  }

  async end(): Promise<void> {
    this.sync?.stop();
    await this.load.stopTrackerRuntime();
  }

  /** The process dies now, and Zotero starts again on the files as they are. */
  async kill(): Promise<void> {
    const left = await killedNow(this.files);
    this.session.killed = true;
    await this.end();
    this.onPoint = undefined;
    this.files = left;
    await this.start();
  }

  /** Zotero does not run any more; its load serves the next computer. */
  async leave(): Promise<void> {
    this.session.killed = true;
    await this.end();
    alive.delete(this);
  }

  /** A complete check a minute later. The seed is that of the fixtures' papers. */
  async check(
    paper: ObjectPath,
    works: (WorkId | { id: WorkId; facts: WorkFacts })[],
    changes: Partial<CheckResult> = {},
  ): Promise<void> {
    this.files.time += MINUTE;
    await this.runtime.recordCheck(check(this.files, paper, works, changes));
    await this.collect();
  }

  async write(change: StoreChange): Promise<void> {
    await this.runtime.write(change);
    await this.collect();
  }

  async monitor(path: ObjectPath, monitored = true): Promise<void> {
    this.files.time += MINUTE;
    const change = [{ path, monitored }];
    await this.write(
      path.includes("/collections/")
        ? { collections: change }
        : { papers: change },
    );
  }

  /** The user's click on one card. */
  async mark(paper: ObjectPath, work: WorkId, read = true): Promise<void> {
    this.files.time += MINUTE;
    assert.isTrue(
      await this.runtime.mark({ paper, work, read }),
      `${this.name}: the click on ${work} takes effect`,
    );
    await this.collect();
  }

  /* ---- what it holds ---- */

  records(): Promise<RecordBatch> {
    return recordsOf(this.store);
  }

  /** The citations a paper's list shows on this computer. */
  async list(paper: ObjectPath): Promise<WorkId[]> {
    return (await this.store.citations(paper)).map((card) => card.work).sort();
  }

  async waiting(): Promise<string[]> {
    return (await this.store.outbox(1_000_000)).map(
      (entry) => entry.operationId,
    );
  }

  /** Takes the changes over from the log, which a new copy of the store empties. */
  async collect(): Promise<void> {
    for (const { operationId, batch } of (await readLog(this.files)).entries)
      if (batch) this.made.set(operationId, batch);
  }
}

/** Ends every computer, whatever state a case has left it in. */
export async function cleanUpSync(): Promise<void> {
  try {
    for (const computer of [...alive]) await computer.leave();
  } finally {
    alive.clear();
    await cleanUp();
  }
}

/* ---------------------------------------------------------------- holds --- */

export interface Held {
  /** Resolves when the client has come to the point. */
  reached: Promise<void>;
  /** Lets it go on; with an action, after that has ended or failed. */
  release(action?: () => Promise<void>): void;
}

/**
 * Holds the client at the `nth` point of this name (from 1) from now on. All other
 * points pass, and so does this one after its release.
 */
export function hold(
  computer: Computer,
  name: string,
  when: Point["when"],
  nth = 1,
): Held {
  const before = computer.onPoint;
  let reach!: () => void;
  let release!: (action?: () => Promise<void>) => void;
  const reached = new Promise<void>((resolve) => (reach = resolve));
  const released = new Promise<(() => Promise<void>) | undefined>(
    (resolve) => (release = resolve),
  );
  let count = 0;
  computer.onPoint = async (point) => {
    await before?.(point);
    if (point.name !== name || point.when !== when || ++count !== nth) return;
    reach();
    await (
      await released
    )?.();
  };
  return { reached, release };
}

/** Runs `action` when the client comes to the `nth` point of this name from now on. */
export function when(
  computer: Computer,
  name: string,
  moment: Point["when"],
  action: () => Promise<void>,
  nth = 1,
): void {
  hold(computer, name, moment, nth).release(action);
}

/**
 * The names of all points that `action` passes on a computer, in their order. The
 * enumerating cases go through them one by one.
 */
export async function pointsOf(
  computer: Computer,
  action: () => Promise<unknown>,
): Promise<Pick<Point, "name" | "when">[]> {
  const points: Pick<Point, "name" | "when">[] = [];
  computer.onPoint = ({ name, when }) => {
    points.push({ name, when });
  };
  await action();
  computer.onPoint = undefined;
  return points;
}

/** Runs `action` when the client has come to its point number `index` from 0. */
export function atPoint(
  computer: Computer,
  index: number,
  action: (point: Point) => Promise<void> | void,
): void {
  let count = 0;
  computer.onPoint = async (point) => {
    if (count++ === index) await action(point);
  };
}

/* --------------------------------------------------------------- checks --- */

/**
 * The computers hold exactly the rows of the account, nothing waits, the cursor
 * is at its revision and both sides' own sums agree. With `expected`, these are
 * the rows.
 */
export async function assertSynced(
  account: Account,
  computers: Computer[],
  what: string,
  expected?: RecordBatch,
): Promise<void> {
  const rows = await account.records();
  const { revision, sums } = await account.summary();
  assertSame(summarize(rows), sums, `${what}: the sums of the account`);
  if (expected)
    assertSame(rows, normalized(expected), `${what}: the account's rows`);
  for (const computer of computers) {
    const who = `${what}: ${computer.name}`;
    assertSame(
      pushable(await computer.store.records()),
      rows,
      `${who} holds the account's rows`,
    );
    const { cursor, pending, ...own } = await computer.store.summary();
    assert.deepEqual(
      { cursor: cursor ?? "0", pending },
      { cursor: String(revision), pending: 0 },
      who,
    );
    assertSame(own, sums, `${who}: the sums of the store`);
  }
}

/** What these computers have ever changed, and these batches. */
export const everything = (
  computers: Computer[],
  others: RecordBatch[] = [],
): RecordBatch =>
  pushable(
    mergedBatches([
      ...computers.flatMap(({ made }) => [...made.values()]),
      ...others,
    ]),
  );

/** Every row of the server up to the cursor is merged into the store: none of
 * them will ever be asked for again. */
export async function assertNothingSkipped(
  account: Account,
  computer: Computer,
  what: string,
): Promise<void> {
  const cursor = Number((await computer.store.cursor()) ?? 0);
  const held = await computer.records();
  assertSame(
    mergedBatches([held, await account.records(cursor)]),
    held,
    `${what}: ${computer.name} has every row up to its cursor ${cursor}`,
  );
}

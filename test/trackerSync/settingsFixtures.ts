/**
 * The plugin with its settings page as the user has them: the runtime, the client, the
 * schedule and the session of the product on the real server functions. Made up are
 * Supabase's auth service, its Realtime service and the user's clipboard and answers.
 */
import { assert } from "chai";
import { registerPreferenceTrackerSyncController } from "../../src/modules/preferenceTrackerSyncController";
import { fixtureExchange } from "../logins";
import { ZoteroSupabaseRefreshTokenStore } from "../../src/modules/supabaseCredentialStore";
import * as supabaseRuntime from "../../src/modules/supabaseRuntime";
import type {
  RecordBatch,
  StoreAccount,
  TrackerStore,
} from "../../src/modules/trackerStore/contract";
import {
  productionRuntimeEnvironment,
  stopTrackerRuntime,
  trackerRuntime,
  trackerSync,
} from "../../src/modules/trackerStore/runtime";
import { RealtimeServer } from "../realtimeServer";
import {
  type AuthAnswer,
  AuthService,
  KeptPrefs,
  refusal,
  SettingsPage,
} from "../settingsPage";
import { Clock } from "../testClock";
import { type Fixture, fixture, running } from "../trackerStore/fixtures";
import {
  assertOldFiles,
  type Installation,
  killedNow,
  startOn,
} from "../trackerStore/installation";
import {
  Account,
  assertSynced,
  cleanUpSync,
  type Computer,
  lostConnection,
} from "./fixtures";
import { own } from "./scheduleFixtures";

export const PROJECT = "https://project.test";
const KEY = "sb_publishable_for_the_tests_only";
export const PASSWORD = "correct horse 7391";
/** The e-mails of the two users. */
export const X = "x@example.com";
export const Y = "y@example.com";

const { sync: port } = (
  JSON.parse(Services.env.get("SYNC_TEST_SERVICES") || "{}") as {
    hosts: Record<string, number>;
  }
).hosts;

/** The functions of the synchronization that a request can ask. */
type Name = "join" | "push" | "pull" | "summary";
const never = new Promise<never>(() => {});
const refreshToken = (email: string) => `refresh of ${email}`;

export class Installed {
  readonly clock = new Clock();
  readonly prefs = new KeptPrefs({
    supabaseProjectUrl: "",
    supabasePublishableKey: "",
    supabaseEmail: "",
    syncMode: "manual",
    trackerSyncMemory: "",
    trackerSyncAccount: "",
  });
  /** Every request to the project, by the last part of its address. */
  requests: string[] = [];
  /** What the auth service says to everybody. Without it, it knows the two users. */
  auth?: AuthAnswer | "offline";
  /** How often it was asked. */
  asked = 0;
  readonly refreshInputs: string[] = [];
  rotate = false;
  reuseRotation = false;
  /** The claims of the tokens that it gives from now on. */
  claims: object = {};
  /** The saved sessions, by their e-mail. */
  readonly saved = new Map<string, string>();
  /** The user has run the setup SQL in the project. */
  setUp = true;
  /** No request of this name comes back while this is set: its answer is lost before or
   * after the server's work. "never": the first one is under way when Zotero ends. */
  cut?: { name: Name; when: "before" | "after" | "never" };
  /** Told when a request that never comes back has begun. */
  onHeld?: () => void;
  answer = false;
  readonly questions: string[] = [];
  store!: TrackerStore;
  page?: SettingsPage;
  private underWay = 0;
  private readonly undo: (() => void)[] = [];

  private constructor(
    readonly account: Account,
    readonly other: Account,
    readonly f: Fixture,
  ) {}

  /** A computer whose store has these rows. It is not linked. */
  static async create({
    rows = {},
    joined = true,
    nativeTokens = false,
  }: {
    rows?: RecordBatch;
    joined?: boolean;
    nativeTokens?: boolean;
  } = {}): Promise<Installed> {
    const installed = new Installed(
      await Account.create({ joined }),
      await Account.create(),
      await fixture(rows),
    );
    installed.install(nativeTokens);
    return installed;
  }

  private install(nativeTokens: boolean): void {
    const { clock, f } = this;
    const tokens = ZoteroSupabaseRefreshTokenStore.prototype;
    const { load, save, remove, exchange } = tokens;
    const { request } = Zotero.HTTP;
    let previousRotation: AuthAnswer | undefined;
    const auth = new AuthService(async (sent) => {
      if (sent.refresh_token !== undefined)
        this.refreshInputs.push(sent.refresh_token);
      if (
        this.rotate &&
        new Set(this.refreshInputs).size < this.refreshInputs.length
      )
        return this.reuseRotation &&
          this.refreshInputs.length === 2 &&
          previousRotation
          ? previousRotation
          : refusal("invalid_credentials");
      if (this.auth) return this.auth as AuthAnswer;
      const user = [X, Y].find(
        (email) =>
          (sent.email === email && sent.password === PASSWORD) ||
          sent.refresh_token === refreshToken(email),
      );
      if (!user) return refusal("invalid_credentials");
      const account = user === Y ? this.other : this.account;
      const body = {
        access_token: await account.token(this.claims),
        refresh_token: this.rotate ? "replacement-token" : refreshToken(user),
        expires_at: 9_000_000_000,
        user: { id: account.id },
      };
      const answer = { status: 200, body };
      if (this.rotate && sent.refresh_token !== undefined)
        previousRotation = answer;
      return answer;
    });
    if (!nativeTokens) {
      tokens.exchange = fixtureExchange;
      tokens.load = async (_url, email) => this.saved.get(email) ?? null;
      tokens.save = async (_url, email, token) => {
        this.saved.set(email, token);
      };
      tokens.remove = async (_url, email) => {
        this.saved.delete(email);
      };
    }
    clock.busy.push(
      () => this.underWay > 0,
      () => !!(trackerRuntime() as { busy?(): unknown } | undefined)?.busy?.(),
    );
    Zotero.HTTP.request = (async (
      ...[method, url, options]: Parameters<typeof request>
    ) => {
      const address = String(url);
      if (!address.startsWith(PROJECT))
        return request.call(Zotero.HTTP, method, url, options);
      if (address.startsWith(`${PROJECT}/auth/`)) {
        this.asked++;
        this.underWay++;
        try {
          if (this.auth === "offline") return await lostConnection();
          const own = auth.address(address);
          return await request.call(Zotero.HTTP, method, own, options);
        } finally {
          this.underWay--;
        }
      }
      const name = address.split("_").at(-1)!;
      this.requests.push(name);
      const cut = this.cut?.name === name ? this.cut : undefined;
      if (cut?.when === "never") {
        this.cut = undefined;
        this.onHeld?.();
        return never;
      }
      this.underWay++;
      try {
        if (cut?.when === "before") return await lostConnection();
        const answer = await request.call(
          Zotero.HTTP,
          method,
          address
            .replace(`${PROJECT}/rest/v1`, `http://127.0.0.1:${port}`)
            // A project without the SQL has no function of ours.
            .replace(/_sync_\w+/, this.setUp ? "$&" : "$&_absent"),
          options,
        );
        return cut ? await lostConnection() : answer;
      } finally {
        this.underWay--;
      }
    }) as typeof request;
    clock.install(100);
    const server = new RealtimeServer(clock);
    f.environment.onStoreOpened = (store) => (this.store = store);
    const { environment, dispose } = productionRuntimeEnvironment();
    f.environment.synchronize = environment.synchronize;
    dispose();
    this.undo.push(() => {
      clock.restore();
      server.remove();
      Zotero.HTTP.request = request;
      auth.close();
      Object.assign(tokens, { load, save, remove, exchange });
    });
  }

  async leave(): Promise<void> {
    try {
      this.page?.leave();
      await stopTrackerRuntime();
      await this.clock.settle();
      await supabaseRuntime.signOutHostedSync();
    } finally {
      for (const undo of this.undo.splice(0)) undo();
      this.prefs.restore();
      await cleanUpSync();
    }
  }

  /** Zotero starts. */
  async start(): Promise<void> {
    await running(this.f);
  }

  async restartPlugin(): Promise<void> {
    this.page?.leave();
    this.page = undefined;
    await stopTrackerRuntime();
    await supabaseRuntime.stopHostedSyncSessionRuntime();
    await this.start();
  }

  /** Zotero ends and starts again; the session is only in the saved token. */
  async restart(files?: Installation): Promise<void> {
    this.page?.leave();
    this.page = undefined;
    await stopTrackerRuntime();
    const saved = [...this.saved];
    await supabaseRuntime.signOutHostedSync();
    for (const [email, token] of saved) this.saved.set(email, token);
    if (files) {
      this.f.files = files;
      Object.assign(this.f.environment, startOn(files));
    }
    await this.start();
  }

  /** The process ends now, whatever is under way, and Zotero starts again. */
  async kill(): Promise<void> {
    await this.restart(await killedNow(this.f.files));
  }

  /** This user signed in with the old synchronization, and the session is saved. */
  signedInBefore(email: string): void {
    this.saved.set(email, refreshToken(email));
    this.prefs.set("supabaseProjectUrl", PROJECT);
    this.prefs.set("supabasePublishableKey", KEY);
    this.prefs.set("supabaseEmail", email);
  }

  /** The user opens the settings. */
  async open(): Promise<SettingsPage> {
    this.page?.leave();
    this.page = await SettingsPage.open((window) =>
      registerPreferenceTrackerSyncController(window, {
        sync: trackerSync,
        account: () => trackerRuntime()!.account(),
        session: supabaseRuntime,
        confirm: (text: string) => {
          this.questions.push(text);
          return this.answer;
        },
        setupSql: async () => "",
        copy: () => {},
      }),
    );
    await this.clock.settle();
    return this.page;
  }

  /** The user fills in the fields. */
  fill(email: string, password = PASSWORD): void {
    this.page!.fill({ url: PROJECT, key: KEY, email, password });
  }

  /** One click, and all that it does. */
  async click(name: Parameters<SettingsPage["click"]>[0]): Promise<void> {
    this.page!.click(name);
    await this.clock.settle();
  }

  /** The user signs in and links with the one button of a new computer. */
  async link(email = X): Promise<void> {
    await this.open();
    this.fill(email);
    await this.click("action");
    assert.deepEqual(await this.linked(), await this.linkOf(this.account));
    this.assertWell();
  }

  /** What the store says itself. */
  linked(): Promise<StoreAccount | null> {
    return trackerRuntime()!.account();
  }

  /** The link that a computer of this user has. */
  async linkOf(user: Account): Promise<StoreAccount> {
    if (!user.document) await user.join();
    return user.linked;
  }

  /** All is well, and the line says so: on "manual", what Synchronize Now is for. */
  assertWell(): void {
    const { lastSuccess, ...status } = trackerSync()!.sync.status;
    assert.deepInclude(status, { problem: null, pending: false });
    this.page!.assertLine({
      id:
        this.prefs.get("syncMode") === "automatic"
          ? "store-sync-up-to-date"
          : "store-sync-manual",
      args: {
        time: new Date(lastSuccess!).toLocaleString(Zotero.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }),
      },
    });
  }

  /** The user monitors a paper that nobody else names. */
  async monitor(n: number): Promise<void> {
    await trackerRuntime()!.write({
      papers: [{ path: own(n), monitored: true }],
    });
  }

  /** Both sides hold the same, nothing waits, and the old files are as they were. */
  async assertEqual(user: Account, what: string): Promise<void> {
    const computer = { name: "this computer", store: this.store };
    await assertSynced(user, [computer as Computer], what);
    await assertOldFiles(this.f.files, what);
  }
}

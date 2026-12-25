/**
 * The questions that only a real Supabase project can answer, as cases of one run: its
 * time limit, its notices, its rights and its sign-in. Two loads of the product's code
 * (fixtures.ts) are two computers, each with a session of its own in memory: with one
 * kept token, one computer would use the token that the other has spent.
 *
 * probe.test.ts runs it against the test's own server and, for `npm run measure:hosted`,
 * against the project that the user names. Nothing here knows which of them it is.
 */
import { version } from "../../package.json";
import {
  createRealtimeChannel,
  noticedRevision,
} from "../../src/modules/realtimeChannel";
import { SupabaseAccountClient } from "../../src/modules/supabaseAccountClient";
import { SupabaseSessionManager } from "../../src/modules/supabaseSession";
import { SupabaseSyncTransport } from "../../src/modules/supabaseSyncTransport";
import {
  type SupabaseHttpRequest,
  SupabaseSyncError,
  type SupabaseSyncSession,
} from "../../src/modules/supabaseSyncTypes";
import type {
  CitationView,
  RecordBatch,
} from "../../src/modules/trackerStore/contract";
import { canonicalJson } from "../../src/modules/trackerStore/mergeRecords";
import type { RealtimeChannelHandle } from "../../src/modules/trackerStore/scheduleContract";
import { PART_ROWS, parts } from "../../src/modules/trackerStore/syncBatches";
import type { SyncConnection } from "../../src/modules/trackerStore/syncContract";
import { iso, LOW_WRITER, MINUTE, START } from "../trackerStoreFixtures";
import { cleanUpSync, Computer, factsOf } from "./fixtures";
import {
  CASES,
  type CaseName,
  cleaner,
  type Entry,
  type Result,
} from "./probeReport";

export interface Project {
  url: string;
  key: string;
  email: string;
  password: string;
}

export interface ProbeOptions {
  project: Project;
  /** Carries the requests; without it they go where their address says. */
  send?: typeof Zotero.HTTP.request;
  /** The size to which the account is filled. */
  relationships: number;
  /** Clicks whose way to the other computer is timed. */
  marks: number;
  /** How long nothing happens, and at least until the token of the notices is over. */
  idleMs: number;
  /** Between the use of a refresh token and its next one. */
  reuseMs: number;
  /** How long a notice may take before it counts as lost. */
  patienceMs: number;
  /** How long the joins are counted after the cut. */
  watchMs: number;
  /** How long the first subscription may take. */
  connectMs: number;
  /** The first wait after an answer that passes; the later ones are longer. */
  retryMs: number;
  /** One line for the terminal: names of cases, numbers and codes. */
  tell(line: string): void;
  /** The same and more often, for the window. */
  show?(line: string): void;
  /** Gets the report after every case. */
  save(report: string): Promise<void>;
}

const REST = "/rest/v1/rpc/citation_tracker_";
/** That of the client (sync.ts). */
const TIMEOUT_MS = 120_000;
/** A server takes a token for a while after its end; PostgREST 30 s. */
const LEEWAY_MS = 35_000;
/** The design of the measurements: with more slow pushes than this share, the product
 * sends smaller parts. A single slow one is a server that stands still for a moment,
 * which smaller parts would not make shorter. */
const SLOW_SHARE = 1 / 20;
/** Seconds between "connected" and the push. */
const GAPS = [0, 1, 3, 10];
/** The design of the measurements: above it, the notices are too slow. */
const SLOW_NOTICE_MS = 5000;
/** The product waits 5, 15, 60 and then 300 s before it connects again, its library less.
 * So more joins than these in a time are a loop. */
const loops = (joins: number, ms: number) => joins > 2 + ms / 600_000;
/** Of what passes, in units of `retryMs`: with 5 s about four minutes. */
const WAITS = [1, 3, 6, 12, 24];
/** A server that asks for more does not come back soon. */
const LONGEST_WAIT_MS = 10 * 60_000;
/** Samples of one way, of which the shortest counts. */
const SAMPLES = 3;
const PER_PAPER = 128;

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

async function until(
  condition: () => boolean | Promise<boolean>,
  ms: number,
): Promise<boolean> {
  const end = performance.now() + ms;
  while (!(await condition())) {
    if (performance.now() > end) return false;
    await delay(20);
  }
  return true;
}

const sorted = (values: number[]) => [...values].sort((a, b) => a - b);
const share = (values: number[], part: number) =>
  sorted(values)[Math.ceil(values.length * part) - 1];
/** Fields that stay away when there is nothing to tell. */
const times = (values: number[]) => ({
  median: share(values, 0.5),
  p95: share(values, 0.95),
  longest: share(values, 1),
});

/** One request, once it has ended. */
interface Sent {
  name: string;
  ms: number;
  status?: number;
  code?: unknown;
  kind?: string;
  retryAfter?: number;
  /** Of the answer: its text, and what came over the line. */
  bytes?: number;
  transferred?: number;
  compressed?: boolean;
}

function readAnswer(request: XMLHttpRequest): Partial<Sent> {
  const body = request.response as Record<string, unknown> | null;
  const read: Partial<Sent> = {
    status: request.status || undefined,
    // The sign-in service has the status as `code` and its own word beside it.
    code: body?.error_code ?? body?.code,
    // Zotero's request has no status when nothing has answered.
    ...(!request.status && { kind: "network" }),
  };
  try {
    const channel = (request as unknown as { channel: nsIChannel }).channel
      .QueryInterface!(Ci.nsIHttpChannel);
    read.transferred = channel.encodedBodySize;
    // Zero without compression.
    read.bytes = channel.decodedBodySize || read.transferred;
    read.retryAfter = Number(request.getResponseHeader("Retry-After") || 0);
    read.compressed = !!request.getResponseHeader("Content-Encoding");
  } catch {
    // An answer that never came has no size.
  }
  return read;
}

interface Answer {
  /** What failed, when it was not the request that was asked for. */
  step?: string;
  ms?: number;
  status?: number;
  code?: unknown;
  kind?: string;
  /** How many answers that pass came before it. */
  retries?: number;
}

/** Says nothing of what was asked, so it is asked again: no answer, one that says
 * "later", or an error that names no state of PostgreSQL. With a state the function has
 * run, and a push that the time limit has cancelled would be cancelled again. */
const unanswered = ({ status = 0, code, kind }: Answer) =>
  code !== "57014" &&
  (kind === "network" ||
    [429, 502, 503, 504].includes(status) ||
    (status >= 500 && !/^[0-9A-Z]{5}$/.test(String(code ?? ""))));

const judged = (answer: Answer, good: boolean): Result =>
  good ? "ok" : unanswered(answer) ? "not measured" : "change";

/** What the report says of a request of a cycle. */
const named = ({ name: call, ms, status, code }: Sent): Entry => ({
  ...{ call, ms, status, code },
});

/** Of a cycle that has ended, and the requests of it alone. Behind two of the problems is
 * any answer, so the last one is judged. With any other it is named only when it failed:
 * the store, for one, fails without a request. */
function outcome(problem: string | null, sent: Sent[]): Entry {
  const last = sent.at(-1);
  if (problem === "offline" || problem === "server")
    return {
      ...{ result: judged(last ?? {}, false), problem },
      ...(last && named(last)),
    };
  const failed = last && (last.kind || (last.status ?? 0) >= 400);
  return {
    ...{ result: oneIf(!problem), problem },
    ...(problem && failed && named(last)),
  };
}

const workOf = (n: number) => `W${2_000_000_000 + n * 11}`;
const paperOf = (n: number) =>
  `users/7/items/${n.toString(36).toUpperCase().padStart(8, "0")}`;
const title = (n: number) =>
  `Work ${n} on ${"the squeezed light of coupled silicon nitride resonators ".repeat(2).slice(0, 60 + (n % 50))}`;

/** The rows that come with these relationships of an account of `total`: the papers that
 * begin here, and new works. Every size sees all kinds, and the works lie scattered, as
 * those of real papers do. */
function rowsFrom(from: number, to: number, total: number): RecordBatch {
  const stamp = { sequence: START, writer: LOW_WRITER };
  const works = Math.ceil(total * 0.74);
  const range = (start: number, end: number) =>
    Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
  return {
    papers: range(Math.ceil(from / PER_PAPER), Math.ceil(to / PER_PAPER)).map(
      (n) => ({
        path: paperOf(n),
        seed: workOf(works + n),
        startedAt: iso(START),
        monitored: { value: true, stamp },
        lastCheck: {
          value: { at: iso(START), totalCount: PER_PAPER, missing: [] },
          stamp,
        },
      }),
    ),
    relationships: range(from, to).map((i) => ({
      paper: paperOf(Math.floor(i / PER_PAPER)),
      work: workOf((i * 7919) % works),
      firstSeen: iso(START + (i % 100_000)),
      alert: i % 5 === 0,
    })),
    works: range(
      Math.ceil((from / total) * works),
      Math.ceil((to / total) * works),
    ).map((n) => ({
      id: workOf(n),
      facts: { value: factsOf(title(n)), stamp },
    })),
  };
}

/** The sockets of the main window, which the product's channel takes, and what goes over
 * them: the library can join again and again on one socket. */
export class Sockets {
  readonly opened: WebSocket[] = [];
  /** How often a client wanted to join, also in vain. */
  joins = 0;
  /** Why it was refused, in a word of ours. */
  refusal?: string;
  readonly restore: () => void;

  constructor() {
    const window = Zotero.getMainWindow() as unknown as {
      WebSocket: typeof WebSocket;
    };
    const Present = window.WebSocket;
    const watched = (socket: WebSocket) => this.watched(socket);
    window.WebSocket = function (address: string, protocols?: string[]) {
      return watched(new Present(address, protocols));
    } as never;
    this.restore = () => (window.WebSocket = Present);
  }

  private watched(socket: WebSocket): WebSocket {
    this.opened.push(socket);
    const send = socket.send.bind(socket);
    socket.send = (data: unknown) => {
      if (String(data).includes('"phx_join"')) this.joins++;
      send(data as string);
    };
    socket.addEventListener("message", (event) => {
      const text = String((event as MessageEvent).data);
      if (!text.includes('"phx_reply"')) return;
      const { status, response } = (
        JSON.parse(text) as { status?: string; response?: unknown }[]
      )[4];
      if (status !== "error") return;
      const reason = JSON.stringify(response);
      const [word] =
        Object.entries({
          timeout: /timeout|timed out/i,
          limit: /too many|limit|quota/i,
          token: /token|jwt|auth|expired/i,
        }).find(([, says]) => says.test(reason)) ?? [];
      this.refusal = word ?? "other";
    });
    return socket;
  }

  /** Closed from this side without the library's knowledge: it takes it for a break. */
  cut(): void {
    this.opened.at(-1)?.close(4000);
  }
}

/** One of the two computers. */
interface Seat {
  computer: Computer;
  session: SupabaseSessionManager;
  /** The requests of its cycles. */
  sent: Sent[];
}

/** The case cannot go on; the entry says why. */
class CaseError extends Error {
  constructor(readonly entry: Entry) {
    super("The case cannot go on.");
    this.name = "CaseError";
  }
}

interface Click {
  began: number;
  /** Of the account, once the push has been accepted. */
  revision: number;
  /** How many messages had come before it. */
  messages: number;
}

export class Probe {
  private readonly clean: (entry: Entry) => Entry;
  private readonly entries: Entry[] = [];
  private readonly started = new Date().toISOString();
  private readonly sockets = new Sockets();
  private readonly messages: (number | null)[] = [];
  /** How often the subscription has stood, and every status word of the channel. */
  private joined = 0;
  private readonly words: string[] = [];
  private channel?: RealtimeChannelHandle;
  private cards: { paper: string; card: CitationView }[] = [];
  private paper = 0;

  /** Of the server, in milliseconds. */
  private limit = 0;
  private version = 0;
  private first!: SupabaseSyncSession;
  private life = 0;
  private session!: SupabaseSessionManager;
  private document = "";
  private seats: { a?: Seat; b?: Seat } = {};

  private constructor(private readonly options: ProbeOptions) {
    this.clean = cleaner(Object.values(options.project));
  }

  /** Signs in and asks for the function that only a scratch project has. It rejects with
   * the product's error when one of them does not go. */
  static async open(options: ProbeOptions): Promise<Probe> {
    const probe = new Probe(options);
    try {
      probe.session = await probe.signIn();
      probe.first = probe.session.currentSession!;
      probe.life = probe.first.expiresAt - Date.now() / 1000;
      const facts = await probe.facts();
      [probe.limit, probe.version] = [facts.limit, facts.version];
      return probe;
    } catch (error) {
      probe.sockets.restore();
      throw error;
    }
  }

  /** All cases, or these. One that fails does not end the run. */
  async run(names: readonly CaseName[] = CASES): Promise<Entry[]> {
    const cases: Record<CaseName, () => Promise<Entry>> = {
      setup: () => this.setup(),
      "without sign-in": () => this.withoutSignIn(),
      filling: () => this.filling(),
      "time limit": () => this.timeLimit(),
      fetching: () => this.fetching(),
      "one mark": () => this.oneMark(),
      summary: () => this.summary(),
      notices: () => this.notices(),
      "after subscribing": () => this.afterSubscribing(),
      idle: () => this.idle(),
      cut: () => this.cut(),
      equal: () => this.equal(),
      "wrong password": () => this.wrongPassword(),
      "used token": () => this.usedToken(),
      "expired token": () => this.expiredToken(),
      "sign-out everywhere": () => this.signOutEverywhere(),
    };
    try {
      for (const name of CASES.filter((each) => names.includes(each))) {
        this.options.show?.(`${name} ...`);
        const before = this.summaries();
        const entry = await cases[name]().catch((error: unknown): Entry => ({
          result: "not measured",
          ...traceOf(error),
        }));
        const summaries = this.summaries()
          .filter((each) => !before.includes(each))
          .map(({ ms, status, code }) => ({ ms, status, code }));
        const clean = this.clean({
          ...{ case: name, ...entry },
          ...(summaries.length && { summaries }),
        });
        this.entries.push(clean);
        this.tell([`${name}: ${clean.result}`, clean.code].join(" ").trim());
        await this.save(false);
      }
      await this.save(true);
      return this.entries;
    } finally {
      await this.leave();
    }
  }

  private tell(line: string): void {
    this.options.tell(line);
    this.options.show?.(line);
  }

  private save(finished: boolean): Promise<void> {
    const { started, entries, options } = this;
    return options.save(
      JSON.stringify(
        {
          format: "citation-tracker-hosted-measurement",
          plugin: version,
          started,
          finished,
          relationships: options.relationships,
          cases: entries,
        },
        null,
        2,
      ),
    );
  }

  private async leave(): Promise<void> {
    try {
      this.channel?.stop();
      await cleanUpSync();
    } finally {
      this.sockets.restore();
    }
  }

  /* ---- requests ---- */

  private request(sent: Sent[]): SupabaseHttpRequest {
    const { send } = this.options;
    return async (method, url, options) => {
      const began = performance.now();
      const note = (answer?: XMLHttpRequest) =>
        void sent.push({
          name: new URL(url).pathname.split("_").at(-1)!,
          ms: performance.now() - began,
          ...(answer ? readAnswer(answer) : { kind: "network" }),
        });
      try {
        const answer = await (send
          ? send(method, url, options)
          : Zotero.HTTP.request(method, url, options));
        note(answer);
        return { status: answer.status, response: answer.response };
      } catch (error) {
        note((error as { xmlhttp?: XMLHttpRequest }).xmlhttp);
        throw error;
      }
    };
  }

  private transport(sent: Sent[] = []): SupabaseSyncTransport {
    const { url, key } = this.options.project;
    return new SupabaseSyncTransport(
      { projectUrl: url, publishableKey: key, timeoutMs: TIMEOUT_MS },
      this.request(sent),
    );
  }

  /** One request of the probe itself, whatever the answer is. What says nothing is asked
   * again. */
  private async ask(
    action: (
      transport: SupabaseSyncTransport,
      auth: SupabaseAccountClient,
    ) => Promise<unknown>,
    waits = WAITS,
  ): Promise<{ value?: unknown; answer: Answer }> {
    for (let retries = 0; ; retries++) {
      const { retryAfter = 0, ...asked } = await this.askOnce(action);
      const ms = Math.max(
        waits[retries] * this.options.retryMs,
        retryAfter * 1000,
      );
      if (!unanswered(asked.answer) || !(ms <= LONGEST_WAIT_MS))
        return {
          ...asked,
          answer: { ...asked.answer, ...(retries && { retries }) },
        };
      this.options.show?.("The project does not answer; asking again ...");
      await delay(ms);
    }
  }

  private async askOnce(action: Parameters<Probe["ask"]>[0]) {
    const sent: Sent[] = [];
    const transport = this.transport(sent);
    let value: unknown;
    let kind: string | undefined;
    try {
      value = await action(
        transport,
        new SupabaseAccountClient(transport, Date.now),
      );
    } catch (error) {
      if (!(error instanceof SupabaseSyncError)) throw error;
      kind = error.kind;
      // Before the request a token was renewed, by the session's own transport.
      if (!sent.length)
        return {
          answer: {
            ...{ step: "renewal", kind },
            ...{ status: error.status, code: error.databaseCode },
          },
        };
    }
    const { ms, status, code, retryAfter } = sent.at(-1)!;
    return { value, answer: { ms, status, code, kind }, retryAfter };
  }

  /** Calls a function of the database; with null for the token as nobody. */
  private call(
    name: string,
    body: object,
    token?: string | null,
    waits?: number[],
  ) {
    return this.ask(async (transport) => {
      const accessToken =
        token === undefined ? await this.session.getAccessToken() : token;
      return transport.requestJson(
        "POST",
        REST + name,
        body,
        accessToken !== null,
        accessToken ?? undefined,
      );
    }, waits);
  }

  private async facts() {
    return (await this.transport().requestJson(
      "POST",
      `${REST}probe`,
      {},
      true,
      await this.session.getAccessToken(),
    )) as { version: number; limit: number; size: number };
  }

  private async signIn(
    transport = this.transport(),
  ): Promise<SupabaseSessionManager> {
    const { url, email, password } = this.options.project;
    const kept = new Map<string, string>();
    const session = new SupabaseSessionManager(
      url,
      new SupabaseAccountClient(transport, Date.now),
      {
        load: async (_url, user) => kept.get(user) ?? null,
        save: async (_url, user, token) => void kept.set(user, token),
        remove: async (_url, user) => void kept.delete(user),
      },
    );
    await session.signIn(email, password);
    return session;
  }

  private async connection(
    session: SupabaseSessionManager,
    renew?: boolean,
  ): Promise<SyncConnection> {
    const accessToken = await session.getAccessToken(renew);
    const { url, key } = this.options.project;
    return {
      projectUrl: url,
      publishableKey: key,
      accessToken,
      userId: session.currentSession!.userId,
    };
  }

  /* ---- the two computers ---- */

  /** Those that the cycles of both have asked for. */
  private summaries(): Sent[] {
    return Object.values(this.seats).flatMap(({ sent }: Seat) =>
      sent.filter(({ name }) => name === "summary"),
    );
  }

  private async seat(
    name: string,
    session: SupabaseSessionManager,
  ): Promise<Seat> {
    const computer = await Computer.create(name, null);
    const sent: Sent[] = [];
    computer.project = {
      connection: (renew) => {
        const began = performance.now();
        return this.connection(session, renew).catch((error: unknown) => {
          if (error instanceof SupabaseSyncError) {
            const { kind, status, databaseCode: code } = error;
            const ms = performance.now() - began;
            sent.push({ name: "renewal", ms, status, code, kind });
            // As syncProduction.ts: then nobody is signed in.
            if (kind === "authentication") return null;
          }
          throw error;
        });
      },
      request: this.request(sent),
    };
    return { computer, session, sent };
  }

  /** A computer without an account measures nothing. */
  private linked(seat?: Seat): Seat {
    if (seat?.computer.sync.status.linked) return seat;
    throw new CaseError({ problem: seat?.computer.sync.status.problem });
  }

  private get a(): Seat {
    return this.linked(this.seats.a);
  }

  private get b(): Seat {
    return this.linked(this.seats.b);
  }

  /** Cycles until one goes well, as the schedule repeats them. The first one takes the
   * computer to its account. */
  private async cycle(
    { computer: { sync }, sent }: Seat,
    again?: () => void,
  ): Promise<Entry> {
    for (const units of [...WAITS, 0]) {
      const from = sent.length;
      // What fails is in the status, too.
      await (sync.status.linked ? sync.syncNow() : sync.link().catch(() => {}));
      const ended = outcome(sync.status.problem, sent.slice(from));
      if (!units || ended.result !== "not measured") return ended;
      await delay(units * this.options.retryMs);
      again?.();
    }
    return {};
  }

  /** The case ends with a cycle that does not go well. */
  private async cycled(seat: Seat, again?: () => void): Promise<void> {
    const ended = await this.cycle(seat, again);
    if (ended.result !== "ok") throw new CaseError(ended);
  }

  /** The user of A clicks on one card, and A sends it. */
  private async click(): Promise<Click> {
    const { computer } = this.a;
    while (!this.cards.length) {
      const paper = paperOf(this.paper++);
      const cards = await computer.store.citations(paper);
      if (!cards.length) throw new CaseError({});
      this.cards = cards
        .filter(({ alert, listed }) => alert && listed)
        .map((card) => ({ paper, card }));
    }
    const { paper, card } = this.cards.shift()!;
    computer.files.time += MINUTE;
    let began = performance.now();
    const messages = this.messages.length;
    await computer.runtime.mark({ paper, work: card.work, read: card.unread });
    // The time is that of the notice, not that of a server which was away.
    await this.cycled(this.a, () => {
      began = performance.now();
    });
    const revision = Number(await computer.store.cursor());
    return { began, revision, messages };
  }

  /** What came of the click on B: the time until its store had it, and the notice. A
   * lost one is made good, so that the next click stands for itself. */
  private async arrival(
    { began, revision, messages }: Click,
    { noticed = true } = {},
  ): Promise<{ ms?: number; lost: number; unusable: number }> {
    let ms: number | undefined;
    const since = () => this.messages.slice(messages);
    const came = await until(async () => {
      if (
        ms === undefined &&
        Number(await this.b.computer.store.cursor()) >= revision
      )
        ms = performance.now() - began;
      return (
        ms !== undefined &&
        (!noticed || since().some((each) => (each ?? 0) >= revision))
      );
    }, this.options.patienceMs);
    if (!came) await this.cycled(this.b);
    return {
      ms,
      lost: came ? 0 : 1,
      unusable: since().filter((each) => each === null).length,
    };
  }

  /** What the channel has done from here on. */
  private watch(): () => Entry & { joins: number } {
    const { sockets, words } = this;
    const [joins, opened, from] = [
      sockets.joins,
      sockets.opened.length,
      words.length,
    ];
    sockets.refusal = undefined;
    return () => {
      const heard = words.slice(from);
      const count = (word: string) =>
        heard.filter((each) => each === word).length;
      return {
        joins: sockets.joins - joins,
        connections: sockets.opened.length - opened,
        timeouts: count("connection-timeout"),
        rejections: count("subscription-rejected"),
        refusal: sockets.refusal,
        channel: words.at(-1),
      };
    };
  }

  /** B connects anew; the time until its subscription stands, if it does. */
  private async listen(): Promise<number | undefined> {
    const { computer, session } = this.b;
    // As the schedule and syncProduction.ts put them together.
    this.channel ??= createRealtimeChannel({
      table: "citation_tracker_sync_accounts",
      event: "UPDATE",
      name: () => "citation-tracker-sync-accounts",
      connection: (renew) => this.connection(session, renew),
      message: (payload) => {
        const revision = noticedRevision(payload);
        this.messages.push(revision);
        void computer.sync.syncNow(revision ?? undefined);
      },
      connected: () => {
        this.joined++;
        void computer.sync.syncNow();
      },
      wanted: () => true,
      status: (status, failure) => void this.words.push(failure ?? status),
    });
    const { joined } = this;
    const began = performance.now();
    this.channel.stop();
    this.channel.start();
    const stands = await until(
      () => this.joined > joined,
      this.options.connectMs,
    );
    return stands ? performance.now() - began : undefined;
  }

  /* ---- the cases ---- */

  private async setup(): Promise<Entry> {
    const { value } = await this.call("sync_join", {});
    this.document = (value as { document: string }).document;
    const own = { p_document: this.document };
    const calls = [
      { call: "join", ...(await this.call("sync_join", {})).answer },
      {
        call: "push",
        ...(
          await this.call("sync_push", {
            ...own,
            p_device: this.document,
            p_batch: {},
          })
        ).answer,
      },
      {
        call: "pull",
        ...(await this.call("sync_pull", { ...own, p_after: 0, p_limit: 1 }))
          .answer,
      },
      { call: "summary", ...(await this.call("sync_summary", own)).answer },
    ];
    this.seats.a = await this.seat("A", this.session);
    const { value: session, answer } = await this.ask((transport) =>
      this.signIn(transport),
    );
    if (session)
      this.seats.b = await this.seat("B", session as SupabaseSessionManager);
    // What an earlier run has left in the account comes with it.
    const linked = await this.cycle(this.seats.a);
    const ended = session
      ? linked
      : { ...answer, step: "sign-in", result: judged(answer, false) };
    const { version, limit, life } = this;
    const relationships = (await this.seats.a.computer.store.summary())
      .relationships.rows;
    if (relationships)
      this.tell(
        `filling: the project has ${relationships} relationships already`,
      );
    return {
      ...ended,
      result: worst(
        oneIf(version >= 160_000),
        ...[linked.result!, ended.result!],
        ...calls.map((answer) => judged(answer, !answer.kind)),
      ),
      ...{ version, limit, life, relationships, calls },
    };
  }

  private async withoutSignIn(): Promise<Entry> {
    const own = { p_document: this.document };
    const nobody = async (call: string, body: object) => ({
      call,
      ...(await this.call(`sync_${call}`, body, null)).answer,
    });
    const calls = [
      await nobody("join", {}),
      await nobody("push", {
        ...own,
        p_device: this.document,
        p_batch: {},
      }),
      await nobody("pull", { ...own, p_after: 0, p_limit: 1 }),
      await nobody("summary", own),
      {
        call: "accounts",
        ...(
          await this.ask((transport) =>
            transport.requestJson(
              "GET",
              "/rest/v1/citation_tracker_sync_accounts?select=document_id",
              undefined,
              false,
            ),
          )
        ).answer,
      },
    ];
    return {
      result: worst(
        ...calls.map((answer) =>
          judged(answer, answer.status === 401 || answer.status === 403),
        ),
      ),
      calls,
    };
  }

  /** Sends the product's parts, and A takes over what was accepted, as if it had
   * fetched it. Whatever ends it, the times are told. */
  private async filling(): Promise<Entry> {
    const { computer } = this.a;
    const { relationships: total } = this.options;
    const have = (await computer.store.summary()).relationships.rows;
    const tenth = Math.ceil(total / 10);
    const quarter = (this.limit || Infinity) / 4;
    const sizes: { relationships: number; way?: number; ms: number[] }[] = [];
    /** Of the parts of one step: the same text to another document, which the server
     * refuses before any work. What is left of a push is the server's work. */
    let ways: number[] = [];
    let slowest = { ms: 0, way: 0 };
    const slowPushes: Entry[] = [];
    let [bytes, retries] = [0, 0];
    let stopped: Entry | undefined;
    let from = have - (have % PART_ROWS);
    let reached = from;
    for (; from < total && !stopped; from += PART_ROWS) {
      const to = Math.min(from + PART_ROWS, total);
      const isNew = !sizes.length || to > sizes.at(-1)!.relationships + tenth;
      if (isNew) {
        this.tell(`filling: ${from} of ${total} relationships`);
        sizes.push({ relationships: from, ms: [] });
        ways = [];
      }
      const size = sizes.at(-1)!;
      const pieces = [...parts(rowsFrom(from, to, total))];
      for (const [index, part] of pieces.entries()) {
        const body = {
          p_device: this.document,
          p_document: this.document,
          p_batch: part,
        };
        for (let sample = 0; isNew && sample < SAMPLES; sample++) {
          const p_document = computer.deviceId;
          const { ms, code } = (
            await this.call("sync_push", { ...body, p_document })
          ).answer;
          // Then the push itself says what is wrong.
          if (code !== "CT002") break;
          ways[index] = Math.min(ways[index] ?? Infinity, ms!);
        }
        const { value, answer } = await this.call("sync_push", body);
        retries += answer.retries ?? 0;
        if (answer.kind) {
          const { step = "push", status, code, kind } = answer;
          stopped = { step, status, code, kind };
          break;
        }
        const ms = answer.ms!;
        bytes = Math.max(bytes, JSON.stringify(body).length);
        const way = Math.min(ways[index] ?? 0, ms);
        if (ms > Math.max(0, ...size.ms)) size.way = way;
        size.ms.push(ms);
        if (ms - way > quarter) {
          const at = new Date(Date.now() - ms).toISOString();
          slowPushes.push({ at, ms, way });
        }
        if (ms - way > slowest.ms - slowest.way) slowest = { ms, way };
        const { revision } = value as { revision: number };
        try {
          await computer.runtime.apply(part, String(revision));
        } catch (error) {
          stopped = { step: "store", ...traceOf(error) };
          break;
        }
        reached += part.relationships?.length ?? 0;
      }
    }
    const all = sizes.flatMap(({ ms }) => ms);
    const { value } = await this.call("probe", {});
    return {
      result: worst(
        oneIf(slowPushes.length <= all.length * SLOW_SHARE),
        stopped && stopped.step !== "store"
          ? judged(stopped as Answer, false)
          : "ok",
        // The store failed here, or the project was full before.
        stopped?.step === "store" || !all.length ? "not measured" : "ok",
      ),
      ...stopped,
      ...{ used: have > 0, relationships: Math.max(have, reached) },
      ...{ count: all.length, retries, bytes },
      ...{ slow: slowPushes.length, slowPushes },
      ...{ median: share(all, 0.5), p95: share(all, 0.95) },
      ...(all.length && { longest: slowest.ms, way: slowest.way }),
      limit: this.limit,
      megabytes: ((value as { size?: number } | undefined)?.size ?? NaN) / 1e6,
      sizes: sizes.map(({ relationships, way, ms }) => ({
        ...{ relationships, count: ms.length },
        ...times(ms),
        way,
      })),
    };
  }

  /** The role's limit, and that a function can have a longer one of its own. */
  private async timeLimit(): Promise<Entry> {
    const { limit } = this;
    if (!limit) return { result: "not measured", limit };
    const p_sleep = limit / 1000 + 2;
    const sleep = async (name: string) =>
      (await this.call(name, { p_sleep }, undefined, [])).answer;
    // A gateway may answer for the server here, and that is what is asked.
    const judge = (answer: Answer, good: boolean) =>
      answer.status === 504 ? oneIf(good) : judged(answer, good);
    const answer = await sleep("probe");
    const long = await sleep("probe_long");
    return {
      result: worst(
        judge(answer, answer.code === "57014"),
        judge(long, !long.kind),
      ),
      ...{ limit, ...answer, calls: [{ call: "long", ...long }] },
    };
  }

  private async fetching(): Promise<Entry> {
    const { b } = this.seats;
    if (!b) throw new CaseError({});
    const { computer, sent } = b;
    this.options.show?.("fetching: the second computer gets everything ...");
    const ended = await this.cycle(b);
    const pages = sent.filter(({ name }) => name === "pull");
    // Also a comparison that was cancelled, which the cycle does without: the function's
    // own limit does not hold then.
    const refused = sent.find(
      (each) => (each.status ?? 0) >= 400 && !unanswered(each),
    );
    const largest = pages.reduce(
      (first, next) => ((next.bytes ?? 0) > (first.bytes ?? 0) ? next : first),
      {} as Sent,
    );
    const { bytes, transferred, compressed } = largest;
    return {
      ...ended,
      ...(refused && named(refused)),
      result: worst(oneIf(!refused), ended.result!),
      retries: sent.filter(unanswered).length,
      ...{ count: pages.length, ...times(pages.map(({ ms }) => ms)) },
      ...{ bytes, transferred, compressed },
      relationships: (await computer.store.summary()).relationships.rows,
    };
  }

  private async oneMark(): Promise<Entry> {
    const { sent } = this.a;
    const before = sent.length;
    await this.click();
    const { ms, status } = sent
      .slice(before)
      .findLast(({ name }) => name === "push")!;
    const { result, ...ended } = await this.cycle(this.b);
    // `ms` is the push of A, or the request that failed.
    return { result, ms, status, ...(result !== "ok" && ended) };
  }

  private async summary(): Promise<Entry> {
    const { answer } = await this.call("sync_summary", {
      p_document: this.document,
    });
    return { result: judged(answer, !answer.kind), ...answer };
  }

  private async notices(): Promise<Entry> {
    const { marks } = this.options;
    const heard = this.watch();
    const connected = await this.listen();
    const ms: number[] = [];
    let [count, lost, unusable, inARow] = [0, 0, 0, 0];
    if (connected === undefined)
      return { result: "change", ...{ count, connected }, ...heard() };
    let ended: Entry | undefined;
    try {
      await this.cycled(this.b);
      // Five in a row say all that fifty would.
      while (count < marks && inARow < 5) {
        const came = await this.arrival(await this.click());
        count++;
        lost += came.lost;
        unusable += came.unusable;
        inARow = came.lost ? inARow + 1 : 0;
        if (came.ms !== undefined && !came.lost) ms.push(came.ms);
        this.options.show?.(`notices: ${count} of ${marks}`);
      }
    } catch (error) {
      ended = traceOf(error);
    }
    const { median, p95, longest } = times(ms);
    const good = !lost && !unusable && !(median > SLOW_NOTICE_MS);
    return {
      ...ended,
      result: worst(
        oneIf(good),
        ended ? (ended.result ?? "not measured") : "ok",
      ),
      ...{ count, lost, unusable, median, p95, longest, connected },
      ...heard(),
    };
  }

  private async afterSubscribing(): Promise<Entry> {
    const gaps: Entry[] = [];
    const heard = this.watch();
    for (const seconds of GAPS) {
      const connected = await this.listen();
      if (connected === undefined)
        return { result: "change", gaps, ...heard() };
      await delay(seconds * 1000);
      const came = await this.arrival(await this.click());
      gaps.push({ seconds, connected, ...came });
    }
    return {
      result: oneIf(gaps.every(({ lost, unusable }) => !lost && !unusable)),
      ...{ gaps, ...heard() },
    };
  }

  private async idle(): Promise<Entry> {
    if (!this.channel) throw new CaseError({});
    const heard = this.watch();
    const { expiresAt } = this.b.session.currentSession!;
    const began = Date.now();
    const end = Math.max(
      began + this.options.idleMs,
      expiresAt * 1000 + LEEWAY_MS,
    );
    let [last, pause, told] = [began, 0, 0];
    while (last < end) {
      await delay(1000);
      const now = Date.now();
      pause = Math.max(pause, now - last);
      last = now;
      const minutes = Math.ceil((end - now) / 60_000);
      this.options.show?.(`idle: ${minutes} minutes left`);
      if (now - told > 10 * 60_000) {
        this.options.tell(`idle: ${minutes} minutes left`);
        told = now;
      }
    }
    const channel = heard();
    const came = await this.arrival(await this.click());
    return {
      result: oneIf(
        !came.lost && !came.unusable && !loops(channel.joins, last - began),
      ),
      ...{ seconds: (last - began) / 1000, pause: pause / 1000 },
      ...{ ...came, ...channel },
    };
  }

  private async cut(): Promise<Entry> {
    if (!this.channel) throw new CaseError({});
    const { watchMs } = this.options;
    const heard = this.watch();
    this.sockets.cut();
    // The notice may be gone with the socket; connecting again brings the row.
    const first = await this.arrival(await this.click(), { noticed: false });
    await delay(watchMs);
    const channel = heard();
    const second = await this.arrival(await this.click());
    const lost = first.lost + second.lost;
    return {
      result: oneIf(
        !lost && !second.unusable && !loops(channel.joins, watchMs),
      ),
      ...{ ms: first.ms, lost, unusable: second.unusable, ...channel },
    };
  }

  /** After changes on both sides. */
  private async equal(): Promise<Entry> {
    const [a, b] = [this.a, this.b];
    await this.click();
    const key = () =>
      Services.uuid.generateUUID().toString().slice(1, 9).toUpperCase();
    b.computer.files.time += MINUTE;
    await b.computer.runtime.write({
      papers: [{ path: `users/7/items/${key()}`, monitored: true }],
      collections: [{ path: `users/7/collections/${key()}`, monitored: true }],
    });
    await this.cycled(b);
    await this.cycled(a);
    const [mine, theirs] = [a.computer.store, b.computer.store];
    let differences = 0;
    let rows = 0;
    let after: string | null = null;
    do {
      const page = await mine.page(after, PART_ROWS);
      const other = await theirs.page(after, PART_ROWS);
      if (canonicalJson(page) !== canonicalJson(other)) differences++;
      for (const each of Object.values(page.batch)) rows += each.length;
      after = page.next;
    } while (after !== null);
    const pending =
      (await mine.summary()).pending + (await theirs.summary()).pending;
    return {
      result: oneIf(!differences && !pending),
      ...{ differences, rows, count: pending },
    };
  }

  private async wrongPassword(): Promise<Entry> {
    const { email, password } = this.options.project;
    const { answer } = await this.ask((_, auth) =>
      auth.signInWithPassword(email, `${password}-`),
    );
    return {
      result: judged(answer, answer.kind === "authentication"),
      ...answer,
    };
  }

  /** Renewed twice. The service may still take the token before the present one, for a
   * computer that was cut off while it renewed; the one before that is spent. */
  private async usedToken(): Promise<Entry> {
    const { email, password } = this.options.project;
    const renew = (token: string) =>
      this.ask((_, auth) => auth.refreshSession(token));
    const next = ({ value, answer }: { value?: unknown; answer: Answer }) => {
      if (!value) throw new CaseError({ ...answer });
      return (value as SupabaseSyncSession).refreshToken;
    };
    const older = next(
      await this.ask((_, auth) => auth.signInWithPassword(email, password)),
    );
    const parent = next(await renew(older));
    next(await renew(parent));
    await delay(this.options.reuseMs);
    const tokens = [
      { token: "parent", ...(await renew(parent)).answer },
      { token: "older", ...(await renew(older)).answer },
    ];
    const [first, second] = tokens;
    return {
      result: worst(
        judged(first, !first.kind || first.kind === "authentication"),
        judged(second, second.kind === "authentication"),
      ),
      tokens,
    };
  }

  private async expiredToken(): Promise<Entry> {
    const { accessToken, expiresAt } = this.first;
    const { life } = this;
    if (Date.now() < expiresAt * 1000 + LEEWAY_MS)
      return { result: "not measured", life };
    const { answer } = await this.call(
      "sync_summary",
      { p_document: this.document },
      accessToken,
    );
    return {
      result: judged(answer, answer.kind === "authentication"),
      ...{ life, ...answer },
    };
  }

  private async signOutEverywhere(): Promise<Entry> {
    const token = await this.session.getAccessToken();
    const { answer } = await this.ask((transport) =>
      transport.requestJson(
        "POST",
        "/auth/v1/logout?scope=global",
        {},
        true,
        token,
      ),
    );
    // The answer has no text, which the product's transport takes for a wrong one.
    if (!answer.status || answer.status >= 300)
      return { result: "not measured", ...answer };
    const { computer, session } = this.b;
    const { refreshToken } = session.currentSession!;
    const renewal = await this.ask((_, auth) =>
      auth.refreshSession(refreshToken),
    );
    await session.getAccessToken(true).catch(() => undefined);
    await computer.sync.syncNow();
    const { problem } = computer.sync.status;
    return {
      result: judged(
        renewal.answer,
        renewal.answer.kind === "authentication" && problem === "signed-out",
      ),
      ...renewal.answer,
      problem,
    };
  }
}

const oneIf = (good: boolean): Result => (good ? "ok" : "change");
/** What says that the product changes counts, whatever else was not measured. */
const worst = (...results: Result[]): Result =>
  results.find((each) => each === "change") ??
  results.find((each) => each === "not measured") ??
  "ok";

/** What an unexpected error may tell. */
function traceOf(error: unknown): Entry {
  if (error instanceof CaseError) return error.entry;
  const { name, stack, kind, status, databaseCode } = (error ?? {}) as Error & {
    kind?: string;
    status?: number;
    databaseCode?: string;
  };
  return {
    ...{ error: name, kind, status, code: databaseCode },
    line: Number(/\.js:(\d+)/.exec(stack ?? "")?.[1]),
  };
}

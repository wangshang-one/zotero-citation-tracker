/**
 * Computers that also check their papers with OpenAlex: the plugin's own automatic
 * checks, each in the load of its computer, on one clock. OpenAlex is a stand-in that
 * counts. Realtime cannot run here: each push of a computer brings the others a notice,
 * which is made up. So are the papers and collections of Zotero and its notices of
 * them, which every computer gets.
 */
import { assert } from "chai";
import { config } from "../../package.json";
import type {
  ObjectPath,
  PaperRecord,
  RecordBatch,
  WorkId,
} from "../../src/modules/trackerStore/contract";
import type { CheckCoordination } from "../../src/modules/trackerStore/scheduleContract";
import { pluginInstance } from "../pluginInstance";
import { Clock } from "../testClock";
import { citingWork, fakeItem, fakeLibrary } from "../trackerStore/fixtures";
import { fixtureNotifier } from "../trackerStore/runtimeRepeatedWorkFixture";
import { iso, LOW_WRITER } from "../trackerStoreFixtures";
import {
  type Account,
  cleanUpSync,
  type Computer,
  lostConnection,
} from "./fixtures";
import {
  leaveStations,
  MINUTES,
  REST,
  SECOND,
  Station,
} from "./scheduleFixtures";

type Checks = typeof import("./checksLoad");

export const HOUR = 60 * MINUTES;
export const DAY = 24 * HOUR;
/** How long a paper's request to OpenAlex takes, and a notice on its way. */
const LATENCY = 400;
const NOTICE = 200;

const pref = (name: string) => `${config.prefsPrefix}.${name}`;
const keyOf = (n: number) => `P${String(n).padStart(7, "0")}`;
/** The paper number `n`, which is in Zotero on every computer. */
export const paper = (n: number): ObjectPath => `users/7/items/${keyOf(n)}`;
export const seed = (n: number): WorkId => `W${50_000 + n}`;
export const doi = (n: number) => `10.1000/p${n}`;

/** One request for the citations of a paper's work. */
interface Asked {
  computer: string;
  seed: WorkId;
  at: number;
}

export class World {
  readonly clock = new Clock();
  readonly asked: Asked[] = [];
  /** The DOIs whose work was looked up. */
  readonly lookedUp: string[] = [];
  /** The citations of a work, W1 unless a case says otherwise. */
  citations: (seed: WorkId) => WorkId[] = () => ["W1"];
  /** The work that OpenAlex has for a DOI, for this computer. Without one it does not
   * know the DOI. */
  workOf: (computer: string, doi: string) => WorkId | undefined = (_, wanted) =>
    seed(Number(wanted.split("/p")[1]));
  /** What a request for citations gets in place of their list: a failure with this
   * status, or a list that lacks one of the works it counts. */
  refuses: (asked: Asked) => number | "incomplete" | undefined = () =>
    undefined;
  /** OpenAlex as a whole does not answer: this status, or no connection. */
  down?: 429 | 503 | "offline";
  /** The seconds that a 429 names in `Retry-After`. */
  retryAfter?: number;
  /** Told of each request to OpenAlex: the DOI or the work that it is about. */
  onRequest?: (about: string) => void;
  /** Waited for before OpenAlex answers. */
  beforeAnswer?: (asked: Asked) => Promise<void> | void;
  readonly checkers: Checker[] = [];
  readonly library: ReturnType<typeof fakeLibrary>;
  private readonly undo: (() => void)[] = [];
  private readonly collections: Zotero.Collection[] = [];
  /** Only the runtimes of these computers get the notices of this library. */
  private readonly restoreNotifier = fixtureNotifier();

  /** Zotero with `papers` papers, each with a DOI. */
  constructor(papers: number) {
    const globals = globalThis as unknown as Record<string, unknown>;
    const { addon, ztoolkit } = globals;
    const { request } = Zotero.HTTP;
    const { writeUTF8, makeDirectory } = IOUtils;
    this.library = fakeLibrary();
    const { get, getByLibraryAndKey, getByParent } = Zotero.Collections;
    const collectionBy = (is: (one: Zotero.Collection) => boolean) =>
      this.collections.find(is) ?? false;
    Object.assign(Zotero.Collections, {
      get: (id: number) => collectionBy((one) => one.id === id),
      getByLibraryAndKey: (_: number, key: string) =>
        collectionBy((one) => one.key === key),
      getByParent: () => [],
    });
    this.undo.push(() => {
      this.clock.restore();
      this.library.restore();
      Object.assign(Zotero.Collections, {
        get,
        getByLibraryAndKey,
        getByParent,
      });
      Object.assign(IOUtils, { writeUTF8, makeDirectory });
      Object.assign(globals, { addon, ztoolkit });
    });
    // The fake library refuses every request; those to the test's server are real.
    Zotero.HTTP.request = request;
    this.library.items.push(
      ...Array.from({ length: papers }, (_, n) => {
        const data = { libraryID: 1, key: keyOf(n), title: "P", doi: doi(n) };
        return Object.assign(fakeItem(data), { id: 1000 + n });
      }),
    );
    this.library.prefs.set(pref("checkMode"), "automatic");
    this.library.prefs.set(pref("autoCheckIntervalHours"), 24);
    // The files of the result window are nothing a case looks at.
    const shown = (path: string) => path.includes("openalex-results-v1");
    Object.assign(IOUtils, {
      writeUTF8: (path: string, ...rest: unknown[]) =>
        shown(path)
          ? Promise.resolve(0)
          : Reflect.apply(writeUTF8, IOUtils, [path, ...rest]),
      makeDirectory: (path: string, ...rest: unknown[]) =>
        shown(path)
          ? Promise.resolve()
          : Reflect.apply(makeDirectory, IOUtils, [path, ...rest]),
    });
    // A notification needs a toolkit, and no window may open.
    const instance = pluginInstance()!;
    const toolkit = Object.create(instance.data.ztoolkit) as object;
    Object.defineProperty(toolkit, "ProgressWindow", {
      value: class {
        createLine() {
          return this;
        }
        show() {}
      },
    });
    Object.assign(globals, { addon: instance, ztoolkit: toolkit });
    this.clock.install(100);
  }

  /** The preferences of the checks, as text. */
  pref(name: string): string {
    return String(this.library.prefs.get(pref(name)) ?? "");
  }

  item(n: number): Zotero.Item {
    return this.library.items.find(({ key }) => key === keyOf(n))!;
  }

  /** Adds a collection that holds these papers. Its path. */
  collection(...papers: number[]): ObjectPath {
    const id = 2001 + this.collections.length;
    const key = `C${String(id).padStart(7, "0")}`;
    const held = papers.map((n) => this.item(n));
    this.collections.push({
      ...{ id, key, libraryID: 1, name: key, deleted: false, parentID: false },
      getChildItems: () => held,
    } as unknown as Zotero.Collection);
    for (const item of held) item.getCollections = () => [id];
    return `users/7/collections/${key}`;
  }

  /** Papers come into a collection, by the user or by Zotero's own sync. */
  async put(collection: ObjectPath, ...papers: number[]): Promise<void> {
    const { id, getChildItems } = this.collections.find(({ key }) =>
      collection.endsWith(key),
    )!;
    const added = papers.map((n) => this.item(n));
    getChildItems().push(...added);
    for (const item of added) item.getCollections = () => [id];
    await Zotero.Notifier.trigger(
      "add",
      "collection-item",
      added.map((item) => `${id}-${item.id}`) as unknown as number[],
    );
  }

  /** For a moment Zotero has not loaded the items of the library, so that the monitored
   * set is not known. */
  async unknownForAMoment(): Promise<void> {
    const { get } = Zotero.Libraries;
    let load!: () => void;
    let asked = 0;
    const loaded = new Promise<void>((resolve) => (load = resolve));
    const library = {
      libraryID: 1,
      libraryType: "user",
      getDataLoaded: () => false,
      waitForDataLoad: () => {
        asked++;
        return loaded;
      },
    };
    Zotero.Libraries.get = ((id: number) =>
      id === 1 ? library : get.call(Zotero.Libraries, id)) as typeof get;
    try {
      // A notice after which the plugin asks which libraries are loaded.
      await Zotero.Notifier.trigger("modify", "group", [1]);
      await this.clock.pass(1 * SECOND);
      assert.isAbove(asked, 0, "the set is not known");
    } finally {
      Zotero.Libraries.get = get;
      load();
    }
    await this.clock.pass(1 * SECOND);
  }

  /** The user corrects the DOIs of papers. */
  async correct(corrected: Record<number, string>): Promise<void> {
    const items = Object.entries(corrected).map(([n, value]) => {
      const item = this.item(Number(n));
      item.getField = ((name: string) =>
        name === "DOI" ? value : "P") as typeof item.getField;
      return item.id;
    });
    await Zotero.Notifier.trigger("modify", "item", items);
  }

  /** Adds a linked computer. Its checks do not run yet. */
  async computer(name: string, account: Account): Promise<Checker> {
    const station = await Station.create(name, account, this.clock);
    const checker = new Checker(this, name, station);
    this.checkers.push(checker);
    await checker.prepare();
    return checker;
  }

  /** From now on requests to OpenAlex get an answer. After the last computer. */
  openAlex(): void {
    const { request } = Zotero.HTTP;
    this.undo.push(() => (Zotero.HTTP.request = request));
    Zotero.HTTP.request = ((
      ...values: Parameters<typeof request>
    ): Promise<XMLHttpRequest> => {
      const [, address, options] = values;
      const url = decodeURIComponent(String(address));
      if (!url.startsWith("https://api.openalex.org/"))
        return request.apply(Zotero.HTTP, values);
      const { headers, cancellerReceiver } = options as unknown as {
        headers: { Authorization: string };
        cancellerReceiver?(cancel: () => void): void;
      };
      const computer = headers.Authorization.split(" ")[1];
      return new Promise((resolve, reject) => {
        cancellerReceiver?.(() => reject(new Error("The request is ended")));
        const wait = (answer: () => unknown) =>
          this.clock.set(() => {
            // The real error of a connection to a port that nobody holds.
            if (this.down === "offline") return lostConnection().catch(reject);
            const response = this.down ?? answer();
            // Made up, as the answers are: the part of Zotero's error that is read.
            // openalex.test.ts reads the header from the error of a real answer.
            const { retryAfter } = this;
            if (typeof response === "number")
              reject(
                Object.assign(new Error(`HTTP ${response}`), {
                  status: response,
                  xmlhttp: {
                    status: response,
                    getResponseHeader: (name: string) =>
                      response === 429 &&
                      retryAfter !== undefined &&
                      name.toLowerCase() === "retry-after"
                        ? String(retryAfter)
                        : null,
                  },
                }),
              );
            else resolve({ response } as XMLHttpRequest);
          }, LATENCY);
        // The health probe.
        if (url.endsWith("/rate-limit")) {
          wait(() => ({}));
          return;
        }
        const wanted = url.match(/works\/doi:([^?]+)/)?.[1];
        if (wanted) {
          this.lookedUp.push(wanted);
          this.onRequest?.(wanted);
          const work = this.workOf(computer, wanted);
          const id = `https://openalex.org/${work}`;
          wait(() => (work ? { id, title: "P", cited_by_count: 1 } : 404));
          return;
        }
        const cited = url.match(/filter=cites:(W\d+)/)?.[1];
        if (!cited) {
          reject(new Error(`Unexpected request: ${url}`));
          return;
        }
        const asked = { computer, seed: cited, at: this.clock.now() };
        this.asked.push(asked);
        this.onRequest?.(cited);
        void Promise.resolve(this.beforeAnswer?.(asked)).then(() =>
          wait(() => {
            const refused = this.refuses(asked);
            if (typeof refused === "number") return refused;
            const results = this.citations(cited).map((id) => citingWork(id));
            const count = results.length + (refused ? 1 : 0);
            return {
              meta: { count, next_cursor: null },
              results,
            };
          }),
        );
      });
    }) as typeof request;
  }

  /** Who asked for a paper, in order. */
  askedFor(n: number): string[] {
    return this.asked
      .filter((one) => one.seed === seed(n))
      .map(({ computer }) => computer);
  }

  /** Requests beyond the first for each paper. */
  get duplicates(): number {
    return this.asked.length - new Set(this.asked.map((one) => one.seed)).size;
  }

  async leave(): Promise<void> {
    for (const checker of this.checkers) await checker.leave();
    leaveStations();
    for (const undo of this.undo.splice(0).reverse()) undo();
    try {
      await cleanUpSync();
    } finally {
      this.restoreNotifier();
    }
  }
}

/** The rows of papers and collections that are monitored, as a page brings them. */
export function ruled(now: number, ...paths: ObjectPath[]): RecordBatch {
  const monitored = {
    value: true,
    stamp: { sequence: now, writer: LOW_WRITER },
  };
  const rows = (kind: string) =>
    paths
      .filter((path) => path.includes(`/${kind}/`))
      .map((path) => ({ path, monitored }));
  return { collections: rows("collections"), papers: rows("items") };
}

/** Papers `from` to `from + count - 1` as another computer has pushed them: monitored,
 * with their work, one known citation and their last complete check. */
export function checked(
  from: number,
  count: number,
  at: (n: number) => number,
): RecordBatch {
  const numbers = Array.from({ length: count }, (_, i) => from + i);
  return {
    papers: numbers.map((n): PaperRecord => {
      const time = at(n);
      const stamp = { sequence: time, writer: LOW_WRITER };
      return {
        path: paper(n),
        monitored: { value: true, stamp },
        seed: seed(n),
        startedAt: iso(time),
        lastCheck: {
          value: { at: iso(time), totalCount: 1, missing: [] },
          stamp,
        },
        coverage: {
          value: {
            source: "openalex",
            identifier: doi(n),
            status: "supported",
            assessedAt: iso(time),
            seedOpenAlexId: seed(n),
          },
          stamp,
        },
      };
    }),
    relationships: numbers.map((n) => ({
      paper: paper(n),
      work: "W1",
      firstSeen: iso(at(n)),
      alert: false,
    })),
    works: [{ id: "W1" }],
  };
}

export class Checker {
  readonly checks: Checks;
  /** Does not hear of the pushes of others, as a computer that sleeps. */
  deaf = false;

  constructor(
    private readonly world: World,
    readonly name: string,
    readonly station: Station,
  ) {
    const { load } = station.computer as unknown as {
      load: { checks?: Checks };
    };
    if (!load.checks)
      throw new Error(
        "zotero-plugin.config.ts does not give the loads their checks",
      );
    this.checks = load.checks;
  }

  get computer(): Computer {
    return this.station.computer;
  }

  async prepare(): Promise<void> {
    const { computer, checks, world } = this;
    await checks.initializeOpenAlexCredential(
      {
        load: async () => this.name,
        save: async () => {},
        remove: async () => {},
      },
      "",
    );
    checks.clearOpenAlexRequestAdmission();
    checks.invalidateEffectiveMonitoringIndex();
    const before = computer.onPoint;
    computer.onPoint = async (point) => {
      await before?.(point);
      const { name, when, call } = point;
      const answer = call?.answer as { revision?: number } | undefined;
      if (name !== "request.push" || when !== "after" || !answer?.revision)
        return;
      // Made up: Realtime tells every computer, this one too.
      world.clock.set(() => {
        for (const { deaf, station } of world.checkers)
          if (!deaf)
            for (const { handlers } of station.open)
              handlers.changed(answer.revision!);
      }, NOTICE);
    };
  }

  /** Zotero has started: the runtime, the monitored set, the checks and the schedule
   * together, as the plugin starts them. */
  start(delayMs: number): void {
    this.station.start();
    this.coordinate({
      active: () =>
        this.station.automatic && this.computer.sync.status.linked === true,
      beforeChecks: (signal) => this.station.schedule.beforeChecks(signal),
      delayMs,
    });
    this.checks.startMonitoringProjection();
    this.checks.startAutomaticCitationChecks();
  }

  coordinate(coordination: CheckCoordination | undefined): void {
    this.checks.setAutomaticCheckCoordination(coordination);
  }

  /** The time of the paper's last complete check in the store here. */
  async lastCheck(n: number): Promise<number> {
    const row = await this.computer.store.paper(paper(n));
    assert.exists(row?.lastCheck, `${this.name} knows a check of paper ${n}`);
    return Date.parse(row!.lastCheck!.at);
  }

  async leave(): Promise<void> {
    this.station.schedule?.stop();
    this.checks.stopMonitoringProjection();
    const stopping = this.checks.stopAutomaticCitationChecks();
    // A pass ends after its pause between two papers.
    await this.world.clock.pass(1 * SECOND);
    await stopping;
    this.coordinate(undefined);
    this.checks.clearOpenAlexCredentialCache();
    this.checks.clearOpenAlexRequestAdmission();
  }
}

export { MINUTES, REST, SECOND };

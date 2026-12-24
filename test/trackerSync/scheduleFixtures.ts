/**
 * A computer of fixtures.ts with the schedule on its client, for the cases that ask
 * when a cycle runs. The store, the client and the server are real. The time, the
 * settings and the notices come from the test: Realtime cannot run here, so each of its
 * messages is made up.
 */
import { assert } from "chai";
import { createSyncSchedule } from "../../src/modules/trackerStore/syncSchedule";
import type { ObjectPath } from "../../src/modules/trackerStore/contract";
import type { TrackerRuntime } from "../../src/modules/trackerStore/runtimeContract";
import type {
  NoticeHandlers,
  SyncSchedule,
  SyncScheduleEnvironment,
} from "../../src/modules/trackerStore/scheduleContract";
import { Clock } from "../testClock";
import { type Account, Computer, lostConnection } from "./fixtures";

export const SECOND = 1000;
export const MINUTES = 60 * SECOND;
/** A computer that nobody touches asks this long after its last cycle. */
export const REST = 15 * MINUTES;

/** A paper that no other row of these tests names. */
export const own = (n: number): ObjectPath =>
  `users/7/items/Y${String(n).padStart(7, "0")}`;

/** What the account holds of `own`. */
export async function arrived(account: Account): Promise<ObjectPath[]> {
  return ((await account.records()).papers ?? [])
    .map(({ path }) => path)
    .filter((path) => path.startsWith("users/7/items/Y"));
}

interface Notice {
  handlers: NoticeHandlers;
  user: string | undefined;
  open: boolean;
}

/** One cycle or another operation of the client. */
interface Operation {
  at: number;
  /** It asked for the connection, which goes before every request. */
  asked: boolean;
}

const stations = new Set<Station>();

export class Station {
  automatic = true;
  /** Requests find nobody at the other end. */
  offline = false;
  readonly notices: Notice[] = [];
  schedule!: SyncSchedule;
  private readonly settings = new Set<() => void>();
  private operations: Operation[] = [];
  /** The one that is running. */
  private operation?: Operation;
  /** The next one has asked for the connection already: `link` does so at the click,
   * before it waits for its turn (18.1 of the design). */
  private askedAhead = false;
  private underWay = 0;
  private origin = 0;

  private constructor(
    readonly computer: Computer,
    readonly clock: Clock,
    private readonly timers: SyncScheduleEnvironment["timers"],
  ) {}

  /** A computer that is linked and has just started: its client knows nothing yet. */
  static async create(
    name: string,
    account: Account,
    clock = new Clock(),
    timers: SyncScheduleEnvironment["timers"] = clock,
  ): Promise<Station> {
    const computer = await Computer.linked(name, account);
    const station = new Station(computer, clock, timers);
    stations.add(station);
    // Also what the plugin's own modules ask of the runtime.
    const { runtime } = computer as { runtime: { busy?(): unknown } };
    clock.busy.push(() => station.underWay > 0 || !!runtime.busy?.());
    Object.defineProperty(computer.files, "time", {
      get: clock.now,
      // `Computer` moves its time on before each act of the user.
      set: () => {},
    });
    const request = Zotero.HTTP.request;
    station.restore = () => (Zotero.HTTP.request = request);
    Zotero.HTTP.request = ((...values: Parameters<typeof request>) =>
      station.during(request.apply(Zotero.HTTP, values))) as typeof request;
    computer.runtime = station.counted(computer.runtime);
    computer.onPoint = async ({ name: point, when }) => {
      if (point === "connection" && when === "before")
        if (station.operation) station.operation.asked = true;
        else station.askedAhead = true;
      if (station.offline && point.startsWith("request.") && when === "before")
        await lostConnection();
    };
    station.newClient();
    return station;
  }

  private restore = () => {};

  private during<T>(work: T): T {
    this.underWay++;
    void Promise.resolve(work).then(
      () => this.underWay--,
      () => this.underWay--,
    );
    return work;
  }

  /** The runtime, whose work the clock waits for. */
  private counted(runtime: TrackerRuntime): TrackerRuntime {
    return new Proxy(runtime, {
      get: (target, name) => {
        const value: unknown = Reflect.get(target, name, target);
        return typeof value === "function"
          ? (...values: unknown[]) => {
              const answer: unknown = Reflect.apply(value, target, values);
              return answer instanceof Promise ? this.during(answer) : answer;
            }
          : value;
      },
    });
  }

  private newClient(): void {
    this.computer.sync.stop();
    this.computer.newClient();
    [this.operation, this.askedAhead] = [undefined, false];
    this.computer.sync.subscribe(({ running }) => {
      if (!running) this.operation = undefined;
      else if (!this.operation) {
        this.operation = { at: this.clock.now(), asked: this.askedAhead };
        this.askedAhead = false;
        this.operations.push(this.operation);
      }
    });
  }

  environment(): SyncScheduleEnvironment {
    return {
      sync: this.computer.sync,
      changes: (listener) => this.computer.runtime.onLocalChange(listener),
      notices: (handlers) => {
        const notice = { handlers, user: this.computer.user?.id, open: true };
        this.notices.push(notice);
        return { stop: () => void (notice.open = false) };
      },
      settings: {
        automatic: () => this.automatic,
        signedIn: () => this.computer.user !== null,
        subscribe: (listener) => {
          this.settings.add(listener);
          return () => void this.settings.delete(listener);
        },
      },
      timers: this.timers,
      now: this.clock.now,
    };
  }

  /** Zotero has started. Times count from here. */
  start(): void {
    this.schedule = createSyncSchedule(this.environment());
    this.beginCounting();
  }

  /** Zotero has started, the first cycle has run and the notices are connected. */
  async run(): Promise<void> {
    this.start();
    await this.clock.pass(10 * SECOND);
    this.notice.connected();
    await this.clock.settle();
    this.computer.assertWell("the start");
    this.beginCounting();
  }

  beginCounting(): void {
    this.origin = this.clock.now();
    this.operations = [];
  }

  /** When each operation that asked the server, or tried to, began, in seconds. */
  get asked(): number[] {
    return this.operations
      .filter(({ asked }) => asked)
      .map(({ at }) => (at - this.origin) / SECOND);
  }

  /** The notices that are open, as the test gives them. */
  get notice(): NoticeHandlers {
    const open = this.open;
    assert.lengthOf(open, 1, "one subscription is open");
    return open[0].handlers;
  }

  get open(): Notice[] {
    return this.notices.filter(({ open }) => open);
  }

  /** Tells of a change of `automatic` or of the user. */
  async told(change: () => void): Promise<void> {
    change();
    for (const listener of [...this.settings]) listener();
    await this.clock.settle();
  }

  /** The user monitors `own(n)`. No time goes by. */
  async click(n: number): Promise<void> {
    await this.computer.write({ papers: [{ path: own(n), monitored: true }] });
  }

  /** Zotero starts again: a new client and a new schedule on the same store. */
  startAgain(): void {
    this.newClient();
    this.start();
  }

  leave(): void {
    this.schedule?.stop();
    this.restore();
    stations.delete(this);
  }
}

/** Ends the schedules before `cleanUpSync` ends their computers; the last station
 * goes first, because each wraps the requests of the one before. */
export function leaveStations(): void {
  for (const station of [...stations].reverse()) station.leave();
}

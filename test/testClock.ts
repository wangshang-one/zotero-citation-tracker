/**
 * Time that the test gives. A case never waits for a long time: `pass` jumps from one
 * timer to the next and lets the real work that it began (store, server) end first.
 */
import { assert } from "chai";

const { setTimeout, clearTimeout, Date } = globalThis;
const real = {
  setTimeout: setTimeout.bind(globalThis),
  clearTimeout: clearTimeout.bind(globalThis),
  now: () => Date.now(),
};
/** Waits in real time, also while the clock is installed. */
export const realDelay = (ms: number) =>
  new Promise<void>((resolve) => void real.setTimeout(resolve, ms));

/** The largest delay that a timer holds. A larger one wraps around. */
export const LONGEST_TIMER_MS = 2 ** 31 - 1;
/** More timers than this at the same moment are a loop without a pause. */
const AT_ONCE = 200;
/** Longer than any real step of a case takes. */
const PATIENCE_MS = 30_000;
/** Several looks one after the other: between two of its steps the work gives up the
 * main thread. */
const QUIET_LOOKS = 4;

interface Timer {
  at: number;
  action: () => void;
}

export class Clock {
  /** The tokens of the test's server hold for an hour of the real time. */
  time = real.now();
  /** Real work is under way. */
  readonly busy: (() => boolean)[] = [];
  /** The longest delay that the installed `setTimeout` was asked for. */
  longest = 0;
  private readonly timers = new Map<number, Timer>();
  /** Below zero, so that no real timer is ended by mistake. */
  private next = -1;

  readonly now = (): number => this.time;

  readonly set = (action: () => void, ms = 0): number => {
    const handle = this.next--;
    this.timers.set(handle, { at: this.time + Math.max(0, ms), action });
    return handle;
  };

  readonly clear = (handle: unknown): void => {
    this.timers.delete(handle as number);
  };

  /** In how many milliseconds each timer is due, the nearest first. */
  get waiting(): number[] {
    return [...this.timers.values()]
      .map(({ at }) => at - this.time)
      .sort((a, b) => a - b);
  }

  /** Until all real work has ended. */
  async settle(): Promise<void> {
    const end = real.now() + PATIENCE_MS;
    for (let quiet = 0; quiet < QUIET_LOOKS;) {
      await realDelay(5);
      quiet = this.busy.some((busy) => busy()) ? 0 : quiet + 1;
      if (real.now() > end) assert.fail("The real work does not end");
    }
  }

  /** `ms` go by, and every timer runs at its own time. With an expected
   * outcome, late real work can still arm timers within that same interval. */
  async pass(ms: number, reached?: () => boolean): Promise<void> {
    const deadline = real.now() + PATIENCE_MS;
    await this.settle();
    const end = this.time + ms;
    let atOnce = 0;
    for (;;) {
      const due = [...this.timers].filter(([, { at }]) => at <= end);
      if (!due.length) {
        if (!reached || reached()) break;
        if (real.now() >= deadline)
          assert.fail(
            "The expected work did not happen within the clock interval",
          );
        // Keep the clock at the last timer while real work finishes and
        // possibly schedules the next one. The simulated deadline is fixed.
        await realDelay(5);
        continue;
      }
      const [handle, { at, action }] = due.reduce((first, other) =>
        other[1].at < first[1].at ? other : first,
      );
      this.timers.delete(handle);
      atOnce = at > this.time ? 0 : atOnce + 1;
      if (atOnce > AT_ONCE) assert.fail("Timers follow without a pause");
      this.time = Math.max(this.time, at);
      action();
      await this.settle();
    }
    this.time = end;
  }

  /** The computer sleeps: the time has gone by, and then all timers that are due by
   * now run at once, before the work of any of them has ended. */
  async sleep(ms: number): Promise<void> {
    await this.settle();
    this.time += ms;
    const due = [...this.timers]
      .filter(([, { at }]) => at <= this.time)
      .sort(([, a], [, b]) => a.at - b.at);
    for (const [handle, { action }] of due)
      if (this.timers.delete(handle)) action();
    await this.pass(0);
  }

  /** Puts itself in the place of the global timers from `from` milliseconds up, and
   * of the present time of `Date`, for code that takes neither from outside. */
  install(from: number): void {
    // `| 0` as the platform does: what is longer than the longest is due at once.
    const set = (action: () => void, ms = 0) => {
      this.longest = Math.max(this.longest, ms);
      return ms >= from
        ? this.set(action, ms | 0)
        : real.setTimeout(action, ms);
    };
    const clear = (handle?: number) =>
      typeof handle === "number" && handle < 0
        ? this.clear(handle)
        : real.clearTimeout(handle);
    const { now } = this;
    Object.assign(globalThis, {
      setTimeout: set,
      clearTimeout: clear,
      Date: new Proxy(Date, {
        construct: (target, values: [number]) =>
          values.length ? new target(...values) : new target(now()),
        get: (target, name) =>
          name === "now" ? now : (Reflect.get(target, name) as unknown),
      }),
    });
  }

  restore(): void {
    this.timers.clear();
    Object.assign(globalThis, { setTimeout, clearTimeout, Date });
  }
}

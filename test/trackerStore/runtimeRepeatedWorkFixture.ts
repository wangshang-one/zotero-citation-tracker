import { assert } from "chai";
import { deferredStateTaskHost } from "../../src/modules/deferredStateTask";

/** Drive the real retry actions without waiting for their wall-clock delays. */
export function controlStateTasks() {
  const { setTimeout, clearTimeout } = deferredStateTaskHost;
  const timers = new Map<
    ReturnType<typeof setTimeout>,
    { callback: () => void; delay: number }
  >();
  let serial = 0;
  deferredStateTaskHost.setTimeout = (callback, delay) => {
    const handle = ++serial as unknown as ReturnType<typeof setTimeout>;
    timers.set(handle, { callback, delay });
    return handle;
  };
  deferredStateTaskHost.clearTimeout = (handle) => {
    timers.delete(handle);
  };
  const pending = (immediateOnly = false) =>
    [...timers.values()].some(({ delay }) => !immediateOnly || delay === 0);
  const next = async (immediateOnly = false) => {
    const due = [...timers].sort(([, a], [, b]) => a.delay - b.delay)[0];
    if (!due || (immediateOnly && due[1].delay > 0)) return false;
    const [handle, { callback }] = due;
    timers.delete(handle);
    callback();
    await Promise.resolve();
    return true;
  };
  return {
    next,
    pending,
    async drain(immediateOnly = false) {
      for (let count = 0; await next(immediateOnly); count++)
        assert.isBelow(count, 32, "deferred reconciliation reaches idle");
    },
    restore() {
      deferredStateTaskHost.setTimeout = setTimeout;
      deferredStateTaskHost.clearTimeout = clearTimeout;
    },
  };
}

/** Keep synthetic Zotero events within observers registered by this test. */
export function fixtureNotifier(
  requested?: (...args: Parameters<typeof Zotero.Notifier.trigger>) => void,
) {
  const notifier = Zotero.Notifier;
  const { registerObserver, unregisterObserver, trigger } = notifier;
  const observers = new Map<string, Parameters<typeof registerObserver>>();
  let serial = 0;
  notifier.registerObserver = (...args) => {
    const id = "repeated-work-fixture-" + ++serial;
    observers.set(id, args);
    return id;
  };
  notifier.unregisterObserver = (id) => {
    observers.delete(id);
  };
  notifier.trigger = async (...args) => {
    requested?.(...args);
    const [event, type, ids, extraData] = args;
    for (const [observer, types] of [...observers.values()])
      if (!types || types.includes(type))
        await observer.notify(
          event,
          type,
          Array.isArray(ids) ? ids : [ids],
          extraData ?? {},
        );
  };
  return () => {
    notifier.registerObserver = registerObserver;
    notifier.unregisterObserver = unregisterObserver;
    notifier.trigger = trigger;
  };
}

import { createZoteroAbortController } from "../zoteroRuntime";
import { PaperStoreStopped, type PaperStore } from "./contract";
import { openPaperStore } from "./openPaperStore";
import {
  PaperServiceStopped,
  type CreatePaperPart,
  type PaperPartState,
  type PaperService,
} from "./serviceContract";
import { withinLimit } from "./withinLimit";

type Running = Extract<PaperPartState, { state: "running" }>;

/** The part from one switching on to the next switching off. */
interface Life {
  state: Exclude<PaperPartState, { state: "off" }>;
  store: PaperStore | null;
  service: PaperService | null;
  /** The setting under which `service` was started. */
  port: number | null;
  /** The port that the settings asked for last, or null for no service. */
  wish: number | null;
  /** The start of a service that is under way. */
  start: { port: number; abort: AbortController } | null;
  /** Calls of `apply` that have not ended. */
  starts: number;
}

export const createPaperPart: CreatePaperPart = (parts) => {
  const { environment, settings } = parts;
  /** null: the part is off. What another life still brings is closed and never shown. */
  let life: Life | null = null;
  /** Settles when everything that was asked for so far is done or closed again. */
  let last: Promise<unknown> = Promise.resolve();
  let over = false;
  /** The new opening that `reopen` asked for and that has not ended. */
  let reopening: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  function tell(): void {
    for (const listener of [...listeners])
      try {
        listener();
      } catch {
        // The part does not depend on who watches.
      }
  }
  /** A new state of a life, told only as long as the life is the present one. */
  function show(mine: Life, state: Life["state"]): void {
    mine.state = state;
    if (life === mine) tell();
  }
  function showService(mine: Life, service: Running["service"]): void {
    const running = mine.state as Running;
    if (service.state === "off" && running.service.state === "off") return;
    running.service = service;
    if (life === mine) tell();
  }

  function begin(): Life {
    return {
      state: { state: "starting" },
      store: null,
      service: null,
      port: null,
      wish: null,
      start: null,
      starts: 0,
    };
  }

  /** The port of the service, or null for none; "unreadable": a setting cannot be read. */
  function wanted(): number | null | "off" | "unreadable" {
    try {
      if (!settings.enabled()) return "off";
      return settings.service() ? settings.port() : null;
    } catch {
      return "unreadable";
    }
  }

  /** Brings a life to its wish, unless it has ended meanwhile. */
  async function bring(mine: Life): Promise<void> {
    if (life !== mine) return;
    if (!mine.store) {
      if (mine.state.state !== "starting") show(mine, { state: "starting" });
      let store: PaperStore;
      try {
        store = await openPaperStore(environment);
      } catch (error) {
        show(mine, {
          state: "stopped",
          reason:
            error instanceof PaperStoreStopped ? error.reason : "no-access",
        });
        return;
      }
      if (life !== mine) return closeStore(store);
      mine.store = store;
      show(mine, {
        state: "running",
        store,
        notices: store.notices,
        service: { state: "off" },
      });
    }
    const running = mine.state as Running;
    const port = mine.wish;
    if (mine.service) {
      if (port === mine.port) return;
      const { service } = mine;
      mine.service = null;
      showService(mine, { state: "off" });
      await closeService(service);
      // Another wish that came meanwhile has a turn of its own.
      if (mine.wish !== port) return;
    } else showService(mine, { state: "off" });
    if (port === null || life !== mine) return;
    const abort = createZoteroAbortController();
    mine.start = { port, abort };
    try {
      const { keys, library, pictures, text } = parts;
      const { store } = running;
      const service = await parts.startService(
        {
          port,
          keys,
          library,
          text,
          pictures,
          readings: (client) => store.readings(client),
          note: (line) =>
            Zotero.debug(`Zotero Craft, papers: ${JSON.stringify(line)}`),
        },
        abort.signal,
      );
      if (abort.signal.aborted) return closeService(service);
      mine.service = service;
      mine.port = port;
      showService(mine, { state: "running", port: service.port });
    } catch (error) {
      if (!abort.signal.aborted)
        showService(mine, {
          state: "stopped",
          reason:
            error instanceof PaperServiceStopped ? error.reason : "failed",
        });
    } finally {
      mine.start = null;
    }
  }

  /** Ends the present life; `next` takes its place in the same moment. */
  function end(next: Life | null = null): Promise<void> {
    if (!life) return Promise.resolve();
    const { service, start, starts, store } = life;
    life = next;
    start?.abort.abort();
    const closed = (async () => {
      if (service) await closeService(service);
      if (store) await closeStore(store);
    })();
    last = Promise.all([last, closed]);
    tell();
    return starts ? Promise.resolve() : closed;
  }

  function bringInTurn(mine: Life): Promise<void> {
    mine.starts++;
    const turn = last.then(async () => {
      try {
        await bring(mine);
      } finally {
        mine.starts--;
      }
    });
    last = turn;
    return turn;
  }

  async function reopen(): Promise<void> {
    if (over) return;
    const wish = wanted();
    if (wish === "off") return end();
    const before = life;
    // A setting that cannot be read leaves what was wanted before.
    if (wish === "unreadable" && !before) return;
    const mine = begin();
    mine.wish = wish === "unreadable" ? before!.wish : wish;
    if (before) void end(mine);
    else {
      life = mine;
      tell();
    }
    await bringInTurn(mine);
  }

  return {
    state: () => life?.state ?? { state: "off" },
    apply() {
      if (over) return Promise.resolve();
      const port = wanted();
      if (port === "unreadable") return Promise.resolve();
      if (port === "off") return end();
      if (!life) {
        life = begin();
        tell();
      }
      const mine = life;
      mine.wish = port;
      if (mine.start && mine.start.port !== port) {
        mine.start.abort.abort();
        // Like the end of the whole part, switching off waits for no start.
        if (port === null) return Promise.resolve();
      }
      return bringInTurn(mine);
    },
    reopen: () =>
      (reopening ??= reopen()
        .catch(() => {})
        .finally(() => {
          reopening = null;
        })),
    watch(listener) {
      const own = () => listener();
      listeners.add(own);
      return () => void listeners.delete(own);
    },
    close() {
      over = true;
      void end();
      return withinLimit(last, 5000);
    },
  };
};

async function closeService(service: PaperService): Promise<void> {
  while ((await service.close()) === "given-up");
}
/** A store that has failed can fail in closing too; nothing of it is held then. */
const closeStore = (store: PaperStore) => store.close().catch(() => {});

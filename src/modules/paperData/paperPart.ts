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
      mine.state = { state: "starting" };
      let store: PaperStore;
      try {
        store = await openPaperStore(environment);
      } catch (error) {
        mine.state = {
          state: "stopped",
          reason:
            error instanceof PaperStoreStopped ? error.reason : "no-access",
        };
        return;
      }
      if (life !== mine) return closeStore(store);
      mine.store = store;
      mine.state = {
        state: "running",
        store,
        notices: store.notices,
        service: { state: "off" },
      };
    }
    const running = mine.state as Running;
    const port = mine.wish;
    if (mine.service) {
      if (port === mine.port) return;
      const { service } = mine;
      mine.service = null;
      running.service = { state: "off" };
      await closeService(service);
      // Another wish that came meanwhile has a turn of its own.
      if (mine.wish !== port) return;
    } else running.service = { state: "off" };
    if (port === null || life !== mine) return;
    const abort = createZoteroAbortController();
    mine.start = { port, abort };
    try {
      const { keys, library, text } = parts;
      const { store } = running;
      const service = await parts.startService(
        {
          port,
          keys,
          library,
          text,
          readings: (client) => store.readings(client),
          note: (line) =>
            Zotero.debug(`Zotero Craft, papers: ${JSON.stringify(line)}`),
        },
        abort.signal,
      );
      if (abort.signal.aborted) return closeService(service);
      mine.service = service;
      mine.port = port;
      running.service = { state: "running", port: service.port };
    } catch (error) {
      if (!abort.signal.aborted)
        running.service = {
          state: "stopped",
          reason:
            error instanceof PaperServiceStopped ? error.reason : "failed",
        };
    } finally {
      mine.start = null;
    }
  }

  function switchOff(): Promise<void> {
    if (!life) return Promise.resolve();
    const { service, start, starts, store } = life;
    life = null;
    start?.abort.abort();
    const closed = (async () => {
      if (service) await closeService(service);
      if (store) await closeStore(store);
    })();
    last = Promise.all([last, closed]);
    return starts ? Promise.resolve() : closed;
  }

  return {
    state: () => life?.state ?? { state: "off" },
    apply() {
      if (over) return Promise.resolve();
      const port = wanted();
      if (port === "unreadable") return Promise.resolve();
      if (port === "off") return switchOff();
      const mine = (life ??= begin());
      mine.wish = port;
      if (mine.start && mine.start.port !== port) {
        mine.start.abort.abort();
        // Like the end of the whole part, switching off waits for no start.
        if (port === null) return Promise.resolve();
      }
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
    },
    close() {
      over = true;
      void switchOff();
      return withinLimit(last, 5000);
    },
  };
};

async function closeService(service: PaperService): Promise<void> {
  while ((await service.close()) === "given-up");
}
/** A store that has failed can fail in closing too; nothing of it is held then. */
const closeStore = (store: PaperStore) => store.close().catch(() => {});

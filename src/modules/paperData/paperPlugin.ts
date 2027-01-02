import { config } from "../../../package.json";
import { getPref, setPref } from "../../utils/prefs";
import { createDataDesk } from "./dataDesk";
import { defaultPaperEnvironment } from "./paperEnvironment";
import { createPaperKeys } from "./paperKeys";
import { createPaperPart } from "./paperPart";
import { startPaperService } from "./paperService";
import type {
  PaperPart,
  Papers,
  StartPapers,
  StopPapers,
} from "./serviceContract";
import type { DataDesk } from "./viewContract";
import { zoteroDesk, zoteroSources } from "./zoteroDesk";
import { zoteroPapers } from "./zoteroPapers";
import { zoteroPictures } from "./zoteroPictures";
import { zoteroText } from "./zoteroText";

/** What Zotero waits for at one step of its quitting. */
export interface QuitStep {
  addBlocker(name: string, close: () => Promise<void>): void;
  removeBlocker(close: () => Promise<void>): void;
}
const { AsyncShutdown } = ChromeUtils.importESModule(
  "resource://gre/modules/AsyncShutdown.sys.mjs",
) as unknown as { AsyncShutdown: { appShutdownConfirmed: QuitStep } };
/**
 * Zotero does not call the plugin when it quits. Later it takes the network down, after which
 * a server never hears that it has stopped, then waits for every open database, and is ended
 * by force after a minute. So the part is closed at the first step that is sure. Tests put a
 * step of their own here.
 */
export const quitting = { step: AsyncShutdown.appShutdownConfirmed };

let part: PaperPart | null = null;
let desk: ReturnType<typeof ownDesk> | null = null;
let stopWatchingPart: (() => void) | undefined;
/** Takes back what the present start has asked of Zotero. */
let forgetQuitting: (() => void) | undefined;
const observers: symbol[] = [];
const deskListeners = new Set<() => void>();

export const papers: Papers = () => part;
export const paperDesk = (): DataDesk | null => desk?.data ?? null;

export function watchPaperDesk(listener: () => void): () => void {
  const watch = () => listener();
  deskListeners.add(watch);
  return () => {
    deskListeners.delete(watch);
  };
}

function tellDeskChanged() {
  for (const listener of [...deskListeners]) {
    if (!deskListeners.has(listener)) continue;
    try {
      listener();
    } catch {
      Zotero.logError(
        new Error("A data window could not follow the paper desk"),
      );
    }
  }
}

export function paperKeys() {
  return createPaperKeys({
    read: () => getPref("paperData.keys"),
    write: (keys) => void setPref("paperData.keys", keys),
  });
}

function reportStartError() {
  // Its words can hold a path.
  Zotero.logError(new Error("The data of papers could not be started"));
}

function clearDesk() {
  const retired = desk;
  desk = null;
  if (retired) {
    try {
      retired.end();
    } finally {
      tellDeskChanged();
    }
  }
}

function ownDesk(started: PaperPart) {
  let active = true;
  let changed: (() => void) | undefined;
  const tell = () => changed?.();
  const data = createDataDesk({
    part: {
      state: () => (active ? started.state() : { state: "off" }),
      apply: () => started.apply(),
      close: () => started.close(),
      reopen: () => (active ? started.reopen() : Promise.resolve()),
      watch(listener) {
        changed = listener;
        return () => {
          changed = undefined;
        };
      },
    },
    library: zoteroPapers(),
    text: zoteroText(),
    ...zoteroDesk(),
    watch: zoteroSources().watch,
    fromInventory: true,
  });
  return {
    data,
    tell,
    end() {
      active = false;
      tell();
      changed = undefined;
    },
  };
}

export const startPapers: StartPapers = (make = productionPart) => {
  if (part) return;
  try {
    const started = make();
    const { step } = quitting;
    // Until it is closed, also after an end that gave up: later Zotero would wait in vain.
    const close = async () => {
      await stopPapers();
      while ((await started.close()) === "given-up");
    };
    step.addBlocker("Zotero Craft papers", close);
    forgetQuitting = () => step.removeBlocker(close);
    part = started;
    const syncDesk = () => {
      try {
        if (part !== started) return;
        if (started.state().state === "off") clearDesk();
        else if (desk) desk.tell();
        else {
          desk = ownDesk(started);
          tellDeskChanged();
        }
      } catch {
        reportStartError();
      }
    };
    stopWatchingPart = started.watch(syncDesk);
    syncDesk();
    const apply = () => {
      if (part !== started) return;
      try {
        void started.apply().catch(reportStartError);
      } catch {
        reportStartError();
      }
    };
    for (const name of ["enabled", "service", "port"])
      observers.push(
        Zotero.Prefs.registerObserver(
          `${config.prefsPrefix}.paperData.${name}`,
          apply,
          true,
        ),
      );
    apply();
  } catch {
    reportStartError();
    void stopPapers();
  }
};

export const stopPapers: StopPapers = async () => {
  const stopped = part;
  part = null;
  const unwatch = stopWatchingPart;
  stopWatchingPart = undefined;
  const forget = forgetQuitting;
  forgetQuitting = undefined;
  for (const end of [clearDesk, unwatch])
    try {
      end?.();
    } catch {
      Zotero.logError(new Error("The data of papers could not stop watching"));
    }
  for (const observer of observers.splice(0))
    try {
      Zotero.Prefs.unregisterObserver(observer);
    } catch {
      Zotero.logError(new Error("A setting of the papers is still watched"));
    }
  try {
    if ((await stopped?.close()) === "given-up")
      Zotero.logError(new Error("The data of papers did not close in time"));
    else forget?.();
  } catch {
    Zotero.logError(new Error("The data of papers could not be closed"));
  }
};

function productionPart(): PaperPart {
  return createPaperPart({
    environment: defaultPaperEnvironment(),
    settings: {
      enabled: () => getPref("paperData.enabled"),
      service: () => getPref("paperData.service"),
      port: () => getPref("paperData.port"),
    },
    keys: paperKeys(),
    library: zoteroPapers(),
    text: zoteroText(),
    pictures: zoteroPictures(),
    startService: startPaperService,
  });
}

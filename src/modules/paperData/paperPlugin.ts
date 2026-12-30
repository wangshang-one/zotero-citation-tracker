import { config } from "../../../package.json";
import { getPref, setPref } from "../../utils/prefs";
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
import { zoteroPapers } from "./zoteroPapers";
import { zoteroText } from "./zoteroText";

let part: PaperPart | null = null;
let observers: symbol[] = [];

export const papers: Papers = () => part;

export const startPapers: StartPapers = (make = productionPart) => {
  if (part) return;
  try {
    const started = make();
    part = started;
    observers = ["enabled", "service", "port"].map((name) =>
      Zotero.Prefs.registerObserver(
        `${config.prefsPrefix}.paperData.${name}`,
        () => void started.apply(),
        true,
      ),
    );
    void started.apply();
  } catch {
    // Its words can hold a path.
    Zotero.logError(new Error("The data of papers could not be started"));
  }
};

export const stopPapers: StopPapers = async () => {
  const stopped = part;
  part = null;
  for (const observer of observers.splice(0))
    try {
      Zotero.Prefs.unregisterObserver(observer);
    } catch {
      Zotero.logError(new Error("A setting of the papers is still watched"));
    }
  if ((await stopped?.close()) === "given-up")
    Zotero.logError(new Error("The data of papers did not close in time"));
};

function productionPart(): PaperPart {
  return createPaperPart({
    environment: defaultPaperEnvironment(),
    settings: {
      enabled: () => getPref("paperData.enabled"),
      service: () => getPref("paperData.service"),
      port: () => getPref("paperData.port"),
    },
    keys: createPaperKeys({
      read: () => getPref("paperData.keys"),
      write: (keys) => void setPref("paperData.keys", keys),
    }),
    library: zoteroPapers(),
    text: zoteroText(),
    startService: startPaperService,
  });
}

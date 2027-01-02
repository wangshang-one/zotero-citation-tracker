import { config } from "../../../package.json";
import {
  PICTURE_BYTES,
  PICTURE_SIDE,
  PICTURE_SQUARES,
  PICTURE_TIME,
  type Drawn,
  type PagePicture,
  type ZoteroPictures,
} from "./serviceContract";
import { loadPaperItems, pdfAt } from "./zoteroPapers";

/** What `pageWorker.mjs` answers. */
type Answer =
  | { failed: "file" | "page" }
  | { failed: "no-such-page"; count: number }
  | (Omit<PagePicture, "md5" | "bytes"> & { bytes: ArrayBuffer });
interface PageWorker {
  onmessage: ((event: { data: { drawn?: Answer } }) => void) | null;
  onerror: ((event: Event) => void) | null;
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
  terminate(): void;
}
/** Zotero gives it to a plugin; only it may load what belongs to Zotero. */
declare const ChromeWorker: new (
  script: string,
  options: { type: "module" },
) => PageWorker;

/** The calls from one `stop` to the next. */
interface Stretch {
  over: boolean;
  /** Never settles before `stop`. */
  stopped: Promise<never>;
  stop(): void;
  /** Settles when the turn of the last call has ended. */
  last: Promise<unknown>;
}

function stretch(): Stretch {
  let reject!: (reason: Error) => void;
  const stopped = new Promise<never>((_, refuse) => (reject = refuse));
  stopped.catch(() => {});
  const mine: Stretch = {
    over: false,
    stopped,
    stop() {
      mine.over = true;
      reject(new Error("The drawing was stopped"));
    },
    last: Promise.resolve(),
  };
  return mine;
}

/** `PAPER_READING_DESIGN.md`, V2, V3 and V6. */
export const zoteroPictures: ZoteroPictures = ({
  limit = PICTURE_TIME,
  script = `chrome://${config.addonRef}/content/pageWorker.mjs`,
} = {}) => {
  let present = stretch();
  return {
    draw(paper, key, page) {
      const mine = present;
      const turn = mine.last.then(() => {
        if (mine.over) return mine.stopped;
        return oneTurn(paper, key, page, mine);
      });
      // Without its result, which would keep a picture.
      mine.last = turn.then(
        () => {},
        () => {},
      );
      return Promise.race([turn, mine.stopped]);
    },
    stop() {
      present.stop();
      present = stretch();
    },
  };

  async function oneTurn(
    paper: string,
    key: string,
    page: number,
    mine: Stretch,
  ): Promise<Drawn | null> {
    let ended = false;
    let md5: string | undefined;
    let worker: PageWorker | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<Drawn>((resolve, reject) => {
      timer = setTimeout(
        () =>
          md5 === undefined
            ? reject(new Error("The file was not read in time"))
            : resolve({ md5, failed: "page" }),
        limit,
      );
    });
    async function drawn(): Promise<Drawn | null> {
      const bytes = await bytesOf(paper, key);
      // A stop may have come in the same moment as the bytes; `ended` is set a little later.
      if (!bytes || ended || mine.over) return null;
      const name = (md5 = md5Of(bytes));
      const answer = await new Promise<Answer>((resolve, reject) => {
        worker = new ChromeWorker(script, { type: "module" });
        // pdf.js sends words of its own over the same channel.
        worker.onmessage = ({ data }) => data.drawn && resolve(data.drawn);
        worker.onerror = (event) => {
          // Its words can be of the paper, so they do not go on to the console.
          event.preventDefault();
          reject(new Error("The page could not be drawn"));
        };
        worker.postMessage(
          {
            asked: {
              bytes,
              page,
              limits: {
                side: PICTURE_SIDE,
                squares: PICTURE_SQUARES,
                bytes: PICTURE_BYTES,
              },
            },
          },
          [bytes.buffer as ArrayBuffer],
        );
      });
      return "failed" in answer
        ? { ...answer, md5: name }
        : { ...answer, md5: name, bytes: new Uint8Array(answer.bytes) };
    }
    try {
      return await Promise.race([drawn(), late, mine.stopped]);
    } finally {
      ended = true;
      clearTimeout(timer);
      worker?.terminate();
    }
  }
};

/** null: no such PDF of this paper, or no file. */
async function bytesOf(paper: string, key: string): Promise<Uint8Array | null> {
  if (!(await loadPaperItems(paper))) return null;
  const path = await pdfAt(paper, key)?.getFilePathAsync();
  if (!path) return null;
  try {
    return await IOUtils.read(path);
  } catch (error) {
    if (DOMException.isInstance(error) && error.name === "NotFoundError")
      return null;
    throw error;
  }
}

function md5Of(bytes: Uint8Array): string {
  const hash = Cc["@mozilla.org/security/hash;1"].createInstance(
    Ci.nsICryptoHash,
  );
  hash.initWithString("md5");
  hash.update(bytes as unknown as number[], bytes.length);
  return Array.from(hash.finish(false), (char) =>
    char.charCodeAt(0).toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * The contract of the data of papers, package 2: the service for the AI and the start of
 * the part. `doc/design/PAPER_DATA_DESIGN.md` owns the reasons (decisions 16 and 20 to 25).
 *
 * Entry points, each in its own module beside this one:
 * - `startPaperService(parts)` in `paperService.ts`
 * - `createPaperKeys(storage)` in `paperKeys.ts`
 * - `zoteroPapers()` in `zoteroPapers.ts`, `zoteroText()` in `zoteroText.ts` and
 *   `zoteroPictures(options?)` in `zoteroPictures.ts`: the only ways of the service to Zotero
 * - `createPaperPart(parts)` in `paperPart.ts`
 * - `startPapers`, `stopPapers` and `papers` in `paperPlugin.ts`
 */
import type {
  PaperLooks,
  FieldBody,
  ObjectId,
  PaperEnvironment,
  PaperNotices,
  PaperPath,
  PaperStopReason,
  PaperStore,
  PdfFile,
  ReadingPort,
  ReadRule,
  Snapshot,
  Source,
  TextBlock,
} from "./contract";

/* ----------------------------------------------------------------- keys --- */

/** A text that stays on this computer: a setting of Zotero, which it does not synchronize. */
export interface KeyStorage {
  read(): string;
  write(text: string): void;
}
/** The keys themselves are kept nowhere, only the name of each client and the SHA-256 of its key alone. */
export interface PaperKeys {
  clients(): string[];
  /**
   * 32 random bytes as base64url, told this once. The name of a client: 1 to
   * `LABEL_LENGTH` characters, none twice, otherwise `PaperInputError`. A client that gets
   * a key again under the name of an earlier one is that client.
   */
  create(client: string): Promise<string>;
  /** Holds from the return on, also for a request under way. */
  revoke(client: string): void;
  /** The client that has this key now. Answers at once, so that nothing comes between it and what follows. */
  clientOf(key: string): string | null;
}
/** Storage that cannot be understood: no client, and `create` starts anew. */
export type CreatePaperKeys = (storage: KeyStorage) => PaperKeys;

/* --------------------------------------------------------- ways to Zotero --- */

export interface ZoteroPaper {
  kind: string | null;
  snapshot: Snapshot;
  authors: string[];
  /** Its PDFs now, excluding the trash. `name` is the title that Zotero shows. */
  pdfs: { key: string; name: string; added: string }[];
  /** Other regular items of the same library, not in the trash, with the same normalized DOI. */
  sameDoi: PaperPath[];
}
/** Changes nothing and asks no network. */
export interface PaperLibrary {
  /** null: no regular item at this path, or in the trash. */
  paper(path: PaperPath): Promise<ZoteroPaper | null>;
  /**
   * At once, from what Zotero holds in memory: the item is there and not in the trash, and
   * so are these PDFs of it.
   */
  still(path: PaperPath, pdfs: string[], rule?: ReadRule): boolean;
  /** Includes linked papers and predecessors. With `only`, inspect those papers and their ancestors. */
  look: PaperLooks;
}

export interface PaperText {
  /**
   * MD5 of the file as it is now, from its bytes each time; null: no such PDF of this paper,
   * or no file. Zotero takes a file with the same size and time as unchanged, so the service
   * asks for the MD5 again after a text was read.
   */
  md5(paper: PaperPath, key: string): Promise<string | null>;
  /**
   * The text of every page with the MD5 of the file it was made from, never of an older one
   * from a cache. null: Zotero cannot read it. A page that is null could not be read; a
   * scanned page has no blocks.
   */
  read(
    paper: PaperPath,
    key: string,
  ): Promise<{
    md5: string;
    pages: ({ label: string | null; blocks: TextBlock[] } | null)[];
  } | null>;
}

/**
 * One page as Zotero's reader shows it, without the annotations in the file
 * (`PAPER_READING_DESIGN.md`, V1 to V7). `md5` is that of the bytes that were drawn.
 */
export interface PagePicture {
  md5: string;
  /** Pages of the whole PDF. */
  count: number;
  width: number;
  height: number;
  /** JPEG when the PNG is larger than `PICTURE_BYTES`. */
  type: "image/png" | "image/jpeg";
  bytes: Uint8Array;
}
export type Drawn =
  | PagePicture
  /** The file cannot be opened as a PDF. */
  | { md5: string; failed: "file" }
  | { md5: string; failed: "no-such-page"; count: number }
  /** The page cannot be drawn, may lack a part, took too long or is too large. */
  | { md5: string; failed: "page" };
export interface PaperPictures {
  /**
   * Of the PDF as it is now, from bytes that are read once, when its turn comes; one after
   * the other. `page` from 1. null: no such PDF of this paper, or no file. Rejects when the
   * program for drawing cannot start or breaks, when the time ended before the file was read, and when
   * `stop` was called.
   */
  draw(paper: PaperPath, key: string, page: number): Promise<Drawn | null>;
  /** Ends the drawing at once; each call under way or waiting rejects. Later calls work. */
  stop(): void;
}
export type ZoteroPictures = (options?: {
  /** Milliseconds for one page from its turn on, the reading of its file included. */
  limit?: number;
  /** The address of the module that draws, for tests of one that hangs or cannot start. */
  script?: string;
}) => PaperPictures;

/* ----------------------------------------------------------- the service --- */

export const SERVICE_PORT = 23127;
export const SERVICE_PATH = "/mcp";
export const MCP_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const REQUEST_BYTES = 256 * 1024;
export const PAGES_AT_ONCE = 20;
/** The longest side of a picture, and the squares of 28 pixels, each side rounded up: what Claude takes as it is. */
export const PICTURE_SIDE = 2576;
export const PICTURE_SQUARES = 4784;
/** The largest picture, as PNG and as JPEG. */
export const PICTURE_BYTES = 4 * 1024 * 1024;
export const PICTURE_TIME = 30_000;

export interface PaperServiceParts {
  /** 0: any that is free, for tests. */
  port: number;
  keys: PaperKeys;
  readings(client: string): ReadingPort;
  library: PaperLibrary;
  text: PaperText;
  /** The service calls its `stop` at the close. */
  pictures: PaperPictures;
  /**
   * One for each request with a valid key that Gecko hands over (it refuses some with a wrong
   * host itself). Never a key, a title or a text.
   */
  note(line: {
    at: string;
    client: string;
    /** The tool, otherwise the method of MCP; "unknown" for any other word. */
    what: string;
    outcome: "answered" | "refused" | "failed" | "taken-back";
  }): void;
}
export interface PaperService {
  readonly port: number;
  /**
   * From the call on no request is taken and none under way answers with content (503).
   * "closed": the port is free. "given-up": it was not after `limit` ms (5000). May be called
   * again, and then tells what holds by then.
   */
  close(limit?: number): Promise<"closed" | "given-up">;
}
/**
 * Rejects with `PaperServiceStopped`. Once `signal` is aborted it takes no port and no
 * request, gives back a port that it has taken, and rejects ("failed").
 */
export type StartPaperService = (
  parts: PaperServiceParts,
  signal?: AbortSignal,
) => Promise<PaperService>;
export type ServiceStopReason = "port-in-use" | "failed";
export class PaperServiceStopped extends Error {
  constructor(
    readonly reason: ServiceStopReason,
    message: string = reason,
  ) {
    super(message);
    this.name = "PaperServiceStopped";
  }
}

/**
 * HTTP, in this order, each with an empty body:
 * another path 404; a `Host` other than `127.0.0.1:<port>`, or any `Origin` 403 (400 when the
 * server of Gecko refuses the host itself); no key, an unknown one or one taken back 401;
 * another method than POST 405; another type than `application/json` 415; more than
 * `REQUEST_BYTES` 413; a header `MCP-Protocol-Version` that is not in `MCP_VERSIONS` 400.
 * A key is `Authorization: Bearer <key>`. A body is read to its end before it is answered.
 *
 * JSON-RPC: one message for each request, a list is 400. A notification gets 202.
 * `initialize` (a version that is not known is answered with the first of `MCP_VERSIONS`),
 * `ping`, `tools/list`, `tools/call`; any other method is error -32601, no JSON -32700 with
 * status 400, an unknown tool or arguments of a wrong form, a property
 * that the tool does not have included, -32602 (of `submit_readings` the fault "bad-form"). No session, no stream. `tools/list` marks all tools
 * but `submit_readings` with `readOnlyHint`.
 *
 * The answer of a tool is one content of the type `text` with JSON, one of the types below;
 * after that of `see_page` stands the picture, `{ type: "image", data, mimeType }` with the
 * bytes as base64. `isError` for `Refusal`, which has no picture. An error of the store, of Zotero or of the plugin becomes
 * -32603 "Internal error" and the outcome "failed"; its own message goes nowhere, because
 * it can hold a title or the path of a file.
 *
 * The release. When an answer is ready, the service asks for the MD5 of every PDF that it
 * names once more. Then, without waiting for anything again, it asks `members()`,
 * `library.still` and `clientOf`, and the answer leaves. A paper that does not hold any
 * more is left out of a list (also of `sameAs`), a PDF out of `pdfs`; for `read_paper`
 * and `see_page` it is the refusal; no client any more is 401. The same holds for a refusal and for faults.
 * What is said of one dataset, its list and the number of its papers, holds only papers that
 * are in this one. What `submit_readings` answers after it has looked into PDFs also needs
 * that the entries still name them and the library still has them in the paper.
 * Directly before it writes a submission the store asks (`PaperNow.admitted`) whether the
 * service still runs, the key holds and the library still has the paper.
 * A file that is replaced after that gives nothing away: the text that leaves was made from
 * the file that the entry names (`PaperText.read`). What it counts in `DatasetsAnswer.papers`
 * it counts at that moment too. Each call asks `library.paper` anew for the papers it names.
 *
 * `submit_readings` treats a PDF as `read_paper` does, before anything is inspected. The
 * store gets pages (`PaperNow.pages`) only of a file with the MD5 of the entry, by
 * `PaperText.md5` and by `PaperText.read`. When a place names a PDF of the entry with the
 * MD5 of the entry, and the file is another one now or gone, the whole submission is
 * "not-available", also one that is sent again; when Zotero cannot read it, "unreadable-pdf".
 * No doubt and no fault says anything of such a file. For "no laser result" such a PDF
 * counts as not read ("unread-pages"). A place with an MD5 that is not that of the entry is
 * the fault "other-pdf", but a submission that was taken before gets its first answer, also
 * when the user has released another file since. A file that changes later, while the submission waits for the
 * store, changes nothing: the values were compared with the file that the entry names.
 * "not-a-member" of the store, for a paper taken out while the submission waited, becomes
 * "not-available".
 *
 * What was given (decision 27). The service remembers, until it ends, each page whose
 * answer has left, with or without text, by client, paper path, PDF key, MD5 and page.
 * An answer stopped at release counts for nothing.
 */

/**
 * How a client names a paper: its path without `users/<id>/items/` (or
 * `users/local/<key>/items/`), so `ABCD2345` or `groups/12/items/ABCD2345`. It is looked up
 * among the papers that are in a dataset now and that the library has, and nowhere else. A
 * name that fits two of them is refused. Inside the service a paper is always its path.
 */
export type PaperName = string;

export type Refusal =
  /**
   * One and the same for whatever is not there for the client: no such dataset or paper,
   * one that is in no dataset, in the trash, in another library or taken out while the
   * request ran; a PDF that the entry does not name, that is gone or whose file is another
   * one now; for `see_page`, a page that the PDF does not have.
   */
  | { refused: "not-available" }
  /** Zotero cannot read this file, which the client may read. */
  | { refused: "unreadable-pdf" }
  /** `see_page`: this page cannot be shown whole; its text may be there. */
  | { refused: "not-drawn" }
  | { refused: "faults"; faults: ToolFault[] };

type Unlabelled<T> = T extends unknown ? Omit<T, "labels"> : never;
export type GuideType = Unlabelled<FieldBody["type"]>;
/** `get_guide { dataset? }` */
export interface GuideAnswer {
  version: string;
  guide: string;
  /** Without the names that the program looks for on a page. */
  fields: ({ id: ObjectId; type: GuideType } & Pick<
    FieldBody,
    "name" | "meaning" | "group"
  >)[];
  /** Of the dataset that was asked for; only its extracted fields are listed. */
  dataset?: { id: ObjectId; name: string; instructions: string };
}

/** `list_papers {}` and `list_papers { dataset }` */
export interface DatasetsAnswer {
  datasets: { id: ObjectId; name: string; papers: number }[];
}
export interface PapersAnswer {
  leftOut: number;
  papers: {
    paper: PaperName;
    title: string;
    authors: string[];
    year: number | null;
    doi: string | null;
    /** "duplicate": decision 16; it takes no submission. */
    state:
      | "no-pdf"
      | "to-read"
      | "read"
      | "doubtful"
      | "checked"
      | "duplicate"
      | "to-complete";
    /** Items with the same DOI, in any state, as far as they are in a dataset now. */
    sameAs?: PaperName[];
    /** Present files, newest first. */
    pdfs: { key: string; name: string; added: string; md5: string }[];
    /** The points that count, with the unit and the number as they stand. */
    results: {
      id: ObjectId;
      missing: ObjectId[];
      name: string;
      state: "checked" | "not-checked" | "doubtful";
      values: Record<ObjectId, string>;
      preprint?: true;
    }[];
  }[];
}

/**
 * `read_paper { dataset, paper, pdf, pages }`: `pdf` is a key of `list_papers`; numbers from 1, at
 * most `PAGES_AT_ONCE`. Numbers past the last page are left out of the answer. A duplicate can be
 * read like any other paper of a dataset.
 */
export interface PagesAnswer {
  pdf: { key: string; md5: string };
  /** Of the whole PDF. */
  count: number;
  pages: {
    page: number;
    label: string | null;
    /** "no-text": a scan, for example; "unreadable": Zotero gave nothing. */
    state: "text" | "no-text" | "unreadable";
    blocks: TextBlock[];
  }[];
}

/**
 * `see_page { dataset, paper, pdf, page }`: one page, from 1, released as `read_paper` does.
 * It does not count as a page that was given.
 */
export interface PictureAnswer {
  pdf: { key: string; md5: string };
  /** Of the whole PDF. */
  count: number;
  page: number;
  width: number;
  height: number;
}

/**
 * `submit_readings`. The value is that of `contract.ts`, `sign` "=" when left out. The
 * service sets the label of the page, title, author, year and DOI.
 */
export interface SubmitInput {
  dataset: string;
  sources: Source[];
  seen: PdfFile[];
  additions?: {
    result: string;
    values: SubmitInput["points"][number]["values"];
  }[];
  paper: PaperName;
  run: string;
  /** `GuideAnswer.version`; another one is the fault "old-guide". */
  guide: string;
  /** Empty for additions alone or for `noLaserResult: true`. */
  points: {
    name: string;
    why: "highest-power" | "shortest-pulse" | "both" | "other";
    values: Record<
      ObjectId,
      {
        value: unknown;
        /** As `read_paper` gave it; the page from 1. null only for "not-reported". */
        place: {
          pdf: { key: string; md5: string };
          page: number;
          source: "text" | "table" | "caption" | "figure";
          part?: string;
        } | null;
      }
    >;
  }[];
  noLaserResult?: true;
}
export interface TakenAnswer {
  additions?: {
    id: string;
    result: ObjectId;
    doubts: { field: ObjectId | null; reason: string }[];
  }[];
  taken: {
    id: string;
    /** As `list_papers` names it, and an addition. */
    result: ObjectId;
    doubts: { field: ObjectId | null; reason: string }[];
  }[];
  waits: boolean;
}
export interface ToolFault {
  addition?: number;
  /** From 0, as in `points`; null: the whole submission. */
  point: number | null;
  field: ObjectId | null;
  /** `FaultReason`, "old-guide", or "bad-form" with the place in `at`. */
  reason: string;
  at?: string;
}

/* -------------------------------------------------- the start of the part --- */

export interface PaperSettings {
  /** Both off by default. */
  enabled(): boolean;
  service(): boolean;
  port(): number;
}
export interface PaperPartParts {
  environment: PaperEnvironment;
  settings: PaperSettings;
  keys: PaperKeys;
  library: PaperLibrary;
  text: PaperText;
  pictures: PaperPictures;
  /** `startPaperService`; a test can let it hang. */
  startService: StartPaperService;
}
export type PaperPartState =
  | { state: "off" }
  | { state: "starting" }
  | {
      state: "running";
      store: PaperStore;
      notices: PaperNotices;
      service:
        | { state: "off" }
        | { state: "running"; port: number }
        | { state: "stopped"; reason: ServiceStopReason };
    }
  | { state: "stopped"; reason: PaperStopReason };
export interface PaperPart {
  state(): PaperPartState;
  /**
   * Brings the part to what the settings say now. Never rejects; calls run one after the
   * other, but switching off does not wait for a start: from the call on the start under way
   * (when only the service is switched off or its port is another one, the start of the service)
   * counts for nothing (the signal of `startService` is aborted), and a store or a service
   * that it still brings is closed at once and never shown by `state`. With the part off no file is made or opened and no port taken.
   * The promise of a start settles when the part runs or has stopped; that of a start that
   * was abandoned, when what it had opened is closed again. The call that switches off does
   * not wait for that. A setting that cannot be read leaves the part as it is.
   */
  apply(): Promise<void>;
  /**
   * For the end of the plugin: as switching off, for good; a later `apply` does nothing.
   * One limit of 5 s for the service and the store together; "given-up" when it has passed.
   * May be called again, and then tells what holds by then.
   */
  close(): Promise<"closed" | "given-up">;
  /**
   * After a stop or a failed act: closes the service and the store and starts them as the
   * settings say now. Two at once are one. Never rejects. With the part off as `apply`.
   */
  reopen(): Promise<void>;
  /** After every change of what `state` gives. What a listener throws changes nothing. */
  watch(listener: () => void): () => void;
}
export type CreatePaperPart = (parts: PaperPartParts) => PaperPart;

/**
 * The place of the part in the plugin. `hooks.ts` calls `startPapers()` in `onStartup` before
 * it does anything for the citations, and `stopPapers()` in `onShutdown` beside their end;
 * neither waits for the other, and a start of the citations that fails or is inert leaves the
 * part alone. `make` gives the production parts when it is left out (settings
 * `paperData.enabled`, `paperData.service` and `paperData.port` of the plugin, looked at
 * again when one changes). An error in `make` is caught here: it goes to Zotero's error log
 * without its text, and `papers()` stays null.
 */
export type StartPapers = (make?: () => PaperPart) => void;
export type StopPapers = () => Promise<void>;
export type Papers = () => PaperPart | null;

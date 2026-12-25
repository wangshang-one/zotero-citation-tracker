/**
 * What of a measurement may leave its run: the fields named here in the form given here,
 * and nothing that holds one of the values the user has typed. Texts of errors,
 * addresses, identifiers and headers have no field.
 */

/** The cases in the order in which they run. */
export const CASES = [
  "setup",
  "without sign-in",
  "filling",
  "time limit",
  "fetching",
  "one mark",
  "summary",
  "notices",
  "after subscribing",
  "idle",
  "cut",
  "equal",
  "wrong password",
  "used token",
  "expired token",
  "sign-out everywhere",
] as const;
export type CaseName = (typeof CASES)[number];

/** `change`: the design of the measurements names this result as one that changes the
 * product. `not measured`: the case did not come to its question. */
export type Result = "ok" | "change" | "not measured";

/** One case, or one part of it. */
export interface Entry {
  case?: CaseName;
  result?: Result;
  [field: string]: unknown;
}

const oneOf =
  (...values: readonly string[]) =>
  (value: unknown) =>
    values.includes(value as string);
const number = (value: unknown) => Number.isFinite(value);
const flag = (value: unknown) => typeof value === "boolean";

/** Every field of the report. Milliseconds unless the name or the note says other. */
const FIELDS: Record<string, (value: unknown) => boolean> = {
  case: oneOf(...CASES),
  result: oneOf("ok", "change", "not measured"),
  /** The function that was called, `accounts` for the table, `long` for the one with a
   * limit of its own. Beside `problem` the request that failed: also `renewal`, of the
   * token. */
  call: oneOf(
    ...["join", "push", "pull", "summary", "accounts"],
    ...["long", "renewal"],
  ),
  token: oneOf("parent", "older"),
  /** Of an HTTP answer. */
  status: number,
  /** Of PostgreSQL, PostgREST or the sign-in service. */
  code: (value) =>
    /^([0-9A-Z]{5}|PGRST[0-9A-Z]{3}|[a-z]+(_[a-z]+){1,6})$/.test(String(value)),
  /** What the product takes an answer for. */
  kind: oneOf(
    ...["configuration", "unsupported-schema", "authentication"],
    ...["authorization", "conflict", "network", "server", "response"],
  ),
  /** `SyncProblem`. */
  problem: oneOf(
    ...["signed-out", "other-account", "other-document", "no-functions"],
    ...["refused-input", "refused-page", "offline", "server", "store"],
  ),
  /** What ended the filling, or failed before the request: a push, the renewal of the
   * token, or the store of this computer. In `setup` the second computer's sign-in. */
  step: oneOf("push", "renewal", "store", "sign-in"),
  /** Answers after which it was asked again: none, 429, and a 5xx without a state of
   * PostgreSQL. */
  retries: number,
  /** The class of an unexpected error, and its place in the bundle of the test. */
  error: (value) => /^[A-Z][A-Za-z]{2,40}$/.test(String(value)),
  line: number,
  ms: number,
  /** When a slow push began, in UTC, to be laid beside the records of the server. */
  at: (value) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(String(value)),
  median: number,
  p95: number,
  longest: number,
  /** The share of `ms` that is the way and not the work of the server. */
  way: number,
  limit: number,
  /** From the start of the channel to "connected". */
  connected: number,
  seconds: number,
  /** Of a token, in seconds. */
  life: number,
  /** The longest time without a tick of the clock, in seconds: the computer slept. */
  pause: number,
  bytes: number,
  /** Of the same answer on its way, compressed or not. */
  transferred: number,
  compressed: flag,
  megabytes: number,
  /** `server_version_num`. */
  version: number,
  count: number,
  relationships: number,
  rows: number,
  /** Pages of rows that are not the same on both computers. */
  differences: number,
  /** Notices that did not come, and those without a usable revision. */
  lost: number,
  unusable: number,
  /** Sockets that were opened. */
  connections: number,
  /** How often the client asked to join, also on an open socket and in vain. */
  joins: number,
  /** Joins without an answer; joins that failed, for which the product has one word, be
   * it a refusal or a break of the connection. Only `refusal` shows a refusal. */
  timeouts: number,
  rejections: number,
  /** What the text of the last refusal is about. */
  refusal: oneOf("timeout", "limit", "token", "other"),
  /** The last status word of the product's channel. */
  channel: oneOf(
    ...["connecting", "connected", "disconnected", "disabled"],
    ...["transport-unavailable", "connection-timeout"],
    ...["subscription-rejected", "connection-failed"],
  ),
  /** Pushes that took the server more than a quarter of the limit. */
  slow: number,
  /** There were rows in the project before. */
  used: flag,
};
/** Fields that hold parts of a case. `summaries` are those that its cycles asked for. */
const PARTS = [
  ...["calls", "sizes", "gaps", "tokens"],
  ...["summaries", "slowPushes"],
];

/** The values and what they look like inside an address. */
function formsOf(values: string[]): string[] {
  return values
    .flatMap((value) => {
      const typed = value.trim();
      const host = /^https?:\/\/([^/]+)/i.exec(typed)?.[1];
      return [
        ...[value, typed, encodeURIComponent(typed)],
        ...(host ? [host, host.split(".")[0]] : []),
      ];
    })
    .filter(Boolean)
    .map((form) => form.toLowerCase());
}

/** Lets only allowed fields through, without the typed values. */
export function cleaner(typed: string[]): (entry: Entry) => Entry {
  const forms = formsOf(typed);
  const holds = (value: unknown) => {
    const text = String(value).toLowerCase();
    return forms.some((form) => text.includes(form));
  };
  /** Our own words can hold no typed value, only be the same as one. */
  const own = [
    ...["case", "result", "call", "token", "kind", "problem"],
    ...["step", "refusal", "channel"],
  ];
  const clean = (entry: Entry): Entry =>
    Object.fromEntries(
      Object.entries(entry).flatMap(([name, value]): [string, unknown][] => {
        if (PARTS.includes(name) && Array.isArray(value))
          return [[name, (value as Entry[]).map(clean)]];
        if (!Object.hasOwn(FIELDS, name) || !FIELDS[name](value)) return [];
        if (!own.includes(name) && holds(value)) return [];
        return [
          [
            name,
            typeof value === "number" ? Math.round(value * 10) / 10 : value,
          ],
        ];
      }),
    );
  return clean;
}

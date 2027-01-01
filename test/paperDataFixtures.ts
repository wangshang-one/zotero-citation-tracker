import { assert } from "chai";
import {
  ENTRY_FORMAT,
  PAPER_FILES,
  PaperStoreStopped,
  type Act,
  type DatasetBody,
  type OperatingPoint,
  type PaperEnvironment,
  type PaperLook,
  type PaperMember,
  type PaperNow,
  type PaperPlaces,
  type Source,
  type PaperStep,
  type PaperStopReason,
  type PaperStore,
  type StoredEntry,
  type Submission,
  type Value,
} from "../src/modules/paperData/contract";
import { openPaperStore } from "../src/modules/paperData/openPaperStore";
import type { Proposal } from "../src/modules/paperData/viewContract";

export const A = "users/7/items/AAAA1111";
export const B = "users/7/items/BBBB2222";

/** A fixture with address answers and no linked collections. */
export function addressLook(places: PaperPlaces): PaperLook {
  return { places, linked: new Map() };
}

/** Check the new membership fields while comparing the existing fixture facts. */
export function explicitMembers(members: PaperMember[]) {
  return members.map(({ paper, always, by, shown }) => {
    assert.equal(by, "itself");
    assert.isNotEmpty(shown);
    return { paper, always };
  });
}

export function requireProposal(answer: Proposal | "changed" | null): Proposal {
  if (answer === null || answer === "changed")
    throw new Error("Expected a proposal, got " + answer);
  return answer;
}

export const PDF = { key: "CCCC3333", md5: "90e841f6989b21e6c205616ad7473271" };
export const PDF2 = { key: "DDDD4444", md5: "b".repeat(32) };
export const SNAPSHOT = {
  title: "Test library title",
  firstAuthor: "Test Author",
  year: 2008,
  doi: null,
};
export const DATASET: DatasetBody & {
  chart: NonNullable<DatasetBody["chart"]>;
} = {
  name: "Waveguides",
  fields: ["output-power"],
  extract: ["output-power"],
  instructions: "One point per operating condition",
  chart: {
    x: "year",
    y: "output-power",
    unit: "mW",
    scale: "log",
    group: null,
  },
};

export const extractionBasics = ["operation-mode", "gain-medium"] as const;

/** Complete a synthetic AI answer, retaining explicit values and source places. */
export function readingPoint(
  point: OperatingPoint,
  fields: readonly string[] = [],
): OperatingPoint {
  const place =
    Object.values(point.values).find((held) => held.place)?.place ?? null;
  const absent = { value: { kind: "not-reported" }, place: null } as const;
  const values: OperatingPoint["values"] = {
    "operation-mode": place
      ? { value: { kind: "choice", choice: "CW" }, place }
      : absent,
    "gain-medium": place
      ? { value: { kind: "text", text: "Nd:YLF" }, place }
      : absent,
    ...point.values,
  };
  for (const field of fields) values[field] ??= absent;
  return { ...point, values };
}

/** A manual result of the exact same experiment and values as a reading fixture. */
export function handwrittenReading(point: OperatingPoint): OperatingPoint {
  const recorded = readingPoint(point);
  for (const [field, { value }] of Object.entries(recorded.values))
    recorded.values[field] = { value, place: null };
  return recorded;
}

export const ACT_STEPS = ["before-log", "after-log", "after-commit"] as const;
export const REPAIR_STEPS = [
  "before-repair",
  "in-repair",
  "after-repair",
] as const;

let id = 0;
export function uuid() {
  return "00000000-0000-4000-8000-" + (++id).toString(16).padStart(12, "0");
}

export function num(
  number: string,
  unit: string | null,
  sign: "=" | "<" | ">" | "~" = "=",
  to?: string,
): Extract<Value, { kind: "number" }> {
  return {
    kind: "number",
    number,
    unit,
    sign,
    ...(to === undefined ? {} : { to }),
  };
}

export function point(
  number = "102",
  name = "CW",
  field = "output-power",
  place: OperatingPoint["values"][string]["place"] = {
    pdf: PDF,
    page: 0,
    label: "1",
    source: "text",
  },
): OperatingPoint {
  return {
    name,
    why: "highest-power",
    values: { [field]: { value: num(number, "mW"), place } },
  };
}

export function submission(
  points = [point()],
  run = "first",
  paper = A,
): Omit<Submission, "dataset"> {
  return {
    paper,
    run,
    guide: "1",
    points: points.map((point) => readingPoint(point)),
    additions: [],
    seen: [PDF],
    sources: [{ ...PDF, version: "published" }],
  };
}

/** Synthetic pages for store tests. The inspector suite uses recorded Zotero blocks. */
export function now(): PaperNow {
  return {
    kind: "journalArticle",
    snapshot: { ...SNAPSHOT },
    twins: [],
    admitted: () => true,
    pdfs: [PDF],
    pages: [
      {
        pdf: PDF,
        pages: [
          {
            label: "1",
            blocks: [
              { type: "paragraph", text: "Output power: 102 mW." },
              { type: "paragraph", text: "Output power: 38 mW." },
              { type: "paragraph", text: "Absorbed pump power: 210 mW." },
            ],
          },
        ],
        given: [true],
      },
    ],
  };
}

interface TestEnvironment extends PaperEnvironment {
  onStep?: (step: PaperStep) => Promise<void>;
  time: number;
}

export const file = (env: PaperEnvironment, name: keyof typeof PAPER_FILES) =>
  PathUtils.join(env.directory, PAPER_FILES[name]);

const folders = new Set<string>();
const stores = new Set<PaperStore>();

export async function environment(): Promise<TestEnvironment> {
  const directory = await IOUtils.createUniqueDirectory(
    PathUtils.tempDir,
    "zotero-craft-paper-test-",
  );
  folders.add(directory);
  const env: TestEnvironment = {
    directory,
    time: Date.UTC(2026, 11, 31),
    now: () => env.time,
    randomId: uuid,
    step: async (step) => {
      await env.onStep?.(step);
    },
  };
  return env;
}

export async function open(env: PaperEnvironment): Promise<PaperStore> {
  const store = await openPaperStore(env);
  stores.add(store);
  return store;
}

export async function close(store: PaperStore) {
  await store.close();
  stores.delete(store);
}

export async function cleanup() {
  const errors: unknown[] = [];
  for (const store of stores) {
    try {
      await close(store);
    } catch (error) {
      errors.push(error);
    }
  }
  for (const folder of folders) {
    try {
      await IOUtils.remove(folder, { recursive: true, retryReadonly: true });
      folders.delete(folder);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length)
    throw new AggregateError(errors, "Paper fixture cleanup failed");
}

export async function rejection(
  action: () => Promise<unknown>,
): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  assert.fail("Expected rejection");
}

export async function stopped(
  action: () => Promise<unknown>,
  reason: PaperStopReason,
) {
  const error = await rejection(action);
  assert.instanceOf(error, PaperStoreStopped);
  assert.equal((error as PaperStoreStopped).reason, reason);
}

const DATABASE_SUFFIXES = ["", "-wal", "-journal", "-shm"] as const;
type DatabaseImage = Partial<
  Record<(typeof DATABASE_SUFFIXES)[number], Uint8Array>
>;

/** Capture the database and journal together. SQLite reconstructs the WAL index. */
export async function databaseImage(
  env: PaperEnvironment,
): Promise<DatabaseImage> {
  const image: DatabaseImage = {};
  const database = file(env, "database");
  for (const suffix of DATABASE_SUFFIXES) {
    if (suffix === "-shm") continue;
    const path = database + suffix;
    if (await IOUtils.exists(path)) image[suffix] = await IOUtils.read(path);
  }
  return image;
}

/** Install a closed fixture's database image, clearing every sidecar from the prior state. */
export async function putDatabase(
  env: PaperEnvironment,
  image: DatabaseImage = {},
) {
  const database = file(env, "database");
  for (const suffix of DATABASE_SUFFIXES)
    await IOUtils.remove(database + suffix, { ignoreAbsent: true });
  for (const suffix of DATABASE_SUFFIXES) {
    const bytes = image[suffix];
    if (bytes) await IOUtils.write(database + suffix, bytes);
  }
}

/** Copy real files while the operation awaits its step. SQLite and its sidecars are opaque. */
export async function copyDirectory(from: string, to: string) {
  for (const path of await IOUtils.getChildren(from)) {
    const target = PathUtils.join(to, PathUtils.filename(path));
    if ((await IOUtils.stat(path)).type === "directory") {
      await IOUtils.makeDirectory(target);
      await copyDirectory(path, target);
    } else if (!PathUtils.filename(path).endsWith("-shm")) {
      await IOUtils.write(target, await IOUtils.read(path));
    }
  }
}

export async function capture(
  env: TestEnvironment,
  step: PaperStep,
  action: () => Promise<unknown>,
) {
  const next = await environment();
  let reached = false;
  env.onStep = async (seen) => {
    if (seen !== step || reached) return;
    reached = true;
    await copyDirectory(env.directory, next.directory);
  };
  try {
    await action();
  } finally {
    delete env.onStep;
  }
  assert.isTrue(reached, step + " was reached");
  return next;
}

export function hash(text: string) {
  const digest = Cc["@mozilla.org/security/hash;1"].createInstance(
    Ci.nsICryptoHash,
  );
  digest.initWithString("sha256");
  const bytes = new TextEncoder().encode(text);
  digest.update(Array.from(bytes), bytes.length);
  return Array.from(digest.finish(false), (byte) =>
    byte.charCodeAt(0).toString(16).padStart(2, "0"),
  ).join("");
}

export function line(act: Act) {
  const json = JSON.stringify(act);
  return hash(json) + " " + json + "\n";
}

export const logText = (env: PaperEnvironment) =>
  IOUtils.readUTF8(file(env, "log"));
export async function append(env: PaperEnvironment, act: Act) {
  await IOUtils.writeUTF8(file(env, "log"), line(act), {
    mode: "append",
    flush: true,
  });
}

export async function acts(env: PaperEnvironment): Promise<Act[]> {
  const lines = (await logText(env)).split("\n");
  lines.pop(); // The final fragment has no LF, so it is not a line.
  const byNumber = new Map<number, Act>();
  for (const item of lines) {
    if (
      !/^[0-9a-f]{64} /.test(item) ||
      hash(item.slice(65)) !== item.slice(0, 64)
    )
      continue;
    const act = JSON.parse(item.slice(65)) as Act;
    if (byNumber.has(act.number))
      assert.deepEqual(act, byNumber.get(act.number));
    byNumber.set(act.number, act);
  }
  const result = [...byNumber.values()].sort((a, b) => a.number - b.number);
  assert.deepEqual(
    result.map(({ number }) => number),
    result.map((_, index) => index + 1),
    "complete consecutive log acts",
  );
  return result;
}

export function resultEntry(
  body: StoredEntry["body"],
  object = uuid(),
  previous: string[] = [],
): StoredEntry {
  return {
    id: uuid(),
    kind: "result",
    object,
    previous,
    at: new Date(Date.UTC(2026, 11, 31)).toISOString(),
    by: { kind: "user" },
    format: ENTRY_FORMAT,
    body,
  };
}

export async function prepared(env: PaperEnvironment) {
  const store = await open(env);
  const dataset = await store.saveDataset(null, DATASET);
  await store.setMembers(dataset, [
    { of: A, body: { state: "in" } },
    { of: B, body: { state: "in" } },
  ]);
  return { store, dataset };
}

export async function submit(
  store: PaperStore,
  draft: ReturnType<typeof submission> & { dataset?: string } = submission(),
  current = now(),
  client = "Claude",
) {
  const { dataset, ...reading } = draft;
  const datasets = await store.datasets();
  const chosen = dataset
    ? datasets.find(({ object }) => object === dataset)
    : datasets[0];
  if (!chosen) throw new Error("Select a dataset for this reading fixture");
  const fields = chosen.body.extract ?? chosen.body.fields;
  const asked = new Set([...extractionBasics, ...fields]);
  const points = reading.points.map((point) => {
    for (const field of Object.keys(point.values))
      assert.isTrue(
        asked.has(field),
        `Dataset ${chosen.body.name} must ask for ${field}`,
      );
    return readingPoint(point, fields);
  });
  const seen = current.pdfs;
  const sources = current.pages.map(({ pdf }): Source => ({
    ...pdf,
    version: "published",
  }));
  const answer = await store
    .readings(client)
    .submit(
      { ...reading, points, seen, sources, dataset: chosen.object },
      current,
    );
  if (answer.kind !== "taken") throw new Error(JSON.stringify(answer));
  return answer;
}

/** Choose extraction fields independently of columns before a scenario submits readings. */
export async function askFor(
  store: PaperStore,
  dataset: string,
  extract: string[],
) {
  const selected = (await store.datasets()).find(
    ({ object }) => object === dataset,
  );
  assert.isDefined(selected);
  await store.saveDataset(dataset, { ...selected!.body, extract });
}

export async function savePoint(
  store: PaperStore,
  draft = point("38", "By hand", "output-power", null),
  paper = A,
) {
  const view = await store.paper(paper);
  const answer = await store.saveResult({
    paper,
    state: view.state,
    snapshot: SNAPSHOT,
    object: null,
    point: draft,
  });
  if (answer.kind !== "saved") throw new Error(JSON.stringify(answer));
  return answer.view;
}

/** Compare public state with a healthy opening, ignoring opaque stale-state tokens. */
export async function observable(
  store: PaperStore,
  dataset: string,
  log: Act[],
) {
  const byObject = <T extends { object: string }>(items: T[]) =>
    [...items].sort((first, second) =>
      first.object.localeCompare(second.object),
    );
  const paper = async (path: string) => {
    const { state: _token, ...view } = await store.paper(path);
    return {
      ...view,
      rows: byObject(view.rows),
      waiting: [...view.waiting].sort((first, second) =>
        first.entry.localeCompare(second.entry),
      ),
      locked: [...view.locked].sort(),
    };
  };
  const { rows, conflicts } = await store.rows(dataset);
  const histories = await Promise.all(
    [
      ...new Set(
        log.flatMap((act) => act.entries.map((entry) => entry.object)),
      ),
    ].map(async (object) => [object, await store.history(object)]),
  );
  return {
    a: await paper(A),
    b: await paper(B),
    rows: byObject(rows),
    conflicts: [...conflicts].sort(),
    histories,
  };
}

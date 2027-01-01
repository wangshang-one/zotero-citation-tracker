import { assert } from "chai";
import type {
  AdditionBody,
  OperatingPoint,
  PaperNow,
  PaperStore,
  Row,
  Submission,
  Values,
} from "../src/modules/paperData/contract";
import {
  A,
  DATASET,
  PDF,
  SNAPSHOT,
  acts,
  environment,
  now,
  num,
  open,
} from "./paperDataFixtures";

export const mode = "operation-mode";
export const medium = "gain-medium";
export const power = "output-power";
export const duration = "pulse-duration";
export const energy = "pulse-energy";
export const slope = "slope-efficiency-incident";
export const absent = { value: { kind: "not-reported" }, place: null } as const;

export function held(number: string, unit: string, pdf = PDF): Values[string] {
  return {
    value: num(number, unit),
    place: { pdf, page: 0, label: "1", source: "text" },
  };
}

export function laser(number = "102", name = "Sample A, CW"): OperatingPoint {
  const place = held(number, "mW").place;
  return {
    name,
    why: "highest-power",
    values: {
      [power]: held(number, "mW"),
      [mode]: { value: { kind: "choice", choice: "CW" }, place },
      [medium]: { value: { kind: "text", text: "Nd:YAG" }, place },
    },
  };
}

/** Author-made blocks isolate the store's coverage and transaction decisions. */
export function current(): PaperNow {
  const paper = now();
  paper.kind = "journalArticle";
  paper.pages[0].pages[0]!.blocks.push(
    { type: "paragraph", text: "Pulse duration: 8 ns." },
    { type: "paragraph", text: "Pulse energy: 7 nJ." },
  );
  return paper;
}

export function partlyRead(): PaperNow {
  const paper = current();
  paper.pages[0].pages.push({
    label: "2",
    blocks: [{ type: "paragraph", text: "Unrequested second page" }],
  });
  paper.pages[0].given = [true, false];
  return paper;
}

export function input(
  dataset: string,
  change: Partial<Submission> = {},
): Submission {
  return {
    dataset,
    paper: A,
    run: "first",
    guide: "c1",
    points: [],
    additions: [],
    sources: [{ ...PDF, version: "published" }],
    seen: [PDF],
    ...change,
  };
}

export async function setup(extract = [power], papers = [A]) {
  const env = await environment();
  const store = await open(env);
  const dataset = await store.saveDataset(null, { ...DATASET, extract });
  await store.setMembers(
    dataset,
    papers.map((of) => ({
      of,
      body: { state: "in" },
    })),
  );
  return { env, store, dataset, port: store.readings("Claude") };
}

export async function target(store: PaperStore, object: string, paper = A) {
  const view = await store.paper(paper);
  const row = view.rows.find((row) => row.object === object);
  assert.isDefined(row, "target row is visible");
  return { view, row: row! };
}

export async function save(
  store: PaperStore,
  row: Row,
  point: OperatingPoint | "removed",
  state?: string,
) {
  return store.saveResult({
    paper: row.paper,
    object: row.object,
    snapshot: SNAPSHOT,
    state: state ?? (await store.paper(row.paper)).state,
    point,
  });
}

export function taken<T extends { kind: string }>(
  answer: T,
): Extract<T, { kind: "taken" }> {
  assert.equal(answer.kind, "taken", JSON.stringify(answer));
  return answer as Extract<T, { kind: "taken" }>;
}

export async function additionIn(env: Parameters<typeof acts>[0], id: string) {
  const entry = (await acts(env))
    .flatMap(({ entries }) => entries)
    .find((entry) => entry.id === id);
  assert.isDefined(entry);
  assert.equal(entry!.kind, "addition");
  assert.equal(entry!.object, id);
  assert.deepEqual(entry!.previous, []);
  return entry!.body as AdditionBody;
}

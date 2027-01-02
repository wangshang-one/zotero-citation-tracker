import { assert } from "chai";
import type {
  Doubt,
  FaultReason,
  OpenAnswer,
  PaperEnvironment,
  PaperLook,
  PaperStore,
  Place,
  Row,
  Source,
  Value,
  Values,
} from "../src/modules/paperData/contract";
import { current, held, laser } from "./paperC1Fixtures";
import {
  A,
  B,
  PDF,
  PDF2,
  close,
  logText,
  num,
  open,
  putDatabase,
} from "./paperDataFixtures";

export const pump = "pump-power";

export function openValue(
  answers: OpenAnswer[] = [
    { value: num("2", "W"), place: held("2", "W").place! },
    {
      value: num("3", "W"),
      place: { ...held("3", "W").place!, source: "figure", part: "Fig. 2" },
    },
  ],
  against?: Place[],
): { value: Extract<Value, { kind: "open" }>; place: null } {
  return {
    value: { kind: "open", answers, ...(against && { against }) },
    place: null,
  };
}

export function pointWith(values: Values) {
  const point = laser();
  return { ...point, values: { ...point.values, ...values } };
}

export function sourcePages() {
  const [primary] = current().pages;
  const [page] = primary.pages;
  return [
    {
      ...primary,
      pages: [page, { ...page!, label: "ii" }],
      given: [true, true],
    },
    {
      pdf: PDF2,
      pages: [
        { ...page!, label: "S1" },
        { ...page!, label: "S2" },
      ],
      given: [true, true],
    },
  ];
}

export function openAnswerVersions(row: Row) {
  return (
    row as Row & {
      answerVersions?: Partial<Record<string, (Source["version"] | null)[]>>;
    }
  ).answerVersions;
}

export function replayOpenValue(
  where: "answer" | "evidence",
  change: "label" | "page" | "none",
) {
  const [first, second] = openValue().value.answers;
  const answers = [
    { ...first, place: { ...first.place, page: 1, label: "ii" } },
    second,
  ];
  const against = [{ ...first.place, pdf: PDF2, label: "S1" }];
  const place = where === "answer" ? answers[0].place : against[0];
  if (change === "label") place.label = null;
  if (change === "page") {
    place.page = where === "answer" ? 0 : 1;
    place.label = where === "answer" ? "1" : "S2";
  }
  return { held: openValue(answers, against), place };
}

export function acrossPages() {
  const [first, second] = openValue().value.answers;
  return openValue(
    [
      { ...first, place: { ...first.place, page: 1, label: "ii" } },
      { ...second, place: { ...second.place, pdf: PDF2, label: "S1" } },
    ],
    [first.place],
  );
}

export const openDoubts: Doubt[] = [
  { field: pump, reason: "to-verify" },
  { field: pump, reason: "not-on-page", answer: 0 },
  { field: pump, reason: "from-figure", answer: 1 },
];

const anotherFile = { ...PDF, md5: "c".repeat(32) };

export const answerFaults: [string, FaultReason, () => Values][] = [
  ...(
    [
      [
        "an answer outside the sources",
        "other-pdfs",
        (a) => ({ ...a, place: { ...a.place, pdf: PDF2 } }),
      ],
      [
        "an answer with the right key and wrong MD5",
        "other-pdfs",
        (a) => ({ ...a, place: { ...a.place, pdf: anotherFile } }),
      ],
      [
        "an answer on a missing page",
        "no-such-page",
        (a) => ({ ...a, place: { ...a.place, page: 9 } }),
      ],
      [
        "an answer of another value type",
        "wrong-type",
        (a) => ({ ...a, value: { kind: "text", text: "two" } }),
      ],
      [
        "an answer with another unit",
        "other-unit",
        (a) => ({ ...a, value: num("2", "ns") }),
      ],
    ] satisfies [string, FaultReason, (answer: OpenAnswer) => OpenAnswer][]
  ).map(([name, reason, alter]): [string, FaultReason, () => Values] => [
    name,
    reason,
    () => {
      const [first, second] = openValue().value.answers;
      return { [pump]: openValue([first, alter(second)]) };
    },
  ]),
  ...(
    [
      ["evidence outside the sources", "other-pdfs", { pdf: PDF2 }],
      [
        "evidence with the right key and wrong MD5",
        "other-pdfs",
        { pdf: anotherFile },
      ],
      ["evidence on a missing page", "no-such-page", { page: 9 }],
    ] satisfies [string, FaultReason, Partial<Place>][]
  ).map(([name, reason, place]): [string, FaultReason, () => Values] => [
    name,
    reason,
    () => ({
      [pump]: openValue(undefined, [
        { ...openValue().value.answers[0].place, ...place },
      ]),
    }),
  ]),
  [
    "a place beside the open value",
    "bad-answers",
    () => ({
      [pump]: { ...openValue(), place: held("2", "W").place },
    }),
  ],
  [
    "an unknown open field",
    "unknown-field",
    () => ({
      [pump]: openValue(),
      "unknown-open-field": openValue(),
    }),
  ],
];

export function matchingOpenValues(): [string, Values][] {
  const [first, second] = openValue().value.answers;
  return [
    ["order", { [pump]: openValue([second, first]) }],
    [
      "unit",
      { [pump]: openValue([{ ...first, value: num("2000", "mW") }, second]) },
    ],
    [
      "places",
      {
        [pump]: openValue([
          {
            ...first,
            place: { ...first.place, source: "table", part: "Table 1" },
          },
          { ...second, place: { ...second.place, source: "caption" } },
        ]),
      },
    ],
    ["repeated answer", { [pump]: openValue([first, second, first]) }],
    [
      "conflicting evidence",
      {
        [pump]: openValue(
          [first, second],
          [{ ...first.place, source: "caption" }],
        ),
      },
    ],
  ];
}

export function differentOpenValues(): [string, Values][] {
  const [first, second] = openValue().value.answers;
  return [
    [
      "one more answer",
      {
        [pump]: openValue([first, second, { ...first, value: num("4", "W") }]),
      },
    ],
    [
      "another value",
      { [pump]: openValue([{ ...first, value: num("5", "W") }, second]) },
    ],
    ["definite value", { [pump]: held("2", "W") }],
  ];
}

export async function reopened(
  env: PaperEnvironment,
  store: PaperStore,
  dataset: string,
  look?: PaperLook,
  verify?: (store: PaperStore) => Promise<void>,
) {
  const read = async (from: PaperStore) => ({
    a: await from.paper(A, look),
    b: await from.paper(B, look),
    rows: await from.rows(dataset, look),
    toLookAt: await from.toLookAt(dataset, look),
  });
  const expected = await read(store);
  const log = await logText(env);
  for (const rebuild of [false, true]) {
    await close(store);
    if (rebuild) await putDatabase(env);
    store = await open(env);
    assert.deepEqual(
      await read(store),
      expected,
      rebuild ? "log only" : "reopened",
    );
    assert.equal(await logText(env), log);
    await verify?.(store);
  }
  return store;
}

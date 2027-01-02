import { assert } from "chai";
import {
  FIRST_FIELDS,
  type Inspect,
  type OperatingPoint,
  type PdfPages,
  type Place,
  type TextBlocks,
} from "../src/modules/paperData/contract";
import { inspect as inspectPages } from "../src/modules/paperData/inspect";
import { textBlocks as flattenBlocks } from "../src/modules/paperData/pageText";
import fixture from "./fixtures/paper-pages.json";
import { PDF, num } from "./paperDataFixtures";

const inspect: Inspect = inspectPages;
const textBlocks: TextBlocks = flattenBlocks;
const recordings = fixture.recordings;
type Source = keyof typeof recordings;

function blocks(source: Source, page: number) {
  return recordings[source].pages.find(({ index }) => index === page)!.blocks;
}

function input(source: Source): PdfPages[] {
  const excerpts = recordings[source].pages;
  const pages = Array.from(
    { length: excerpts.at(-1)!.index + 1 },
    (_, index) => {
      const excerpt = excerpts.find((page) => page.index === index);
      return excerpt
        ? { label: excerpt.label, blocks: textBlocks(excerpt.blocks) }
        : null;
    },
  );
  return [{ pdf: PDF, pages, given: pages.map((page) => page !== null) }];
}

function reading(
  field: string,
  value: ReturnType<typeof num>,
  page: number,
  recording: Source = "2412.07914",
  source: Place["source"] = "text",
): OperatingPoint {
  const label =
    recordings[recording].pages.find(({ index }) => index === page)?.label ??
    null;
  return {
    name: "Operating point",
    why: "other",
    values: {
      [field]: {
        value,
        place: { pdf: PDF, page, label, source },
      },
    },
  };
}

describe("Paper data: Zotero page blocks and field checks", function () {
  it("joins recorded runs and turns signed exponents into superscript characters", function () {
    const [power] = textBlocks(blocks("made-comma", 0).slice(1));
    assert.equal(power.type, "paragraph");
    assert.include(power.text, "1.02 × 10⁻¹ W");
    assert.include(power.text, "5.1 × 10⁻⁸ J");
    assert.include(power.text, "2 × 10⁶ Hz");
    assert.notInclude(power.text, "106 Hz");
  });

  it("puts recorded list items on separate lines", function () {
    const [list] = textBlocks(blocks("2310.13928", 0));
    assert.equal(list.type, "list");
    const lines = list.text.split("\n");
    assert.lengthOf(lines, 3);
    assert.match(lines[0], /^¹Photonics and Ultrafast Laser Science,/);
    assert.match(lines[1], /^²Institute of Electronic Circuits,/);
    assert.match(lines[2], /^\*Corresponding author:/);
  });

  it("keeps the recorded pieces of a table in order and preserves math", function () {
    const rendered = textBlocks(blocks("1212.5318", 3));
    assert.deepEqual(
      rendered.map(({ type }) => type),
      ["caption", "math", "paragraph", "table"],
    );
    assert.include(rendered[3].text, "7.6");
    assert.notInclude(rendered[3].text, "Part parameters");
    const value = reading(
      "repetition-rate",
      num("7.6", "Hz"),
      3,
      "1212.5318",
      "table",
    );
    assert.deepEqual(inspect([value], input("1212.5318"), FIRST_FIELDS), {
      faults: [],
      doubts: [[]],
    });
  });

  it("keeps a superscript citation distinct from adjacent digits, and maps an unknown block type to paragraph", function () {
    // The selected recordings have no adjacent numeric citation or future block type.
    assert.deepEqual(
      textBlocks([
        {
          type: "future-block",
          content: [
            { text: "Measured value 10" },
            { text: "6", style: { sup: true } },
            { text: " was cited." },
          ],
        },
      ]),
      [{ type: "paragraph", text: "Measured value 10⁶ was cited." }],
    );
  });

  it("finds numbers, unit prefixes, percent and captions in recorded Zotero blocks", function () {
    const points = [
      reading("output-power", num("86", "mW"), 3),
      reading("output-power", num("0.086", "W"), 3),
      reading("slope-efficiency", num("7", "%"), 3),
      reading("threshold-power", num("680", "mW"), 3),
    ];
    assert.deepEqual(inspect(points, input("2412.07914"), FIRST_FIELDS), {
      faults: [],
      doubts: [[], [], [], []],
    });
    for (const [source, page, number, unit, kind] of [
      ["2604.03052", 2, "115", "W", "caption"],
      ["2310.13928", 2, "1.68", "W", "caption"],
      ["2110.06515", 0, "3", "mW", "text"],
    ] as const) {
      assert.deepEqual(
        inspect(
          [reading("output-power", num(number, unit), page, source, kind)],
          input(source),
          FIRST_FIELDS,
        ),
        { faults: [], doubts: [[]] },
      );
    }
  });

  it("doubts a value on the next page, a threshold value used as output and a figure reading", function () {
    const adjacent = inspect(
      [
        reading("output-power", num("115", "W"), 1, "2604.03052"),
        reading("output-power", num("115", "W"), 2, "2604.03052", "figure"),
      ],
      input("2604.03052"),
      FIRST_FIELDS,
    );
    assert.isEmpty(adjacent.faults);
    assert.deepInclude(adjacent.doubts[0], {
      field: "output-power",
      reason: "not-on-page",
    });
    assert.deepInclude(adjacent.doubts[1], {
      field: "output-power",
      reason: "from-figure",
    });
    const units = inspect(
      [
        reading("output-power", num("680", "mW"), 3),
        reading("output-power", num("86", "W"), 3),
      ],
      input("2412.07914"),
      FIRST_FIELDS,
    );
    assert.isEmpty(units.faults);
    assert.deepInclude(units.doubts[0], {
      field: "output-power",
      reason: "other-quantity",
    });
    assert.deepInclude(units.doubts[1], {
      field: "output-power",
      reason: "not-on-page",
    });
  });

  it("prefers the label immediately after a number to an earlier label of the same quantity", function () {
    const source = "2412.07914";
    const pages = input(source);
    // The WG3 excerpt has the actual "12 mW output power". Add a preceding
    // competing label in the same sentence to distinguish the precedence rules.
    pages[0].pages[5]!.blocks = textBlocks([
      {
        type: "paragraph",
        content: [
          { text: "With pump power held steady, " },
          ...blocks(source, 5)[0].content,
        ],
      },
    ]);
    const checked = inspect(
      [
        reading("output-power", num("12", "mW"), 5, source),
        reading("incident-pump-power", num("12", "mW"), 5, source),
      ],
      pages,
      FIRST_FIELDS,
    );
    assert.isEmpty(checked.faults);
    assert.isEmpty(checked.doubts[0]);
    assert.deepEqual(checked.doubts[1], [
      { field: "incident-pump-power", reason: "other-quantity" },
    ]);
  });

  it("uses the last preceding label of the same quantity and keeps a threshold from an operating pump power", function () {
    const source = "2110.06515";
    const points = [
      reading("threshold-power", num("400", "mW"), 3, source),
      reading("incident-pump-power", num("400", "mW"), 3, source),
      reading("output-power", num("400", "mW"), 3, source),
      reading("output-power", num("3", "mW"), 3, source),
    ];
    const actual = inspect(points, input(source), FIRST_FIELDS);
    assert.deepEqual(actual, {
      faults: [],
      doubts: [
        [],
        [{ field: "incident-pump-power", reason: "other-quantity" }],
        [{ field: "output-power", reason: "other-quantity" }],
        [],
      ],
    });
    const pumping = inspect(
      [
        reading("incident-pump-power", num("3.4", "W"), 0, "1212.5318"),
        reading("output-power", num("3.4", "W"), 0, "1212.5318"),
      ],
      input("1212.5318"),
      FIRST_FIELDS,
    );
    assert.deepEqual(pumping, {
      faults: [],
      doubts: [[], [{ field: "output-power", reason: "other-quantity" }]],
    });
  });

  // Sentences made after those of the trial of 2027-01-01, whose papers are not ours to keep here.
  for (const [text, number, fits] of [
    [
      "An output power of 765 mW was reached at 1240 mW of launched pump power.",
      "1240",
      ["launched-pump-power", "threshold-power-launched"],
    ],
    [
      "The laser started at a pump power of 89 mW.",
      "89",
      [
        "pump-power",
        "incident-pump-power",
        "launched-pump-power",
        "absorbed-pump-power",
        "threshold-power",
        "threshold-power-incident",
        "threshold-power-launched",
        "threshold-power-absorbed",
      ],
    ],
    [
      "The threshold pump power was 400 mW.",
      "400",
      [
        "threshold-power",
        "threshold-power-incident",
        "threshold-power-launched",
        "threshold-power-absorbed",
      ],
    ],
    [
      "The threshold launched pump power was 400 mW.",
      "400",
      ["threshold-power-launched"],
    ],
    [
      "An absorbed threshold power of 46 mW was found.",
      "46",
      ["threshold-power-absorbed"],
    ],
  ] as const)
    it(`takes only what the name can mean: ${text}`, function () {
      const source = "made-comma";
      const pages = input(source);
      pages[0].pages[0]!.blocks = [{ type: "paragraph", text }];
      const powers = Object.keys(FIRST_FIELDS).filter((id) => {
        const { type } = FIRST_FIELDS[id];
        return type.kind === "number" && type.quantity === "power";
      });
      const { doubts, faults } = inspect(
        powers.map((id) => reading(id, num(number, "mW"), 0, source)),
        pages,
        FIRST_FIELDS,
      );
      assert.isEmpty(faults);
      const doubted = (field: string) => [
        { field, reason: "other-quantity" as const },
      ];
      assert.deepEqual(
        doubts,
        powers.map((id) =>
          (fits as readonly string[]).includes(id) ? [] : doubted(id),
        ),
      );
    });

  it("takes a threshold on two bases in one result", function () {
    const source = "made-comma";
    const pages = input(source);
    pages[0].pages[0]!.blocks = [
      {
        type: "paragraph",
        text: "The threshold was 102 mW of incident pump power and 89 mW of launched pump power.",
      },
    ];
    const both = reading(
      "threshold-power-incident",
      num("102", "mW"),
      0,
      source,
    );
    Object.assign(
      both.values,
      reading("threshold-power-launched", num("89", "mW"), 0, source).values,
    );
    assert.deepEqual(inspect([both], pages, FIRST_FIELDS), {
      faults: [],
      doubts: [[]],
    });
  });

  it("uses the next label only within the same sentence and when there is no preceding one", function () {
    // The selected recordings do not contain these controlled sentence pairs.
    const source = "made-comma";
    const pages = input(source);
    const value = reading("output-power", num("19", "mW"), 0, source);
    const check = (text: string) => {
      pages[0].pages[0]!.blocks = textBlocks([
        { type: "paragraph", content: [{ text }] },
      ]);
      return inspect([value], pages, FIRST_FIELDS);
    };
    assert.deepEqual(
      check("A value of 19 mW was observed for the pump power."),
      {
        faults: [],
        doubts: [[{ field: "output-power", reason: "other-quantity" }]],
      },
    );
    assert.deepEqual(
      check("The pump power was monitored. A value of 19 mW was observed."),
      { faults: [], doubts: [[]] },
    );
    assert.deepEqual(
      check(
        "A value of 19 mW was observed. The pump power was monitored separately.",
      ),
      { faults: [], doubts: [[]] },
    );
  });

  it("keeps a space-grouped wavelength whole and inherits the unit at the end of a recorded range", function () {
    const source = "2604.03052";
    const pages = input(source);
    const range = reading(
      "wavelength",
      num("2000", "nm", "=", "2200"),
      1,
      source,
    );
    assert.deepEqual(inspect([range], pages, FIRST_FIELDS), {
      faults: [],
      doubts: [[]],
    });
    // There is no 1 064 nm group in these recordings.
    pages[0].pages[1]!.blocks = textBlocks([
      {
        type: "paragraph",
        content: [{ text: "The laser wavelength was 1 064 nm." }],
      },
    ]);
    const [whole, piece] = ["1064", "64"].map((number) =>
      reading("wavelength", num(number, "nm"), 1, source),
    );
    const actual = inspect([whole, piece], pages, FIRST_FIELDS);
    assert.isEmpty(actual.faults);
    assert.isEmpty(actual.doubts[0]);
    assert.deepInclude(actual.doubts[1], {
      field: "wavelength",
      reason: "not-on-page",
    });
  });

  it("finds explicitly joined prose ranges and doubts lists of separate outputs", function () {
    // These controlled wordings are not present in the recorded excerpts.
    const source = "made-comma";
    const pages = input(source);
    const range = reading(
      "output-power",
      num("35", "mW", "=", "86"),
      0,
      source,
    );
    const check = (text: string) => {
      pages[0].pages[0]!.blocks = textBlocks([
        { type: "paragraph", content: [{ text }] },
      ]);
      return inspect([range], pages, FIRST_FIELDS);
    };
    for (const phrase of [
      "35–86 mW",
      "35 mW to 86 mW",
      "between 35 and 86 mW",
    ]) {
      assert.deepEqual(
        check("Output power ranged " + phrase + "."),
        {
          faults: [],
          doubts: [[]],
        },
        phrase,
      );
    }
    for (const phrase of [
      "Sample A gave 35 mW output power. Sample B gave 86 mW output power.",
      "The output powers were 35 mW and 86 mW.",
    ]) {
      assert.deepEqual(
        check(phrase),
        {
          faults: [],
          doubts: [[{ field: "output-power", reason: "not-on-page" }]],
        },
        phrase,
      );
    }
  });

  it("does not read neighboring tokens in the recorded WG1 table as one number", function () {
    const source = "2412.07914";
    const values = ["86", "480", "86480"].map((value) =>
      reading("output-power", num(value, "mW"), 6, source, "table"),
    );
    assert.deepEqual(inspect(values, input(source), FIRST_FIELDS), {
      faults: [],
      doubts: [[], [], [{ field: "output-power", reason: "not-on-page" }]],
    });
  });

  it("does not combine the recorded threshold and output into a power range", function () {
    const source = "2110.06515";
    const range = reading(
      "output-power",
      num("3", "mW", "=", "400"),
      3,
      source,
    );
    assert.deepEqual(inspect([range], input(source), FIRST_FIELDS), {
      faults: [],
      doubts: [[{ field: "output-power", reason: "not-on-page" }]],
    });
  });

  it("detects touching contradictory powers only when a shared endpoint is open", function () {
    // A controlled endpoint comparison independent of the placement heuristics.
    const source = "made-comma";
    const pages = input(source);
    pages[0].pages[0]!.blocks = textBlocks([
      { type: "paragraph", content: [{ text: "Output power: 1 W." }] },
      { type: "paragraph", content: [{ text: "Absorbed pump power: 1 W." }] },
    ]);
    const cases = [
      [">", "<"],
      ["=", "<"],
      ["=", "="],
    ] as const;
    const points = cases.map(([output, pump]) => {
      const one = reading("output-power", num("1", "W", output), 0, source);
      Object.assign(
        one.values,
        reading("absorbed-pump-power", num("1", "W", pump), 0, source).values,
      );
      return one;
    });
    const actual = inspect(points, pages, FIRST_FIELDS);
    assert.isEmpty(actual.faults);
    assert.deepEqual(
      actual.doubts.map((doubts) =>
        doubts
          .filter(({ reason }) => reason === "contradiction")
          .map(({ field }) => field)
          .sort(),
      ),
      [
        ["absorbed-pump-power", "output-power"],
        ["absorbed-pump-power", "output-power"],
        [],
      ],
    );
  });

  it("uses a trailing unit for an ellipsis-delimited range", function () {
    // The recordings have no ellipsis-delimited power range.
    const source = "made-comma";
    const pages = input(source);
    pages[0].pages[0]!.blocks = textBlocks([
      {
        type: "paragraph",
        content: [{ text: "Output power ranged 35…86 mW." }],
      },
    ]);
    const range = reading(
      "output-power",
      num("35", "mW", "=", "86"),
      0,
      source,
    );
    assert.deepEqual(inspect([range], pages, FIRST_FIELDS), {
      faults: [],
      doubts: [[]],
    });
  });

  it("normalizes the recorded decimal comma, whitespace and powers of ten without flattening 10⁶ to 106", function () {
    const point = (field: string, number: string, unit: string) =>
      reading(field, num(number, unit), 0, "made-comma");
    const [decimal, exponent] = recordings["made-comma"].pages[0].blocks;
    const pdf = input("made-comma");
    pdf[0].pages[0]!.blocks = textBlocks([decimal]);
    assert.deepEqual(
      inspect([point("output-power", "102", "mW")], pdf, FIRST_FIELDS),
      { faults: [], doubts: [[]] },
    );
    pdf[0].pages[0]!.blocks = textBlocks([exponent]);
    const actual = inspect(
      [
        point("output-power", "102", "mW"),
        point("repetition-rate", "2", "MHz"),
        point("repetition-rate", "106", "Hz"),
      ],
      pdf,
      FIRST_FIELDS,
    );
    assert.isEmpty(actual.faults);
    assert.deepEqual(actual.doubts.slice(0, 2), [[], []]);
    assert.deepInclude(actual.doubts[2], {
      field: "repetition-rate",
      reason: "not-on-page",
    });

    // The recording has ordinary spaces after extraction. Exercise a no-break
    // space still present in a run by changing only the separator in that input.
    const noBreak = structuredClone(exponent);
    const index = noBreak.content.findIndex(
      (run, i) =>
        run.text === " " && noBreak.content[i + 1]?.text.startsWith("W,"),
    );
    assert.isAtLeast(index, 0);
    noBreak.content[index].text = "\u00a0";
    pdf[0].pages[0]!.blocks = textBlocks([noBreak]);
    assert.deepEqual(
      inspect([point("output-power", "102", "mW")], pdf, FIRST_FIELDS),
      { faults: [], doubts: [[]] },
    );
  });

  it("finds whole unitless table tokens and does not infer a column or quantity", function () {
    const tables = input("2412.07914");
    const read = (number: string, page = 6) =>
      reading("output-power", num(number, "mW"), page, "2412.07914", "table");
    const actual = inspect(
      [read("86"), read("480"), read("447", 3), read("98765")],
      tables,
      FIRST_FIELDS,
    );
    assert.isEmpty(actual.faults);
    assert.deepEqual(actual.doubts.slice(0, 3), [[], [], []]);
    assert.deepInclude(actual.doubts[3], {
      field: "output-power",
      reason: "not-on-page",
    });
    const [table] = recordings["2412.07914"].pages.find(
      ({ index }) => index === 6,
    )!.blocks;
    // No recorded table has the needed lookalike in place of WG1's 86.
    // Change just that table cell in the real raw block.
    for (const lookalike of ["186", "86.5", "106"]) {
      const changed = structuredClone(table);
      const run = changed.content.find(({ text }) => /\b86\b/.test(text))!;
      assert.isDefined(run);
      run.text = run.text.replace(/\b86\b/, lookalike);
      tables[0].pages[6]!.blocks = textBlocks([changed]);
      const requested = lookalike === "106" ? "1000000" : "86";
      const check = inspect([read(requested)], tables, FIRST_FIELDS);
      assert.isEmpty(check.faults);
      assert.deepInclude(check.doubts[0], {
        field: "output-power",
        reason: "not-on-page",
      });
      assert.notDeepInclude(check.doubts[0], {
        field: "output-power",
        reason: "other-quantity",
      });
    }
  });

  it("uses the block containing the number and leaves an unlabeled value without a quantity doubt", function () {
    // The excerpts have no controlled two-column counterexample with a neighboring
    // quantity label and an unlabeled value. Model the columns as separate raw blocks.
    const pages = input("made-comma");
    pages[0].pages[0]!.blocks = textBlocks([
      { type: "paragraph", content: [{ text: "Pump power: 210 mW." }] },
      { type: "paragraph", content: [{ text: "38 mW." }] },
    ]);
    const result = inspect(
      [
        reading("output-power", num("38", "mW"), 0, "made-comma"),
        reading("output-power", num("210", "mW"), 0, "made-comma"),
      ],
      pages,
      FIRST_FIELDS,
    );
    assert.isEmpty(result.faults);
    assert.isEmpty(result.doubts[0]);
    assert.deepInclude(result.doubts[1], {
      field: "output-power",
      reason: "other-quantity",
    });
  });

  it("takes a point on the recorded scanned page with doubt and marks a value outside plausible limits", function () {
    const scanned = input("made-scan");
    assert.deepEqual(scanned[0].pages[0]?.blocks, []);
    const blank = inspect(
      [reading("output-power", num("38", "mW"), 0, "made-scan")],
      scanned,
      FIRST_FIELDS,
    );
    assert.isEmpty(blank.faults);
    assert.deepInclude(blank.doubts[0], {
      field: "output-power",
      reason: "page-without-text",
    });
    const outlier = inspect(
      [reading("wavelength", num("99", "nm"), 3)],
      input("2412.07914"),
      FIRST_FIELDS,
    );
    assert.isEmpty(outlier.faults);
    assert.deepInclude(outlier.doubts[0], {
      field: "wavelength",
      reason: "outside-limits",
    });
  });

  it("reports every invalid field, including a wrong unit, missing unit, bad number, missing page and oversized label", function () {
    const invalid = [
      reading("unknown-field", num("86", "mW"), 3),
      reading("output-power", num("86", "J"), 3),
      reading("output-power", num("86", null), 3),
      reading("output-power", num("86", "mW"), 79),
      reading("output-power", num("Infinity", "mW"), 3),
      reading("output-power", num("86", "mW"), 3),
      reading("output-power", num("86", "mW"), 3),
    ];
    invalid[5].values["output-power"].place = null;
    invalid[6].values["gain-medium"] = {
      value: { kind: "text", text: "x".repeat(81) },
      place: invalid[6].values["output-power"].place,
    };
    assert.includeDeepMembers(
      inspect(invalid, input("2412.07914"), FIRST_FIELDS).faults,
      [
        { point: 0, field: "unknown-field", reason: "unknown-field" },
        { point: 1, field: "output-power", reason: "other-unit" },
        { point: 2, field: "output-power", reason: "no-unit" },
        { point: 3, field: "output-power", reason: "no-such-page" },
        { point: 4, field: "output-power", reason: "bad-number" },
        { point: 5, field: "output-power", reason: "no-place" },
        { point: 6, field: "gain-medium", reason: "too-long" },
      ],
    );
  });

  for (const [lower, higher] of [
    ["output-power", "launched-pump-power"],
    ["absorbed-pump-power", "launched-pump-power"],
    ["launched-pump-power", "incident-pump-power"],
    ["output-power", "pump-power"],
  ])
    it(`finds a contradiction when ${lower} exceeds ${higher}`, function () {
      const source = "made-comma";
      const pages = input(source);
      // Author-made readings isolate one comparison at a time.
      pages[0].pages[0]!.blocks = [{ type: "paragraph", text: "1 W and 2 W." }];
      const a = reading(lower, num("2", "W"), 0, source);
      const b = reading(higher, num("1", "W"), 0, source);
      const findings = (point: OperatingPoint) =>
        inspect([point], pages, FIRST_FIELDS)
          .doubts[0].filter(({ reason }) => reason === "contradiction")
          .map(({ field }) => field);
      assert.sameMembers(
        findings({ ...a, values: { ...a.values, ...b.values } }),
        [lower, higher],
      );
      a.values[lower].value = num("1", "W");
      assert.deepEqual(
        findings({ ...a, values: { ...a.values, ...b.values } }),
        [],
      );
    });

  it("finds contradictions within a point and respects overlapping and disjoint bounds", function () {
    const power = (number: string, sign: "=" | ">", end?: string) =>
      reading("output-power", num(number, "mW", sign, end), 0, "made-comma");
    const pump = reading(
      "absorbed-pump-power",
      num("726", "mW", "<"),
      0,
      "made-comma",
    );
    const overlap = power("102", "=", "800");
    const disjoint = power("800", ">");
    for (const item of [overlap, disjoint])
      Object.assign(item.values, pump.values);
    const actual = inspect(
      [power("102", "="), pump, overlap, disjoint],
      input("made-comma"),
      FIRST_FIELDS,
    );
    assert.isEmpty(actual.faults);
    for (const index of [0, 1, 2])
      assert.notInclude(
        actual.doubts[index].map(({ reason }) => reason),
        "contradiction",
      );
    assert.include(
      actual.doubts[3].map(({ reason }) => reason),
      "contradiction",
    );
  });
});

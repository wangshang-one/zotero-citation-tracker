import { assert } from "chai";
import {
  FIRST_FIELDS,
  LABEL_LENGTH,
  type FieldBody,
  type Value,
} from "../src/modules/paperData/contract";
import { readTyped, showValue } from "../src/modules/paperData/typedValue";
import type {
  ReadTyped,
  ShowValue,
  TypedFault,
} from "../src/modules/paperData/viewContract";
import { num } from "./paperDataFixtures";

const read: ReadTyped = readTyped;
const show: ShowValue = showValue;
const firstFields = Object.entries(FIRST_FIELDS);
type PrintedValue = Exclude<Value, { kind: "not-reported" }>;
const power = FIRST_FIELDS["output-power"];
const choice = FIRST_FIELDS["operation-mode"];
const text = FIRST_FIELDS["gain-medium"];
const plain: FieldBody = {
  name: "Plain",
  meaning: "A pure number",
  type: { kind: "number", quantity: "plain", unit: null, labels: [] },
};

const accepted: [string, FieldBody, PrintedValue][] = [
  [" 35mW ", power, num("35", "mW")],
  ["= 0.350 W", power, num("0.350", "W")],
  ["< 0.5 W", power, num("0.5", "W", "<")],
  ["> 0.5 W", power, num("0.5", "W", ">")],
  ["~ 0.5 W", power, num("0.5", "W", "~")],
  ["≈ 0.5 W", power, num("0.5", "W", "~")],
  ["＜　０．５　ｍＷ", power, num("0.5", "mW", "<")],
  ["1.2e3 mW", power, num("1.2e3", "mW")],
  ["1.2e-3 W", power, num("1.2e-3", "W")],
  ["1.2 × 10³ W", power, num("1.2e3", "W")],
  ["1.2·10³ W", power, num("1.2e3", "W")],
  ["1.2x10^3 W", power, num("1.2e3", "W")],
  ["1.2*10^-3 W", power, num("1.2e-3", "W")],
  ["１．２×１０⁻³ Ｗ", power, num("1.2e-3", "W")],
  ["10³ W", power, num("1e3", "W")],
  ["35–86 mW", power, num("35", "mW", "=", "86")],
  ["35—86 mW", power, num("35", "mW", "=", "86")],
  ["35-86 mW", power, num("35", "mW", "=", "86")],
  ["35 mW to 86 mW", power, num("35", "mW", "=", "86")],
  ["-3--1", plain, num("-3", null, "=", "-1")],
  ["1e-3-2e-3 W", power, num("1e-3", "W", "=", "2e-3")],
  ["-0.35", plain, num("-0.35", null)],
  ["0 W", power, num("0", "W")],
  ["20 ％", FIRST_FIELDS["slope-efficiency"], num("20", "%")],
  [
    "　Ｑ－ｓｗｉｔｃｈｅｄ　",
    choice,
    { kind: "choice", choice: "Q-switched" },
  ],
  ["  Nd : ＹＡＧ  ", text, { kind: "text", text: "Nd : ＹＡＧ" }],
  [
    "x".repeat(LABEL_LENGTH),
    text,
    { kind: "text", text: "x".repeat(LABEL_LENGTH) },
  ],
];
const faults: [string, FieldBody, TypedFault][] = [
  ...["1,064 W", "０，３５ W", "1,2–2 W"].map(
    (input): [string, FieldBody, TypedFault] => [input, power, "comma"],
  ),
  ...[
    "about 1 W",
    "<<1 W",
    "~>1 W",
    "+1 W",
    "-1 W",
    "1. W",
    ".1 W",
    "1.2.3 W",
    "1 2 W",
    "NaN W",
    "Infinity W",
    "0x10 W",
    "1e W",
    "1e3e2 W",
    "1×10 W",
    "1×10^ W",
    "1×10^3³ W",
    "1e999 W",
    "1e-999 W",
    "1e101 W",
    "1e-101 W",
    "1e98 kW",
    "86–35 mW",
    "35–35 mW",
    "<35–86 mW",
    "=35–86 mW",
    "1–2–3 W",
  ].map((input): [string, FieldBody, TypedFault] => [
    input,
    power,
    "bad-number",
  ]),
  ["35", power, "no-unit"],
  ["35–86", power, "no-unit"],
  ["35 s", power, "other-unit"],
  ["35 mW to 86 W", power, "other-unit"],
  ["35 W", plain, "other-unit"],
  ["not reported", choice, "unknown-choice"],
  ["CW extra", choice, "unknown-choice"],
  ["x".repeat(LABEL_LENGTH + 1), text, "too-long"],
];

const acceptedCases = accepted.map(([input, field, value]) => ({
  title: "reads " + JSON.stringify(input),
  input,
  field,
  value,
}));
const faultCases = faults.map(([input, field, reason]) => ({
  title:
    "refuses " + JSON.stringify(input) + " in " + field.name + " as " + reason,
  input,
  field,
  reason,
}));

describe("Paper typed values: what is printed is what is read", function () {
  for (const kind of ["amount", "range"] as const) {
    it(
      "limits the whole trimmed numeric " + kind + " to LABEL_LENGTH",
      function () {
        const unit = " mW";
        const end = kind === "range" ? "–" + "2".repeat(40) : "";
        const start = "1".repeat(LABEL_LENGTH - unit.length - end.length);
        const exact = start + end + unit;
        const tooLong = "1" + exact;
        assert.lengthOf(exact, LABEL_LENGTH);
        assert.lengthOf(tooLong, LABEL_LENGTH + 1);
        assert.equal(read("  " + exact + "  ", power).kind, "value");
        assert.deepEqual(read("  " + tooLong + "  ", power), {
          kind: "fault",
          reason: "too-long",
        });
      },
    );
  }

  for (const { title, input, field, value } of acceptedCases) {
    it(title, function () {
      assert.deepEqual(read(input, field), { kind: "value", value });
      assert.deepEqual(read(show(value), field), { kind: "value", value });
    });
  }

  for (const { title, input, field, reason } of faultCases) {
    it(title, function () {
      assert.deepEqual(read(input, field), { kind: "fault", reason });
    });
  }

  it("uses empty for whitespace, with no typed 'not reported' sentinel", function () {
    for (const field of [power, plain, choice, text]) {
      for (const input of ["", " ", "\t　 "])
        assert.deepEqual(read(input, field), { kind: "empty" });
    }
    assert.deepEqual(read("not reported", text), {
      kind: "value",
      value: { kind: "text", text: "not reported" },
    });
    assert.deepEqual(read("not reported", power), {
      kind: "fault",
      reason: "bad-number",
    });
  });

  for (const [object, field] of firstFields) {
    it("round-trips generated values of " + object, function () {
      const type = field.type;
      const samples: Exclude<Value, { kind: "not-reported" }>[] = [];
      if (type.kind === "choice") {
        samples.push(
          ...type.choices.map((choice) => ({
            kind: "choice" as const,
            choice,
          })),
        );
      } else if (type.kind === "text") {
        for (let n = 1; n <= LABEL_LENGTH; n++)
          samples.push({ kind: "text", text: "α".repeat(n) });
      } else {
        for (const digits of [
          "0",
          "1",
          "0.350",
          "1.2e3",
          "2e-3",
          "1e80",
          "8e-80",
        ]) {
          for (const sign of ["=", "<", ">", "~"] as const)
            samples.push(num(digits, type.unit, sign));
        }
        for (let n = 0; n < 10; n++)
          samples.push(num(String(n), type.unit, "=", String(n + 1)));
        if (type.quantity === "plain") samples.push(num("-4.2e-3", null));
      }
      assert.isNotEmpty(samples);
      for (const value of samples) {
        const printed = show(value);
        assert.deepEqual(
          read(printed, field),
          { kind: "value", value },
          printed,
        );
      }
    });
  }

  it("shows a bound, range and power with intelligible units", function () {
    assert.equal(show(num("0.5", "W", "<")), "< 0.5 W");
    assert.equal(show(num("35", "mW", "=", "86")), "35–86 mW");
    assert.equal(show(num("1.2e3", "Hz")), "1.2×10³ Hz");
  });
});

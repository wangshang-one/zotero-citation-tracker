import { assert } from "chai";
import {
  FIRST_FIELDS,
  type Compute,
  type Convert,
  type FieldBody,
  type Value,
  type Values,
} from "../src/modules/paperData/contract";
import {
  compute as computeValues,
  convert as convertValue,
} from "../src/modules/paperData/values";
import {
  cleanup,
  environment,
  num,
  now,
  point,
  prepared,
  submission,
  submit,
  askFor,
} from "./paperDataFixtures";

const convert: Convert = convertValue;
const compute: Compute = computeValues;

const held = (value: Value) => ({ value, place: null });
const fields = FIRST_FIELDS;
const custom = (
  quantity: "atomic-ratio" | "loss",
  unit: string,
): FieldBody => ({
  name: quantity,
  meaning: quantity,
  type: { kind: "number", quantity, unit, labels: [] },
});

describe("Paper data: units and computed quantities", function () {
  this.timeout(120_000);

  afterEach(cleanup);

  it("converts to base units with signs, bounds and complete unit tokens", function () {
    for (const [field, value, expected] of [
      ["output-power", num("1.02e2", "mW"), 0.102],
      ["output-power", num("2", "kW", ">"), 2000],
      ["pulse-duration", num("120", "fs", "<"), 120e-15],
      ["pulse-duration", num("5", "ps", "~"), 5e-12],
      ["pulse-duration", num("3", "ns"), 3e-9],
      ["repetition-rate", num("80", "MHz"), 80e6],
      ["repetition-rate", num("2", "GHz"), 2e9],
      ["pulse-energy", num("4", "pJ"), 4e-12],
      ["wavelength", num("1.03", "µm"), 1.03e-6],
      ["wavelength", num("1.03", "μm"), 1.03e-6],
      ["wavelength", num("1.03", "um"), 1.03e-6],
      ["wavelength", num("2", "cm"), 0.02],
      ["slope-efficiency", num("17.3", "%"), 17.3],
      ["beam-quality", num("1.4", null), 1.4],
    ] as const) {
      const converted = convert(value, fields[field]);
      assert.isNotNull(converted, field + " " + value.unit);
      assert.equal(converted!.sign, value.sign);
      assert.closeTo(converted!.value, expected, Math.abs(expected) * 1e-12);
    }
    const range = convert(num("100", "mW", "=", "200"), fields["output-power"]);
    assert.equal(range?.sign, "=");
    assert.closeTo(range!.value, 0.1, 1e-12);
    assert.closeTo(range!.to!, 0.2, 1e-12);
    assert.deepEqual(
      convert(num("4", "at.%"), custom("atomic-ratio", "at.%")),
      { sign: "=", value: 4 },
    );
    assert.deepEqual(convert(num("2", "dB/cm"), custom("loss", "dB/m")), {
      sign: "=",
      value: 200,
    });
    assert.isNull(convert(num("4", "%"), custom("atomic-ratio", "at.%")));
    assert.isNull(convert(num("1", "J"), fields["output-power"]));
    assert.isNull(convert(num("1", null), fields["output-power"]));
    assert.isNull(convert(num("1", "W"), fields["beam-quality"]));
    assert.isNull(convert({ kind: "not-reported" }, fields["output-power"]));
  });

  it("computes only from one point, using separate efficiency bases and a specified pulse shape", function () {
    const output = { "output-power": held(num("1", "W")) };
    const repetition = { "repetition-rate": held(num("2", "MHz")) };
    assert.isEmpty(compute(output, fields));
    assert.isEmpty(compute(repetition, fields));
    const values: Values = {
      ...output,
      ...repetition,
      "pulse-duration": held(num("10", "ns")),
      "incident-pump-power": held(num("5", "W")),
      "absorbed-pump-power": held(num("2", "W")),
      "optical-efficiency-incident": held(num("22", "%")),
      "optical-efficiency-absorbed": held(num("20", "%")),
      "optical-efficiency": held(num("90", "%")),
    };
    const result = compute(values, fields);
    assert.sameMembers(
      result.map(({ field }) => field),
      [
        "pulse-energy",
        "optical-efficiency-incident",
        "optical-efficiency-absorbed",
      ],
    );
    const energy = result.find(({ field }) => field === "pulse-energy")!;
    assert.closeTo(energy.value.value, 5e-7, 1e-16);
    assert.sameMembers(energy.from, ["output-power", "repetition-rate"]);
    const incident = result.find(
      ({ field }) => field === "optical-efficiency-incident",
    )!;
    const absorbed = result.find(
      ({ field }) => field === "optical-efficiency-absorbed",
    )!;
    assert.closeTo(incident.value.value, 20, 1e-10);
    assert.closeTo(absorbed.value.value, 50, 1e-10);
    assert.sameMembers(incident.from, ["output-power", "incident-pump-power"]);
    assert.sameMembers(absorbed.from, ["output-power", "absorbed-pump-power"]);
    assert.isFalse(incident.differs);
    assert.isTrue(absorbed.differs);
    for (const [choice, factor] of [
      ["gaussian", 2 * Math.sqrt(Math.log(2) / Math.PI)],
      ["sech2", Math.acosh(Math.SQRT2)],
    ] as const) {
      const peak = compute(
        { ...values, "pulse-shape": held({ kind: "choice", choice }) },
        fields,
      ).find(({ field }) => field === "peak-power")!;
      assert.closeTo(peak.value.value, 50 * factor, 1e-8);
      assert.includeMembers(peak.from, [
        "output-power",
        "repetition-rate",
        "pulse-duration",
        "pulse-shape",
      ]);
    }
  });

  it("retains bounds when it computes from bounded values", function () {
    const energy = (output: Value, frequency: Value) =>
      compute(
        { "output-power": held(output), "repetition-rate": held(frequency) },
        fields,
      ).find(({ field }) => field === "pulse-energy")?.value;
    const upper = energy(num("1", "W", "<"), num("2", "MHz"));
    assert.isDefined(upper);
    assert.equal(upper!.sign, "<");
    assert.closeTo(upper!.value, 5e-7, 1e-16);
    const reciprocated = energy(num("1", "W"), num("2", "MHz", ">"));
    assert.isDefined(reciprocated);
    assert.equal(reciprocated!.sign, "<");
    assert.closeTo(reciprocated!.value, 5e-7, 1e-16);
    const range = energy(num("1", "W", "=", "2"), num("2", "MHz", "=", "4"));
    assert.isDefined(range);
    assert.equal(range!.sign, "=");
    assert.closeTo(range!.value, 2.5e-7, 1e-16);
    assert.closeTo(range!.to!, 1e-6, 1e-16);
    assert.isUndefined(
      energy(num("1", "W", "<"), num("2", "MHz", "<")),
      "the two limits leave no usable bound",
    );
  });

  it("keeps a computed closed range that begins at zero", function () {
    const energy = pulseEnergy(num("0", "W", "=", "2"), num("1", "MHz"));
    assert.deepEqual(energy, { sign: "=", value: 0, to: 2e-6 });
  });

  it("carries strict bounds but omits a quotient that needs an inclusive one-sided bound", function () {
    assert.deepEqual(pulseEnergy(num("2", "W"), num("1", "MHz", "<")), {
      sign: ">",
      value: 2e-6,
    });
    assert.deepEqual(pulseEnergy(num("2", "W"), num("1", "MHz", ">")), {
      sign: "<",
      value: 2e-6,
    });
    assert.isUndefined(
      pulseEnergy(num("1", "W", "=", "2"), num("0", "MHz", "=", "1")),
    );
  });

  it("omits approximate values combined with a strict bound or a range", function () {
    assert.isUndefined(pulseEnergy(num("10", "W", "~"), num("10", "Hz", ">")));
    assert.isUndefined(
      pulseEnergy(num("10", "W", "~"), num("10", "Hz", "=", "20")),
    );
    assert.deepEqual(pulseEnergy(num("10", "W", "~"), num("10", "Hz", "~")), {
      sign: "~",
      value: 1,
    });
    assert.deepEqual(pulseEnergy(num("10", "W", "~"), num("10", "Hz")), {
      sign: "~",
      value: 1,
    });

    assert.deepEqual(
      {
        zeroWithRange: pulseEnergy(
          num("0", "W", "~"),
          num("1", "MHz", "=", "2"),
        ),
        zeroWithBound: pulseEnergy(num("0", "W", "~"), num("10", "Hz", ">")),
        approximateDivisor: pulseEnergy(
          num("1", "W", "=", "2"),
          num("10", "Hz", "~"),
        ),
      },
      {
        zeroWithRange: undefined,
        zeroWithBound: undefined,
        approximateDivisor: undefined,
      },
    );
  });

  it("keeps reported values and the provenance of a computed value from an unchecked row", async function () {
    const { store, dataset } = await prepared(await environment());
    await askFor(store, dataset, [
      "output-power",
      "repetition-rate",
      "pulse-energy",
    ]);
    const current = now();
    current.pages[0].pages[0]!.blocks.push(
      { type: "paragraph", text: "Repetition rate: 2 MHz." },
      { type: "paragraph", text: "Pulse energy: 90 nJ." },
    );
    const draft = point();
    const place = draft.values["output-power"].place;
    draft.values["repetition-rate"] = { value: num("2", "MHz"), place };
    draft.values["pulse-energy"] = { value: num("90", "nJ"), place };
    await submit(store, submission([draft]), current);
    const [row] = (await store.rows(dataset)).rows;
    assert.equal(row.state, "not-checked");
    assert.deepEqual(
      row.point.values["pulse-energy"],
      draft.values["pulse-energy"],
    );
    const result = compute(row.point.values, fields).find(
      ({ field }) => field === "pulse-energy",
    )!;
    assert.sameMembers(result.from, ["output-power", "repetition-rate"]);
    assert.isTrue(result.differs);
    assert.closeTo(result.value.value, 51e-9, 1e-18);
    assert.deepEqual((await store.rows(dataset)).rows, [row]);
  });
});

function pulseEnergy(power: Value, rate: Value) {
  return compute(
    { "output-power": held(power), "repetition-rate": held(rate) },
    fields,
  ).find(({ field }) => field === "pulse-energy")?.value;
}

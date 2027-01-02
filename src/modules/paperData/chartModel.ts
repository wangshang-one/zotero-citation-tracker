import type { Converted, FieldBody, ObjectId, Row, RowState } from "./contract";
import { compute, convert, unitFactor } from "./values";
import type {
  AxisOf,
  ChartOf,
  ChartView,
  Extent,
  FirstChart,
  Mark,
  NotDrawn,
  OnAxis,
  SnapshotOf,
  ValueOf,
  YearOf,
} from "./viewContract";

export function fieldState(
  row: Parameters<ValueOf>[0],
  id: ObjectId,
): RowState {
  if (row.checkedBefore && !row.added.includes(id)) return "checked";
  if (row.doubts.some(({ field }) => field === id || field === null))
    return "doubtful";
  return row.state === "doubtful" ? "not-checked" : row.state;
}
export const valueOf: ValueOf = (row, field, fields) => {
  const { values } = row.point;
  const stateOf = (id: ObjectId) => fieldState(row, id);
  const value = Object.hasOwn(values, field) ? values[field].value : null;
  const calculated = compute(values, fields).find((one) => one.field === field);
  let computed = null;
  // Nothing stands for what the paper leaves open, or for what is not understood.
  if (calculated && !row.locked && value?.kind !== "open") {
    const states = calculated.from.map(stateOf);
    const state: RowState = states.includes("doubtful")
      ? "doubtful"
      : states.every((state) => state === "checked")
        ? "checked"
        : "not-checked";
    computed = { ...calculated, state };
  }
  return {
    reported:
      value && value.kind !== "not-reported" && value.kind !== "open"
        ? { value, state: stateOf(field) }
        : null,
    computed,
  };
};

export const firstChart: FirstChart = (body, fields) => {
  if (
    body.fields.includes("output-power") &&
    fields["output-power"]?.type.kind === "number"
  )
    return {
      x: "year",
      y: "output-power",
      unit: "W",
      scale: "log",
      group: null,
    };
  for (const y of body.fields) {
    const field = Object.hasOwn(fields, y) ? fields[y] : null;
    if (field?.type.kind === "number")
      return {
        x: "year",
        y,
        unit: field.type.unit,
        scale: "linear",
        group: null,
      };
  }
  return null;
};

function extentOf(value: Converted, factor: number): Extent | null {
  const at = value.value / factor;
  if (!Number.isFinite(at) || (at === 0 && value.value !== 0)) return null;
  if (value.to !== undefined && value.to !== value.value) {
    const to = value.to / factor;
    if (!Number.isFinite(to) || to <= at || (to === 0 && value.to !== 0))
      return null;
    return { kind: "range", from: at, to };
  }
  if (value.sign === "<") return { kind: "below", end: at };
  if (value.sign === ">") return { kind: "above", end: at };
  return { kind: "point", at, about: value.sign === "~" };
}

function coordinate(
  row: Row,
  id: ObjectId,
  fields: Record<ObjectId, FieldBody>,
  axis: "x" | "y",
  unit?: string | null,
): Mark["x"] | NotDrawn {
  const { reported, computed } = valueOf(row, id, fields);
  if (!reported && !computed) return axis === "x" ? "no-x" : "no-y";
  const field = Object.hasOwn(fields, id) ? fields[id] : null;
  if (field?.type.kind !== "number") return "no-number";
  const axisUnit = unit === undefined ? field.type.unit : unit;
  const { quantity } = field.type;
  const factor =
    axisUnit === null
      ? quantity === "plain"
        ? 1
        : null
      : unitFactor(axisUnit, quantity);
  const value = reported ? convert(reported.value, field) : computed?.value;
  const extent = value && factor !== null ? extentOf(value, factor) : null;
  return extent ? { extent, computed: !reported } : "no-number";
}

function ends(extent: Extent): [number, number] {
  switch (extent.kind) {
    case "point":
      return [extent.at, extent.at];
    case "range":
      return [extent.from, extent.to];
    default:
      return [extent.end, extent.end];
  }
}

export const snapshotOf: SnapshotOf = (row, papers) =>
  papers.find(({ paper }) => paper === row.paper)?.snapshot ?? row.snapshot;

export const yearOf: YearOf = (snapshot) => {
  const year = snapshot?.year ?? null;
  return year !== null && Number.isInteger(year) && year >= 1 && year <= 9999
    ? year
    : null;
};

function yearOnAxis(year: number | null): Mark["x"] | "no-year" {
  if (year === null) return "no-year";
  return { extent: { kind: "point", at: year, about: false }, computed: false };
}

function groupName(
  row: Row,
  id: ObjectId | null,
  fields: Record<ObjectId, FieldBody>,
): string | null {
  if (id === null) return null;
  const value = valueOf(row, id, fields).reported?.value;
  if (value?.kind === "choice") return value.choice;
  return value?.kind === "text" ? value.text : null;
}

export const chartOf: ChartOf = (rows, chart, fields, papers) => {
  const drawn: { mark: Mark; name: string | null }[] = [];
  const counts = new Map<string, number>();
  const notDrawn: ChartView["notDrawn"] = [];
  const groups: ChartView["groups"] = [];
  for (const row of rows) {
    const x =
      chart.x === "year"
        ? yearOnAxis(yearOf(snapshotOf(row, papers)))
        : coordinate(row, chart.x, fields, "x");
    const y = coordinate(row, chart.y, fields, "y", chart.unit);
    const { object, entry, paper, state } = row;
    // The order of NotDrawn applies across both axes.
    if (x === "no-x") notDrawn.push({ object, reason: x });
    else if (y === "no-y") notDrawn.push({ object, reason: y });
    else if (x === "no-year") notDrawn.push({ object, reason: x });
    else if (
      typeof y !== "string" &&
      chart.scale === "log" &&
      ends(y.extent)[0] <= 0
    )
      notDrawn.push({ object, reason: "not-on-log" });
    else if (typeof x === "string" || typeof y === "string")
      notDrawn.push({ object, reason: "no-number" });
    else {
      const name = groupName(row, chart.group, fields);
      if (name !== null) counts.set(name, (counts.get(name) ?? 0) + 1);
      drawn.push({
        mark: { object, entry, paper, state, x, y, group: null },
        name,
      });
    }
  }
  if (chart.group !== null) {
    const names = [...counts]
      .sort(
        ([a, aCount], [b, bCount]) =>
          bCount - aCount || (a < b ? -1 : a > b ? 1 : 0),
      )
      .slice(0, 3)
      .map(([name]) => name);
    groups.push(...names.map((name) => ({ kind: "value" as const, name })));
    const other = groups.length;
    if (counts.size > names.length) groups.push({ kind: "other" });
    const unspecified = groups.length;
    if (drawn.some(({ name }) => name === null))
      groups.push({ kind: "unspecified" });
    for (const { mark, name } of drawn) {
      const index = name === null ? unspecified : names.indexOf(name);
      mark.group = index === -1 ? other : index;
    }
  }
  // Sort is stable, so ties stay in row order.
  const marks = drawn
    .map(({ mark }) => mark)
    .sort(
      (a, b) =>
        ends(a.x.extent)[0] - ends(b.x.extent)[0] ||
        ends(a.y.extent)[0] - ends(b.y.extent)[0],
    );
  return { chart, marks, notDrawn, groups };
};

export const onAxis: OnAxis = (value, { low, high, scale }) => {
  if (scale === "log") {
    const start = Math.log10(low);
    return (Math.log10(value) - start) / (Math.log10(high) - start);
  }
  return (value - low) / (high - low);
};

export const axisOf: AxisOf = (extents, scale, whole = false, room = 0) => {
  let min = Infinity;
  let max = -Infinity;
  for (const extent of extents) {
    const [low, high] = ends(extent);
    min = Math.min(min, low);
    max = Math.max(max, high);
  }
  if (scale === "log") {
    const least = Math.log10(min);
    const most = Math.log10(max);
    const margin = Math.max(0.5, (most - least) / 10);
    // A computed boundary can miss an integral decade by floating-point roundoff.
    const tolerance =
      2 * Number.EPSILON * Math.max(1, Math.abs(least), Math.abs(most));
    const snap = (boundary: number) => {
      const nearest = Math.round(boundary);
      return Math.abs(boundary - nearest) <= tolerance ? nearest : boundary;
    };
    const start = Math.floor(snap(least - margin));
    const finish = Math.ceil(snap(most + margin));
    const stride = Math.ceil((finish - start) / 8);
    const ticks = [];
    for (let power = start; power < finish; power += stride)
      ticks.push(10 ** power);
    const high = 10 ** finish;
    const tail = (finish - start) % stride;
    if (tail === 0 || tail >= stride / 2) ticks.push(high);
    return { low: ticks[0], high, scale, ticks };
  }

  const size = Math.max(Math.abs(min), Math.abs(max));
  const span = max - min;
  if (whole && span === 0)
    return {
      low: min - 1,
      high: min + 1,
      scale,
      ticks: [min - 1, min, min + 1],
    };
  const padding = Math.max(
    (span || size || 1) * 0.05,
    size * 1e-12,
    whole ? 1 : 0,
  );
  const start = min - padding;
  const finish = max + padding;
  const roughStep = (finish - start) / 5;
  const power = 10 ** Math.floor(Math.log10(roughStep));
  const stride =
    [1, 2, 5]
      .map((multiple) => multiple * power)
      .find((step) => step >= roughStep) ?? 10 * power;
  const tickStep = whole ? Math.max(1, stride) : stride;
  let first = Math.floor((min >= 0 ? Math.max(0, start) : start) / tickStep);
  let last = Math.ceil(finish / tickStep);
  const lowOf = (high: number) => {
    if (first !== 0 || min < 0) return first * tickStep;
    const needed = (room * high - min) / (1 - room);
    return min < high / 20 || needed > 0 ? -Math.max(high * 0.05, needed) : 0;
  };
  let low = lowOf(last * tickStep);
  let high = last * tickStep;
  // Extending one end increases the room required at the other end.
  if (room) {
    const short = () => (room - 4 * Number.EPSILON) * (high - low);
    while (min - low < short() || high - max < short()) {
      if (min - low < short()) first--;
      if (high - max < short()) last++;
      high = last * tickStep;
      low = lowOf(high);
    }
  }
  const ticks = [];
  for (let index = first; index <= last; index++) ticks.push(index * tickStep);
  return { low, high, scale, ticks };
};

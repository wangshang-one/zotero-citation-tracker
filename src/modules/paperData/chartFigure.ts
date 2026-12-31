import { htmlElement } from "../windowDom";
import { axisOf, onAxis } from "./chartModel";
import { raised } from "./typedValue";
import type {
  AxisTexts,
  ChartView,
  DrawFigure,
  Extent,
  Figure,
  FigureFile,
  Frame,
  Mark,
  MarksAt,
} from "./viewContract";

const SVG = "http://www.w3.org/2000/svg";
export const FIGURE_WIDTH = 980;
export const FIGURE_HEIGHT = 700;
const FONT = "Arial, Helvetica, sans-serif";
const TEXT = 16;
const MARK_ROOM = 22;
const OTHER = { colour: "other", points: "0,-7 7,6 -7,6" };
const UNSPECIFIED = {
  colour: "unspecified",
  points: "-2,-7 2,-7 2,-2 7,-2 7,2 2,2 2,7 -2,7 -2,2 -7,2 -7,-2 -2,-2",
};
const GROUPS = [
  { colour: "first", kind: "circle" },
  { colour: "second", kind: "rect" },
  { colour: "third", points: "0,-7 7,0 0,7 -7,0" },
] as const;
type Brush = { colour: string; edge: string } & (
  { kind: "circle" | "rect" } | { points: string }
);
type Axis = ReturnType<typeof axisOf>;
type Spot = { x: number; y: number };
type Line = Figure["marks"][number]["lines"][number];

function svgElement(
  owner: SVGElement,
  tag: string,
  attributes: Record<string, string | number>,
) {
  const node = owner.ownerDocument!.createElementNS(
    SVG,
    tag,
  ) as unknown as SVGElement;
  for (const [name, value] of Object.entries(attributes))
    node.setAttribute(name, String(value));
  owner.append(node);
  return node;
}

const orderOf = (number: number) =>
  Number(number.toExponential().split("e")[1]);

function axisLabels({ ticks, scale }: Axis, whole = false) {
  const size = Math.max(...ticks.map(Math.abs));
  if (scale === "log") {
    const plain = ticks[0] >= 0.001 && size <= 10000;
    return ticks.map((tick) => {
      const exponent = Math.round(Math.log10(tick));
      return plain
        ? { text: tick.toFixed(Math.max(0, -exponent)), power: "" }
        : { text: "10", power: String(exponent) };
    });
  }
  // Axis steps have one significant digit. Subtraction of nearby ticks can
  // introduce noise, especially when an axis is far from zero.
  const step = Number((ticks[1] - ticks[0]).toPrecision(4));
  const plain = whole || (size <= 10000 && step >= 0.001);
  const exponent = plain ? 0 : orderOf(size);
  const decimals = whole ? 0 : Math.max(0, exponent - orderOf(step));
  return ticks.map((tick) =>
    tick === 0 && !plain
      ? { text: "0", power: "" }
      : {
          text:
            (tick / 10 ** exponent).toFixed(decimals) + (plain ? "" : " × 10"),
          power: plain ? "" : String(exponent),
        },
  );
}

export const axisTexts: AxisTexts = (axis, whole) =>
  axisLabels(axis, whole).map(({ text, power }) => text + raised(power));

function minorTicks(axis: Axis, whole: boolean) {
  const { ticks, low, high } = axis;
  if (axis.scale === "log") {
    const start = Math.round(Math.log10(low));
    const finish = Math.round(Math.log10(high));
    if (ticks.length !== finish - start + 1) return [];
    return ticks
      .slice(0, -1)
      .flatMap((tick) => Array.from({ length: 8 }, (_, i) => (i + 2) * tick));
  }
  if (whole && high - Math.ceil(low) <= 40) {
    const major = new Set(ticks);
    return Array.from(
      { length: high - Math.ceil(low) + 1 },
      (_, i) => Math.ceil(low) + i,
    ).filter((year) => !major.has(year));
  }
  return ticks.slice(1).flatMap((tick, i) => {
    const middle = (ticks[i] + tick) / 2;
    return !whole || Number.isInteger(middle) ? [middle] : [];
  });
}

function glyph(owner: SVGElement, { x, y }: Spot, brush: Brush, scale: number) {
  const paint = {
    fill: brush.colour,
    stroke: brush.edge,
    "stroke-width": 1.2,
    "stroke-linejoin": "round",
    transform: `translate(${x} ${y}) scale(${scale})`,
  };
  if ("points" in brush)
    svgElement(owner, "polygon", { ...paint, points: brush.points });
  else if (brush.kind === "circle")
    svgElement(owner, "circle", { ...paint, r: 5.5 });
  else
    svgElement(owner, "rect", {
      ...paint,
      x: -5,
      y: -5,
      width: 10,
      height: 10,
      rx: 1,
    });
}

const lineOf = (a: Spot, b: Spot): Line => ({
  x1: a.x,
  y1: a.y,
  x2: b.x,
  y2: b.y,
});

function intersection(a: Frame, b: Frame) {
  return (
    a.left <= b.right &&
    a.right >= b.left &&
    a.top <= b.bottom &&
    a.bottom >= b.top
  );
}

function symbolOf(groups: ChartView["groups"], index: number | null) {
  const kind = index === null ? undefined : groups[index]?.kind;
  if (kind === "other") return OTHER;
  if (kind === "unspecified") return UNSPECIFIED;
  return GROUPS[index ?? 0] ?? GROUPS[0];
}

function pixels(extent: Extent, project: (value: number) => number) {
  if (extent.kind === "range")
    return [project(extent.from), project(extent.to)];
  return [project(extent.kind === "point" ? extent.at : extent.end)];
}

function drawMark(
  owner: SVGElement,
  frame: Frame,
  mark: Mark,
  brush: Brush,
  x: number[],
  y: number[],
) {
  const shape = svgElement(owner, "g", {}) as SVGGElement;
  const at = { x: (x[0] + x.at(-1)!) / 2, y: (y[0] + y.at(-1)!) / 2 };
  const lines: Line[] = [];
  const painted: Frame[] = [];
  const record = (a: Spot, b: Spot, room: number) =>
    painted.push({
      left: Math.min(a.x, b.x) - room,
      right: Math.max(a.x, b.x) + room,
      top: Math.min(a.y, b.y) - room,
      bottom: Math.max(a.y, b.y) + room,
    });
  const ink = (a: Spot, b: Spot, width: number) => {
    svgElement(shape, "line", {
      ...lineOf(a, b),
      stroke: brush.colour,
      "stroke-width": width,
    });
    record(a, b, width / 2);
  };
  const form = (p: Spot, scale: number) => {
    glyph(shape, p, brush, scale);
    record(
      p,
      p,
      ("points" in brush ? 7.6 : brush.kind === "circle" ? 6.1 : 5.6) * scale,
    );
  };
  const isRange = x.length === 2 || y.length === 2;
  for (const [extent, coordinates, along, across, low, high] of [
    [mark.x.extent, x, "x", "y", frame.left, frame.right],
    [mark.y.extent, y, "y", "x", frame.top, frame.bottom],
  ] as const) {
    const spot = (value: number, offset = 0) => ({
      ...at,
      [along]: value,
      [across]: at[across] + offset,
    });
    if (extent.kind === "range") {
      const [from, to] = coordinates;
      ink(spot(from), spot(to), 2.2);
      lines.push(lineOf(spot(from), spot(to)));
      for (const end of coordinates) ink(spot(end, -6), spot(end, 6), 2.2);
    } else if (extent.kind === "below" || extent.kind === "above") {
      const positive = (extent.kind === "above") === (along === "x");
      const direction = positive ? 1 : -1;
      const end =
        at[along] +
        direction *
          Math.min(34, Math.abs((positive ? high : low) - at[along]) - 1);
      const length = Math.abs(end - at[along]);
      const head =
        end - direction * Math.min(7, (length - (isRange ? 2 : 10)) / 2);
      const tip = spot(end);
      ink(at, tip, 2);
      lines.push(lineOf(at, tip));
      const wings = [spot(head, -5), tip, spot(head, 5)];
      svgElement(shape, "polyline", {
        points: wings.map(({ x, y }) => `${x},${y}`).join(" "),
        fill: "none",
        stroke: brush.colour,
        "stroke-width": 2,
        "stroke-linejoin": "round",
      });
      record(wings[0], wings[1], 1);
      record(wings[2], wings[1], 1);
    }
  }
  if (isRange) {
    if (x.length === 2) for (const end of x) form({ x: end, y: at.y }, 0.625);
    if (y.length === 2) for (const end of y) form({ x: at.x, y: end }, 0.625);
  } else form(at, 1.25);
  if (!lines.length) lines.push(lineOf(at, at));
  return { object: mark.object, entry: mark.entry, shape, at, lines, painted };
}

export const groupLabel = (group: ChartView["groups"][number]) =>
  group.kind === "value"
    ? group.name
    : group.kind === "other"
      ? "Other"
      : "Unspecified";

function xmlText(text: string) {
  return Array.from(text, (character) => {
    const code = character.codePointAt(0)!;
    if (code < 32 && code !== 9 && code !== 10 && code !== 13)
      return String.fromCharCode(0x2400 + code);
    if (
      (code >= 0xd800 && code <= 0xdfff) ||
      code === 0xfffe ||
      code === 0xffff
    )
      return "\ufffd";
    return character;
  }).join("");
}

function wrap(name: string) {
  const lines: string[] = [];
  let letters = Array.from(name);
  while (letters.length > 40) {
    const space = letters.lastIndexOf(" ", 40);
    const cut = space > 0 ? space : 40;
    lines.push(letters.slice(0, cut).join(""));
    letters = letters.slice(cut + (space > 0 ? 1 : 0));
  }
  lines.push(letters.join(""));
  return lines;
}

export const drawFigure: DrawFigure = (
  document,
  { chart, marks, groups },
  fields,
) => {
  const styles = document.defaultView!.getComputedStyle(
    document.documentElement!,
  )!;
  const paint = (name: string) =>
    styles.getPropertyValue(`--ct-figure-${name}`).trim();
  const paper = paint("paper");
  const ink = paint("ink");
  const brush = (index: number | null): Brush => {
    const symbol = symbolOf(groups, index);
    return { ...symbol, colour: paint(symbol.colour), edge: paper };
  };
  const svg = document.createElementNS(SVG, "svg") as unknown as SVGSVGElement;
  for (const [key, value] of Object.entries({
    viewBox: `0 0 ${FIGURE_WIDTH} ${FIGURE_HEIGHT}`,
    width: "160mm",
    height: `${(160 * FIGURE_HEIGHT) / FIGURE_WIDTH}mm`,
    "font-family": FONT,
    "font-size": TEXT,
    "font-weight": "400",
    fill: ink,
  }))
    svg.setAttribute(key, String(value));
  const context = htmlElement(document, "canvas").getContext(
    "2d",
  ) as unknown as CanvasRenderingContext2D;
  const widthOf = (text: string, size = TEXT, italic = false) => {
    context.font = `${italic ? "italic " : ""}${size}px ${FONT}`;
    return context.measureText(text).width;
  };
  const labelWidth = ({ text, power }: { text: string; power: string }) =>
    widthOf(text) + widthOf(power, 11);
  const year = chart.x === "year";
  const frame = { left: 86, right: 958, top: 20, bottom: 634 };
  const xExtents = marks.map(({ x }) => x.extent);
  const yExtents = marks.map(({ y }) => y.extent);
  const layOutAxes = () => {
    const y = axisOf(
      yExtents,
      chart.scale,
      false,
      MARK_ROOM / (frame.bottom - frame.top),
    );
    const yLabels = axisLabels(y);
    frame.left = Math.max(86, 45 + Math.max(...yLabels.map(labelWidth)));
    const x = axisOf(
      xExtents,
      "linear",
      year,
      MARK_ROOM / (frame.right - frame.left),
    );
    return { axes: { x, y }, labels: { x: axisLabels(x, year), y: yLabels } };
  };
  let { axes, labels } = layOutAxes();
  svgElement(svg, "rect", {
    x: 0,
    y: 0,
    width: FIGURE_WIDTH,
    height: FIGURE_HEIGHT,
    fill: paper,
  });

  const x = (value: number) =>
    frame.left + onAxis(value, axes.x) * (frame.right - frame.left);
  const y = (value: number) =>
    frame.bottom - onAxis(value, axes.y) * (frame.bottom - frame.top);
  const shapes = svgElement(svg, "g", {});
  const drawMarks = () =>
    marks.map((mark) =>
      drawMark(
        shapes,
        frame,
        mark,
        brush(mark.group),
        pixels(mark.x.extent, x),
        pixels(mark.y.extent, y),
      ),
    );
  let drawn = drawMarks();
  const entries = groups.map((group) => ({
    lines: wrap(xmlText(groupLabel(group))),
    italic: group.kind !== "value",
  }));
  if (entries.length) {
    const width =
      46 +
      Math.max(
        ...entries.flatMap(({ lines, italic }) =>
          lines.map((line) => widthOf(line, TEXT, italic)),
        ),
      );
    const height =
      18 +
      entries.reduce(
        (size, { lines }) => size + 25 + (lines.length - 1) * 18,
        0,
      );
    const corners = [
      [frame.left + 8, frame.top + 7],
      [frame.right - width - 8, frame.top + 7],
      [frame.left + 8, frame.bottom - height - 7],
      [frame.right - width - 8, frame.bottom - height - 7],
    ];
    const corner = corners.find(
      ([left, top]) =>
        !drawn.some(({ painted }) =>
          painted.some((box) =>
            intersection(box, {
              left,
              right: left + width,
              top,
              bottom: top + height,
            }),
          ),
        ),
    );
    if (!corner) {
      frame.top += height;
      ({ axes, labels } = layOutAxes());
      shapes.replaceChildren();
      drawn = drawMarks();
    }
    const [left, top] = corner ?? [frame.left + 8, 7];
    const legend = svgElement(svg, "g", { "font-size": TEXT });
    let baseline = top + 26;
    for (const [i, { lines, italic }] of entries.entries()) {
      glyph(legend, { x: left + 18, y: baseline - 5.5 }, brush(i), 1.25);
      for (const [n, line] of lines.entries()) {
        const text = svgElement(legend, "text", {
          x: left + 34,
          y: baseline + n * 18,
          "font-style": italic ? "italic" : "normal",
        });
        text.setAttributeNS(
          "http://www.w3.org/XML/1998/namespace",
          "xml:space",
          "preserve",
        );
        text.textContent = line;
      }
      baseline += 25 + (lines.length - 1) * 18;
    }
  }

  const ticks = svgElement(svg, "g", { stroke: ink, "stroke-width": 1.3 });
  svg.insertBefore(ticks, shapes);
  svgElement(ticks, "rect", {
    x: frame.left,
    y: frame.top,
    width: frame.right - frame.left,
    height: frame.bottom - frame.top,
    fill: "none",
  });
  const numbers = svgElement(svg, "g", { "font-size": TEXT });
  for (const direction of ["x", "y"] as const) {
    const axis = axes[direction];
    const across = direction === "x";
    const tick = (value: number, length: number) => {
      if (across) {
        const at = x(value);
        svgElement(ticks, "line", {
          x1: at,
          x2: at,
          y1: frame.top,
          y2: frame.top + length,
        });
        svgElement(ticks, "line", {
          x1: at,
          x2: at,
          y1: frame.bottom,
          y2: frame.bottom - length,
        });
      } else {
        const at = y(value);
        svgElement(ticks, "line", {
          x1: frame.left,
          x2: frame.left + length,
          y1: at,
          y2: at,
        });
        svgElement(ticks, "line", {
          x1: frame.right,
          x2: frame.right - length,
          y1: at,
          y2: at,
        });
      }
    };
    for (const value of minorTicks(axis, across && year)) tick(value, 4);
    for (const [i, value] of axis.ticks.entries()) {
      tick(value, 8);
      const label = labels[direction][i];
      const at = across ? x(value) : frame.left - 9;
      const right = FIGURE_WIDTH - 3;
      // Measure proximity to the edge, then let SVG align the rendered width.
      const nearRight = across && at + labelWidth(label) / 2 > right;
      const text = svgElement(numbers, "text", {
        x: nearRight ? right : at,
        y: across ? frame.bottom + 22 : y(value) + 5.5,
        "text-anchor": across && !nearRight ? "middle" : "end",
      });
      text.textContent = label.text;
      if (label.power)
        svgElement(text, "tspan", { "font-size": 11, dy: -6 }).textContent =
          label.power;
    }
  }
  const title = (id: string, unit: string | null) =>
    xmlText(fields[id].name + (unit ? ` (${unit})` : ""));
  const type = fields[chart.x]?.type;
  const xTitle = year
    ? "Year"
    : title(chart.x, type?.kind === "number" ? type.unit : null);
  const yTitle = title(chart.y, chart.unit);
  const fontSize = (text: string, space: number) =>
    Math.min(18, (18 * space) / widthOf(text, 18));
  svgElement(svg, "text", {
    x: (frame.left + frame.right) / 2,
    y: 686,
    "font-size": fontSize(xTitle, frame.right - frame.left),
    "text-anchor": "middle",
  }).textContent = xTitle;
  svgElement(svg, "text", {
    transform: `translate(24 ${(frame.top + frame.bottom) / 2}) rotate(-90)`,
    "font-size": fontSize(yTitle, frame.bottom - frame.top),
    "text-anchor": "middle",
  }).textContent = yTitle;
  return {
    svg,
    frame,
    marks: drawn.map(({ object, entry, shape, at, lines }) => ({
      object,
      entry,
      shape,
      at,
      lines,
    })),
  };
};

function distance({ x, y }: Spot, { x1, y1, x2, y2 }: Line) {
  const dx = x2 - x1,
    dy = y2 - y1;
  const length = dx * dx + dy * dy;
  const t = length
    ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / length))
    : 0;
  return Math.hypot(x - x1 - t * dx, y - y1 - t * dy);
}

export const marksAt: MarksAt = ({ marks }, place, reach) =>
  marks
    .map(({ lines }, index) => ({
      index,
      distance: Math.min(...lines.map((line) => distance(place, line))),
    }))
    .filter((mark) => mark.distance <= reach)
    .sort((a, b) => a.distance - b.distance)
    .map(({ index }) => index);

export const figureFile: FigureFile = ({ svg }) => {
  const window = svg.ownerDocument!.defaultView as Window & typeof globalThis;
  return (
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    new window.XMLSerializer().serializeToString(svg)
  );
};

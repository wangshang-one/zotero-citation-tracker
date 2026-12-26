import { assert } from "chai";
import {
  dateAngle,
  graphRings,
  graphYear,
  placeGraphNodes,
  placeFreeNodes,
  graphEdgePath,
  graphEdgeCurve,
  type GraphLayoutNode,
  type GraphPoint,
} from "../src/modules/citationGraphLayout";

const node = (
  id: string,
  depth: number,
  parent?: string,
  date?: string,
): GraphLayoutNode => ({ id, depth, parent, date });
const distance = (a: GraphPoint, b: GraphPoint) =>
  Math.hypot(a.x - b.x, a.y - b.y);
const angle = (point: GraphPoint) => Math.atan2(point.y, point.x);

describe("Citation graph initial geometry", function () {
  it("places a sparse ring's works at their dates' angles and a crowded one evenly", function () {
    // Two dated works a half year apart sit at the top and the bottom.
    const sparse = placeGraphNodes(
      [
        node("W1", 0, undefined, "2020-06-01"),
        node("jan", 1, undefined, "2021-01-01"),
        node("jul", 1, undefined, "2021-07-02"),
      ],
      "W1",
      new Map(),
      2020,
    );
    assert.closeTo(angle(sparse.get("jan")!), -Math.PI / 2, 0.02);
    assert.closeTo(angle(sparse.get("jul")!), Math.PI / 2, 0.05);
    assert.closeTo(dateAngle("2021-01-01")!, -Math.PI / 2, 1e-9);
    assert.isUndefined(dateAngle(undefined));
    // Sixty works of one month would collide at their dates: even spread.
    const crowded = placeGraphNodes(
      [
        node("W1", 0, undefined, "2020-06-01"),
        ...Array.from({ length: 60 }, (_, i) =>
          node(`m${i}`, 1, undefined, "2021-03-15"),
        ),
      ],
      "W1",
      new Map(),
      2020,
    );
    const angles = Array.from({ length: 60 }, (_, i) =>
      angle(crowded.get(`m${i}`)!),
    ).sort((a, b) => a - b);
    for (let i = 1; i < angles.length; i++)
      assert.closeTo(angles[i] - angles[i - 1], (2 * Math.PI) / 60, 1e-6);
  });

  it("puts the root at the origin and each publication year on its own ring, nearest year first", function () {
    const nodes = [
      node("W1", 0, undefined, "2020-06-01"),
      node("a", 1, undefined, "2023-01-01"),
      node("b", 1, undefined, "2021-03-01"),
      node("c", 1, undefined, "2021-09-01"),
      node("d", 1),
    ];
    const rings = graphRings(nodes, "W1", 2020);
    assert.deepEqual(
      rings.map((ring) => ring.key),
      ["2021", "2023", "?"],
    );
    assert.isAbove(rings[1].radius, rings[0].radius);
    assert.isAbove(rings[2].radius, rings[1].radius);
    const points = placeGraphNodes(nodes, "W1", new Map(), 2020);
    assert.deepEqual(points.get("W1"), { x: 0, y: 0 });
    for (const [id, ring] of [
      ["b", 0],
      ["c", 0],
      ["a", 1],
      ["d", 2],
    ] as const)
      assert.closeTo(
        distance(points.get(id)!, { x: 0, y: 0 }),
        rings[ring].radius,
        1e-6,
        id,
      );
    // A sparse ring places each work at its date's angle: March before
    // September, clockwise from the top.
    assert.closeTo(angle(points.get("b")!), dateAngle("2021-03-01")!, 1e-6);
    assert.isBelow(
      angle(points.get("b")!) + Math.PI / 2,
      angle(points.get("c")!) + Math.PI / 2,
    );
    assert.equal(placeGraphNodes([], "", new Map()).size, 0);
  });

  it("orders the years by the view's direction when the root's year is unknown", function () {
    const nodes = [
      node("W1", 0),
      node("a", 1, undefined, "2018-01-01"),
      node("b", 1, undefined, "2022-01-01"),
    ];
    assert.deepEqual(
      graphRings(nodes, "W1", undefined, "asc").map((ring) => ring.key),
      ["2018", "2022"],
    );
    assert.deepEqual(
      graphRings(nodes, "W1", undefined, "desc").map((ring) => ring.key),
      ["2022", "2018"],
    );
    assert.equal(graphYear("2024-05-12"), 2024);
    assert.isUndefined(graphYear(undefined));
    assert.isUndefined(graphYear("n.d."));
  });

  it("groups an expanded branch in a wedge around its parent on the branch's year ring", function () {
    const nodes = [
      node("W1", 0, undefined, "2020-01-01"),
      node("A", 1, undefined, "2021-01-01"),
      node("B", 1, undefined, "2021-06-01"),
      node("C", 1, undefined, "2021-12-01"),
      node("B1", 2, "B", "2023-01-01"),
      node("B2", 2, "B", "2023-05-01"),
      node("B3", 2, "B", "2023-09-01"),
    ];
    const points = placeGraphNodes(nodes, "W1", new Map(), 2020);
    const parent = angle(points.get("B")!);
    const children = ["B1", "B2", "B3"].map((id) => angle(points.get(id)!));
    const mean = children.reduce((sum, value) => sum + value, 0) / 3;
    assert.closeTo(mean, parent, 1e-6, "the wedge is centred on its parent");
    for (const child of children)
      assert.isAtMost(Math.abs(child - parent), Math.PI / 2);
    assert.isBelow(children[0], children[1], "oldest first, clockwise");
    const rings = graphRings(nodes, "W1", 2020);
    assert.closeTo(
      distance(points.get("B1")!, { x: 0, y: 0 }),
      rings.find((ring) => ring.key === "2023")!.radius,
      1e-6,
    );
  });

  it("keeps 200 nodes on their rings apart", function () {
    const nodes = [
      node("W1", 0, undefined, "2019-01-01"),
      ...Array.from({ length: 150 }, (_, i) =>
        node(`R${i}`, 1, undefined, "2021-01-01"),
      ),
      ...Array.from({ length: 49 }, (_, i) =>
        node(`E${i}`, 2, `R${i % 5}`, "2022-01-01"),
      ),
    ];
    const points = placeGraphNodes(nodes, "W1", new Map(), 2019);
    assert.equal(points.size, 200);
    for (const [id, a] of points)
      for (const [other, b] of points)
        if (id !== other)
          assert.isAtLeast(distance(a, b), 30, `${id} ${other}`);
  });

  it("preserves moved positions and removes only identities outside scope", function () {
    const previous = new Map([
      ["W1", { x: 40, y: 70 }],
      ["W2", { x: 999, y: 99 }],
    ]);
    const points = placeGraphNodes(
      [node("W1", 0), node("W3", 1, undefined, "2020-01-01")],
      "W1",
      previous,
    );
    assert.strictEqual(points.get("W1"), previous.get("W1"));
    assert.isFalse(points.has("W2"));
    assert.isTrue(points.has("W3"));
    // A new node's ring is centred on the root's retained position.
    assert.closeTo(
      distance(points.get("W3")!, { x: 40, y: 70 }),
      graphRings([node("W3", 1, undefined, "2020-01-01")], "W1")[0].radius,
      1e-6,
    );
  });

  it("moves retained bodies with their year guides when a nearer year arrives", function () {
    const initial = [
      node("root", 0, undefined, "2022-06-01"),
      node("older", 1, undefined, "2020-03-01"),
      node("newer", 1, undefined, "2024-09-01"),
    ];
    const first = placeGraphNodes(initial, "root", new Map(), 2022);
    const oldAngle = 0.7;
    const oldRadius = graphRings(initial, "root", 2022)[0].radius;
    first.set("older", {
      x: oldRadius * Math.cos(oldAngle),
      y: oldRadius * Math.sin(oldAngle),
    });
    const expanded = [...initial, node("inserted", 2, "older", "2021-01-01")];
    const next = placeGraphNodes(expanded, "root", first, 2022);
    const rings = new Map(
      graphRings(expanded, "root", 2022).map((ring) => [ring.key, ring.radius]),
    );
    assert.closeTo(
      distance(next.get("older")!, next.get("root")!),
      rings.get("2020")!,
      1e-6,
    );
    assert.closeTo(
      distance(next.get("newer")!, next.get("root")!),
      rings.get("2024")!,
      1e-6,
    );
    assert.closeTo(angle(next.get("older")!), oldAngle, 1e-6);
    assert.strictEqual(
      placeGraphNodes(expanded, "root", next, 2022).get("older"),
      next.get("older"),
      "an unchanged ring does not move a retained body again",
    );
  });

  it("bows an edge away from its chord and stops the asked gap short of its target", function () {
    // User question 2026-09-24: three works fall on one line routinely in
    // the ring layout, so edges sharing an end must part. The bow is a
    // share of the chord, so a short edge and a long one to the same
    // target separate.
    const a = { x: 0, y: 0 },
      b = { x: 300, y: 400 };
    const parse = (path: string) => {
      const n = path
        .match(
          /^M ([\d.-]+) ([\d.-]+) Q ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)$/,
        )!
        .slice(1)
        .map(Number);
      return {
        start: { x: n[0]!, y: n[1]! },
        control: { x: n[2]!, y: n[3]! },
        end: { x: n[4]!, y: n[5]! },
      };
    };
    const far = parse(graphEdgePath(a, b, 50, 1000));
    assert.deepEqual(far.start, a, "the line starts at the citing centre");
    assert.closeTo(
      Math.hypot(far.end.x - b.x, far.end.y - b.y),
      50,
      0.03,
      "the end stops the asked gap outside the target (rounded to 2dp)",
    );
    // The control point is off the chord by the bow: 12% of a 500 chord.
    const off = (p: { x: number; y: number }) =>
      Math.abs((p.y - a.y) * (b.x - a.x) - (p.x - a.x) * (b.y - a.y)) /
      Math.hypot(b.x - a.x, b.y - a.y);
    assert.closeTo(off(far.control), 60, 1e-6, "the chord's 12%");
    assert.closeTo(
      off(parse(graphEdgePath(a, b, 50, 15)).control),
      15,
      1e-6,
      "the cap holds a long edge in",
    );
    // A shorter edge to the same target bows less, so the two part.
    const near = parse(graphEdgePath({ x: 150, y: 200 }, b, 50, 1000));
    assert.isBelow(off(near.control), off(far.control));
    // Reciprocal directions differ, and nothing is drawn where the nodes
    // already cover each other.
    assert.notEqual(graphEdgePath(a, b, 50, 24), graphEdgePath(b, a, 50, 24));
    assert.notInclude(graphEdgePath(a, b, 50, 24), "NaN");
    assert.equal(graphEdgePath(a, a, 50, 24), "", "a zero-length edge");
    assert.equal(graphEdgePath(a, b, 600, 24), "", "a gap wider than the edge");
    assert.notEqual(graphEdgePath(a, b, 0, 24), "", "no gap still draws");
    const trimmed = parse(graphEdgePath(a, b, 50, 24, 30));
    assert.closeTo(
      Math.hypot(trimmed.start.x - a.x, trimmed.start.y - a.y),
      30,
      0.03,
    );
    assert.closeTo(
      Math.hypot(trimmed.end.x - b.x, trimmed.end.y - b.y),
      50,
      0.03,
    );
    assert.equal(
      graphEdgePath(a, { x: a.x + 60, y: a.y }, 40, 24, 30),
      "",
      "overlapping endpoint clearances do not reverse a short edge",
    );
    const short = parse(
      graphEdgePath({ x: 0, y: 0 }, { x: 39, y: 0 }, 14, 24, 24),
    );
    assert.isAtLeast(
      short.control.x,
      short.start.x,
      "short unequal-radius edge departs forward",
    );
    assert.isAtMost(
      short.control.x,
      short.end.x,
      "its arrow approaches forward",
    );
  });

  it("keeps the existing path strings when exposing their quadratic curves", function () {
    const a = { x: 0, y: 0 };
    const b = { x: 100, y: 0 };
    assert.equal(graphEdgePath(a, b, 0, 24), "M 0 0 Q 50 12 100 0");
    assert.equal(graphEdgePath(b, a, 0, 24), "M 100 0 Q 50 -12 0 0");
    assert.equal(graphEdgePath(a, b, 20, 0, 10), "M 10 0 Q 45 0 80 0");
    assert.equal(
      graphEdgePath(a, { x: 300, y: 400 }, 50, 24, 30),
      "M 15.77 25.52 Q 127.65 204.3 266.67 362.73",
    );
    const curve = graphEdgeCurve(a, b, 20, 0, 10)!;
    assert.closeTo(curve.start.x, 10, 0.005);
    assert.closeTo(curve.control.x, 45, 0.005);
    assert.closeTo(curve.end.x, 80, 0.005);
    assert.isUndefined(graphEdgeCurve(a, b, 60, 24, 40));
    assert.equal(graphEdgePath(a, b, 60, 24, 40), "");
  });

  // The free layout (design6-free.md, 2026-12-23). These cases rely on
  // `placeFreeNodes(nodes, edges, root, fixed)` alone. `RING_MIN_ARC` is not
  // exported, so the smallest distance is written out here: 36 graph units.
  describe("Citation graph free placement", function () {
    const SMALLEST = 36;
    type Link = { citing: string; referenced: string };
    const link = (citing: string, referenced: string): Link => ({
      citing,
      referenced,
    });
    const mean = (values: number[]) =>
      values.reduce((sum, value) => sum + value, 0) / values.length;
    const finite = (points: ReadonlyMap<string, GraphPoint>) =>
      [...points.values()].every(
        (point) => Number.isFinite(point.x) && Number.isFinite(point.y),
      );
    /** Asserts that no work placed by the call stands too close to another. */
    const apart = (
      points: ReadonlyMap<string, GraphPoint>,
      fixed: ReadonlyMap<string, GraphPoint> = new Map(),
    ) => {
      for (const [id, a] of points)
        for (const [other, b] of points)
          if (id < other && !(fixed.has(id) && fixed.has(other)))
            assert.isAtLeast(
              distance(a, b),
              SMALLEST - 1e-6,
              `${id} and ${other}`,
            );
    };
    /** Two groups of six: each work cites the next of its group, and all
     * cite the root, as nearly every work of a base does. */
    const twoGroups = () => {
      const groups = ["A", "B"].map((name) =>
        Array.from({ length: 6 }, (_, i) => `${name}${i}`),
      );
      return {
        groups,
        nodes: [{ id: "root" }, ...groups.flat().map((id) => ({ id }))],
        edges: groups.flatMap((group) =>
          group.flatMap((id, i) => [
            link(id, "root"),
            link(id, group[(i + 1) % group.length]!),
          ]),
        ),
      };
    };
    /** 200 works and 2,000 lines from a fixed sequence: every work cites the
     * root, the other lines join pairs chosen by a linear congruence. */
    const large = () => {
      const ids = Array.from({ length: 199 }, (_, i) => `W${i + 2}`);
      const edges = ids.map((id) => link(id, "W1"));
      const seen = new Set<string>();
      let state = 7;
      const next = () => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return Math.floor((state / 2147483648) * ids.length);
      };
      while (edges.length < 2000) {
        const a = ids[next()]!,
          b = ids[next()]!;
        if (a === b || seen.has(`${a} ${b}`) || seen.has(`${b} ${a}`)) continue;
        seen.add(`${a} ${b}`);
        edges.push(link(a, b));
      }
      return { nodes: [{ id: "W1" }, ...ids.map((id) => ({ id }))], edges };
    };

    it("gives the same places for the same graph, whatever the order of its works and lines", function () {
      const { nodes, edges } = twoGroups();
      const first = placeFreeNodes(nodes, edges, "root", new Map());
      assert.sameMembers(
        [...first.keys()],
        nodes.map((node) => node.id),
        "a point for every work",
      );
      assert.isTrue(finite(first));
      // A start from random numbers or the clock differs between two calls.
      assert.deepEqual(
        [...placeFreeNodes(nodes, edges, "root", new Map())],
        [...first],
      );
      const reordered = placeFreeNodes(
        [...nodes].reverse(),
        [...edges.filter((_, i) => i % 2), ...edges.filter((_, i) => !(i % 2))],
        "root",
        new Map(),
      );
      for (const [id, point] of first) {
        assert.closeTo(reordered.get(id)!.x, point.x, 1e-6, id);
        assert.closeTo(reordered.get(id)!.y, point.y, 1e-6, id);
      }
    });

    it("puts the root at the origin, returns fixed works unchanged and lets them act on the others", function () {
      const nodes = [
        { id: "root" },
        { id: "a" },
        { id: "b" },
        { id: "c" },
        { id: "d" },
      ];
      // a cites only b; c stands with the root. b and d were put 10 apart by
      // the reader, closer than a placement would leave them.
      const edges = [link("a", "b"), link("c", "root")];
      for (const at of [
        { x: 600, y: 0 },
        { x: 0, y: -600 },
        { x: -300, y: 300 },
      ]) {
        const fixed = new Map([
          ["b", at],
          ["d", { x: at.x + 10, y: at.y }],
        ]);
        const points = placeFreeNodes(nodes, edges, "root", fixed);
        assert.deepEqual(points.get("root"), { x: 0, y: 0 });
        assert.deepEqual(points.get("b"), at);
        assert.deepEqual(points.get("d"), { x: at.x + 10, y: at.y });
        assert.isBelow(
          distance(points.get("a")!, at),
          distance(points.get("a")!, { x: 0, y: 0 }),
          "a work stands with the fixed work it cites, wherever that is",
        );
        apart(points, fixed);
      }
    });

    it("parts two groups that all cite the root", function () {
      // Fails when a line to the root pulls as hard as one between two other
      // works: then the root gathers both groups around itself.
      const { groups, nodes, edges } = twoGroups();
      const points = placeFreeNodes(nodes, edges, "root", new Map());
      const at = (id: string) => points.get(id)!;
      const within = mean(
        groups.flatMap((group) =>
          group.flatMap((a, i) =>
            group.slice(i + 1).map((b) => distance(at(a), at(b))),
          ),
        ),
      );
      const between = mean(
        groups[0]!.flatMap((a) =>
          groups[1]!.map((b) => distance(at(a), at(b))),
        ),
      );
      // 0.4 and not a half, so that the fault is caught however it is modelled
      // (design6-free.md, second revision).
      assert.isBelow(within, between * 0.4);
      apart(points);
    });

    it("keeps every placed work the smallest distance from the others, also in a crowd", function () {
      // Sixty works that all cite the root and their five next neighbours
      // are drawn together from every side.
      const ids = Array.from({ length: 60 }, (_, i) => `C${i}`);
      const nodes = [{ id: "root" }, ...ids.map((id) => ({ id }))];
      const edges = ids.flatMap((id, i) => [
        link(id, "root"),
        ...[1, 2, 3, 4, 5].map((k) => link(id, ids[(i + k) % ids.length]!)),
      ]);
      const fixed = new Map([
        ["C0", { x: 40, y: 0 }],
        ["C1", { x: 44, y: 3 }],
      ]);
      const points = placeFreeNodes(nodes, edges, "root", fixed);
      assert.lengthOf([...points], 61);
      assert.isTrue(finite(points));
      assert.deepEqual(points.get("C0"), { x: 40, y: 0 });
      assert.deepEqual(points.get("C1"), { x: 44, y: 3 });
      apart(points, fixed);
    });

    it("places a work without lines beside the work that admitted it, else around the root", function () {
      const nodes = [
        { id: "root" },
        { id: "far" },
        { id: "child", parent: "far" },
        { id: "lone" },
        { id: "twin" },
      ];
      const far = { x: 1200, y: 0 };
      const points = placeFreeNodes(
        nodes,
        [link("far", "root")],
        "root",
        new Map([["far", far]]),
      );
      assert.lengthOf([...points], 5);
      assert.isTrue(finite(points));
      apart(points);
      assert.isBelow(
        distance(points.get("child")!, far),
        distance(points.get("child")!, { x: 0, y: 0 }),
        "nothing draws it away from its admission parent",
      );
      for (const id of ["lone", "twin"])
        assert.isBelow(
          distance(points.get(id)!, { x: 0, y: 0 }),
          distance(points.get(id)!, far),
          `${id} stays around the root`,
        );
    });

    it("ends 200 works and 2,000 lines with finite places that keep their distance", function () {
      const { nodes, edges } = large();
      assert.lengthOf(nodes, 200);
      assert.lengthOf(edges, 2000);
      const points = placeFreeNodes(nodes, edges, "W1", new Map());
      assert.lengthOf([...points], 200);
      assert.isTrue(finite(points));
      assert.deepEqual(points.get("W1"), { x: 0, y: 0 });
      apart(points);
    });
  });

  describe("two halves around the star", function () {
    type Side = "left" | "right";
    const half = (side: Side, id: string, date?: string): GraphLayoutNode => ({
      id,
      depth: 1,
      date,
      side,
    });
    const star: GraphLayoutNode = { id: "W1", depth: 0, date: "2015-06-01" };
    const works = (side: Side, year: number, count: number) =>
      Array.from({ length: count }, (_, i) =>
        half(side, `${side}-${year}-${i}`, `${year}-03-15`),
      );
    const keys = (
      nodes: readonly GraphLayoutNode[],
      side: Side,
      rootYear?: number,
    ) =>
      graphRings(nodes, "W1", rootYear)
        .filter((ring) => ring.half?.side === side)
        .map((ring) => ring.key);
    /** The angle from the top on the work's own side: negative beyond it. */
    const turn = (point: GraphPoint, side: Side) =>
      Math.atan2(side === "left" ? -point.x : point.x, -point.y);
    const crowd = () => [
      star,
      ...[2015, 2014, 2009, 1998].flatMap((year, i) =>
        works("left", year, 4 + 9 * i),
      ),
      half("left", "left-undated"),
      ...[2015, 2016, 2017, 2018, 2019, 2020, 2024].flatMap((year, i) =>
        works("right", year, 2 + 7 * i),
      ),
    ];

    it("gives each half its own years on common radii, nearest to the star first", function () {
      const nodes = [
        star,
        // A reference newer than the star and a citing work older than it.
        ...["2014", "2016", "2015", "2009"].map((year) =>
          half("left", `l${year}`, `${year}-01-01`),
        ),
        half("left", "undated"),
        ...["2014", "2016", "2020"].map((year) =>
          half("right", `r${year}`, `${year}-01-01`),
        ),
      ];
      assert.deepEqual(keys(nodes, "left", 2015), [
        "2015",
        "2014",
        "2016",
        "2009",
        "?",
      ]);
      assert.deepEqual(keys(nodes, "right", 2015), ["2016", "2014", "2020"]);
      const radii = (side: Side) =>
        graphRings(nodes, "W1", 2015)
          .filter((ring) => ring.half?.side === side)
          .map((ring) => ring.radius);
      assert.deepEqual(radii("right"), radii("left").slice(0, 3));
      assert.isTrue(
        radii("left").every((radius, i, all) => !i || radius > all[i - 1]),
      );
    });

    it("orders the years outward from now, and from the past, when the star has none", function () {
      const nodes = [
        node("W1", 0),
        ...(["left", "right"] as const).flatMap((side) =>
          ["2012", "2019", "2016"].map((year) =>
            half(side, `${side}${year}`, `${year}-01-01`),
          ),
        ),
      ];
      assert.deepEqual(keys(nodes, "left"), ["2019", "2016", "2012"]);
      assert.deepEqual(keys(nodes, "right"), ["2012", "2016", "2019"]);
    });

    it("keeps each work on its own half of its year's ring, apart from the others and clear of both ends", function () {
      const nodes = crowd();
      const rings = graphRings(nodes, "W1", 2015);
      const points = placeGraphNodes(nodes, "W1", new Map(), 2015);
      for (const { id, side, date } of nodes.slice(1)) {
        const ring = rings.find(
          (one) =>
            one.half?.side === side && one.key === (date?.slice(0, 4) ?? "?"),
        )!;
        const point = points.get(id)!;
        assert.closeTo(distance(point, { x: 0, y: 0 }), ring.radius, 1e-6, id);
        assert.isAtLeast(turn(point, side!), ring.half!.from - 1e-9, id);
        assert.isAtMost(turn(point, side!), ring.half!.to + 1e-9, id);
        for (const other of nodes.slice(1))
          if (other.id < id && other.side === side && other.date === date)
            assert.isAtLeast(
              distance(point, points.get(other.id)!),
              35,
              `${id} and ${other.id}`,
            );
      }
      // The more crowded half decides the radius of both.
      const widest = (extra: number) =>
        graphRings(
          [star, ...works("left", 2014, 3), ...works("right", 2016, extra)],
          "W1",
          2015,
        )[0].radius;
      assert.isAbove(widest(60), widest(3));
    });

    it("places a sparse year by its dates, from the top of the half to its foot", function () {
      const nodes = [
        star,
        half("left", "late", "2014-12-20"),
        half("left", "early", "2014-01-10"),
        half("right", "middle", "2016-07-01"),
      ];
      const points = placeGraphNodes(nodes, "W1", new Map(), 2015);
      const [ring] = graphRings(nodes, "W1", 2015);
      const { from, to } = ring.half!;
      assert.closeTo(turn(points.get("early")!, "left"), from, 0.1);
      assert.closeTo(turn(points.get("late")!, "left"), to, 0.1);
      assert.closeTo(
        turn(points.get("middle")!, "right"),
        (from + to) / 2,
        0.05,
      );
    });

    it("keeps a dragged angle when its ring changes radius, within the ends of its half", function () {
      const nodes = [
        star,
        ...works("left", 2010, 3),
        ...works("right", 2016, 3),
      ];
      const dragged = new Map([
        ["left-2010-1", { x: -80, y: 40 }],
        // Straight above the star, where the years stand, and beyond the foot.
        ["left-2010-2", { x: 0, y: -90 }],
        ["right-2016-0", { x: -1, y: 90 }],
      ]);
      const more = [...nodes, ...works("left", 2014, 30)];
      const ring = graphRings(more, "W1", 2015).find(
        ({ key }) => key === "2010",
      )!;
      const points = placeGraphNodes(more, "W1", dragged, 2015);
      const at = (id: string) => points.get(id)!;
      assert.closeTo(
        turn(at("left-2010-1"), "left"),
        turn({ x: -80, y: 40 }, "left"),
        1e-9,
      );
      assert.closeTo(
        distance(at("left-2010-1"), { x: 0, y: 0 }),
        ring.radius,
        1e-6,
      );
      assert.closeTo(turn(at("left-2010-2"), "left"), ring.half!.from, 1e-9);
      const right = graphRings(more, "W1", 2015).find(
        ({ half: one }) => one?.side === "right",
      )!;
      assert.closeTo(turn(at("right-2016-0"), "right"), right.half!.to, 1e-9);
    });

    it("does not line the works of Clusters up along the gap when many relations cross it", function () {
      const name = (side: Side, i: number) =>
        `W${side === "left" ? 2 : 100}${i}`;
      const nodes = (["left", "right"] as const).flatMap((side) =>
        Array.from({ length: 24 }, (_, i) => ({ id: name(side, i), side })),
      );
      const edges = nodes.flatMap(({ id, side }, i) =>
        side === "left"
          ? [{ citing: "W1", referenced: id }]
          : [
              { citing: id, referenced: "W1" },
              { citing: id, referenced: name("left", (i * 5) % 24) },
              { citing: id, referenced: name("left", (i * 7 + 3) % 24) },
            ],
      );
      const points = placeFreeNodes(
        [{ id: "W1" }, ...nodes],
        edges,
        "W1",
        new Map(),
      );
      const away = nodes.map(({ id }) => Math.abs(points.get(id)!.x));
      const gap = Math.min(...away);
      assert.isBelow(away.filter((x) => x < gap + 1).length, 48 / 3);
    });

    it("parts the works that the growing gap of Clusters pushes together, and moves them no more than that needs", function () {
      const nodes = [
        { id: "W1" },
        ...Array.from({ length: 199 }, (_, i) => ({
          id: `W${i + 2}`,
          side: (i % 2 ? "right" : "left") as Side,
        })),
      ];
      // Three on the right and two on the left, where the gap of a small
      // graph let them stand, and two that the new gap does not reach.
      const kept = new Map<string, GraphPoint>([
        ["W3", { x: 43, y: 100 }],
        ["W5", { x: 79, y: 100 }],
        ["W7", { x: 60, y: 132 }],
        ["W2", { x: -43, y: -20 }],
        ["W4", { x: -50, y: 17 }],
        ["W9", { x: 130, y: 100 }],
        ["W6", { x: -140, y: 0 }],
      ]);
      const points = placeFreeNodes(nodes, [], "W1", kept);
      const gap = Math.min(
        ...nodes.slice(1).map(({ id }) => Math.abs(points.get(id)!.x)),
      );
      assert.isAbove(gap, 79);
      const all = [...points];
      for (const [i, [id, a]] of all.entries())
        for (const [other, b] of all.slice(i + 1))
          assert.isAtLeast(distance(a, b), 36 - 1e-6, `${id} and ${other}`);
      for (const [id, from] of kept) {
        const { x, y } = points.get(id)!;
        assert.equal(Math.sign(x), Math.sign(from.x), id);
        assert.closeTo(Math.abs(x), Math.max(gap, Math.abs(from.x)), 1e-9, id);
        if (id === "W9" || id === "W6" || id === "W2" || id === "W4")
          assert.closeTo(y, from.y, 1e-9, `${id} had room`);
      }
      const moved = ["W3", "W5", "W7"]
        .map((id) => points.get(id)!.y - kept.get(id)!.y)
        .map(Math.abs);
      // W7 stands 32 below the two others, which stand on one spot.
      assert.isAtMost(
        moved.reduce((sum, by) => sum + by, 0),
        36 + 40,
      );
      // The next drawing leaves them where they are.
      const again = placeFreeNodes(nodes, [], "W1", points);
      for (const [id, point] of points)
        assert.deepEqual({ ...again.get(id)! }, { ...point }, id);
    });

    it("keeps each work of Clusters on its side of the gap, apart from the others along it too", function () {
      const nodes = [
        { id: "W1" },
        ...Array.from({ length: 100 }, (_, i) => ({
          id: `W${i + 2}`,
          side: (i % 5 ? "right" : "left") as Side,
        })),
      ];
      // Lines across the gap pull the works of both sides together.
      const edges = nodes
        .slice(1)
        .flatMap(({ id }, i) => [
          i % 5
            ? { citing: id, referenced: "W1" }
            : { citing: "W1", referenced: id },
          { citing: id, referenced: `W${2 + ((i * 7) % 100)}` },
          { citing: id, referenced: `W${2 + ((i * 3) % 20) * 5}` },
        ]);
      const fixed = new Map([["W2", { x: 40, y: 10 }]]);
      const points = placeFreeNodes(nodes, edges, "W1", fixed);
      assert.deepEqual(points.get("W1"), { x: 0, y: 0 });
      const gap = Math.min(
        ...nodes.slice(1).map(({ id }) => Math.abs(points.get(id)!.x)),
      );
      assert.isAtLeast(gap, 36);
      for (const { id, side } of nodes.slice(1) as {
        id: string;
        side: Side;
      }[]) {
        const { x } = points.get(id)!;
        assert.isAbove(side === "left" ? -x : x, 0, id);
      }
      assert.closeTo(points.get("W2")!.y, 10, 1e-9, "a fixed one too");
      const all = [...points];
      for (const [i, [id, a]] of all.entries())
        for (const [other, b] of all.slice(i + 1))
          assert.isAtLeast(distance(a, b), 36 - 1e-6, `${id} and ${other}`);
    });
  });
});

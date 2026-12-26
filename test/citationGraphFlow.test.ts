import { assert } from "chai";
import {
  CitationGraphFlow,
  mapLines,
  mapLinesValue,
  FlowSchedule,
  flowEligible,
  type FlowTrack,
  type FlowSignal,
} from "../src/modules/citationGraphFlow";
import { graphEdgeCurve } from "../src/modules/citationGraphLayout";
import {
  CitationGraphModel,
  projectCitationGraph,
} from "../src/modules/citationGraph";

// Contract: mapLines(value) reads the preference, mapLinesValue(lines) is what is
// written. A choice is { motion, style, color }; the style is that of Dynamic,
// also while Static is chosen.
// flowEligible(tracks: readonly FlowCurveTrack[], frame: FlowFrame,
// selected?: string): readonly FlowCurveTrack[]
// FlowCurveTrack extends FlowTrack with source: string (cited work) and
// curve: { start: GraphPoint; control: GraphPoint; end: GraphPoint } | undefined.
// target is the citing work; curve coordinates and frame { x, y, width, height }
// are screen pixels in the same coordinate space. An absent curve is undrawn.
// The geometry filter preserves the usable tracks and their curves; the
// schedule handles 12px, relatedness and timing. Outside-frame filtering is
// required at rest. The optional selected id lets the filter distinguish that.

/** The named values of the light, as the host of the Map has them. */
const tints = () => ({
  getPropertyValue: (name: string) =>
    name.endsWith("down")
      ? "#123f8a #2563b8 #6aa5ee"
      : name.endsWith("up")
        ? "#7a3a00 #b7600c #e59a3c"
        : "#0b5f6b #0c8f93 #6d5bf0",
});

const tracks = (count: number, length = 126): FlowTrack[] =>
  Array.from({ length: count }, (_, i) => ({
    key: `W0->W${i + 1}`,
    target: `W${i + 1}`,
    length,
    related: true,
  }));

const byKey = (signals: readonly FlowSignal[]) =>
  new Map(signals.map(({ key, progress }) => [key, progress]));

describe("Citation Map flow", function () {
  for (const style of ["point", "comet"] as const)
    for (const selected of [undefined, "W1"])
      it(`draws a ${style} behind every body on its way${selected ? ", with a selection" : ""}`, function () {
        const [width, height] = [420, 120];
        const { document } = Zotero.getMainWindow();
        let next: FrameRequestCallback | undefined;
        const listeners = {
          addEventListener: () => {},
          removeEventListener: () => {},
        };
        // The frames come from here; the canvas is a real one.
        const window = {
          ...listeners,
          document: {
            ...listeners,
            createElementNS: (space: string, name: string) =>
              document.createElementNS(space, name),
            hasFocus: () => true,
            hidden: false,
          },
          devicePixelRatio: 1,
          matchMedia: () => ({ ...listeners, matches: false }),
          getComputedStyle: tints,
          requestAnimationFrame: (callback: FrameRequestCallback) => {
            next = callback;
            return 1;
          },
          cancelAnimationFrame: () => (next = undefined),
        } as unknown as Window;
        const flow = new CitationGraphFlow(window, () => {});
        flow.setChoice({ motion: "dynamic", style, color: "aurora" });
        const curve = graphEdgeCurve(
          { x: 10, y: 60 },
          { x: 410, y: 60 },
          10,
          40,
          10,
        )!;
        const middle = (axis: "x" | "y") =>
          (curve.start[axis] + 2 * curve.control[axis] + curve.end[axis]) / 4;
        // One on the line, one beside it that the light only brushes, and one
        // at each end.
        const bodies = [
          { x: middle("x"), y: middle("y"), radius: 12 },
          { x: middle("x") - 90, y: middle("y") + 13, radius: 11 },
          { x: 10, y: 60, radius: 9 },
          { x: 410, y: 60, radius: 9 },
        ];
        flow.show({
          svg: document.createElementNS(
            "http://www.w3.org/2000/svg",
            "svg",
          ) as unknown as SVGSVGElement,
          flowScene: () => ({
            width,
            height,
            selected,
            bodies,
            tracks: [
              {
                key: "W1->W2",
                source: "W1",
                target: "W2",
                curve,
                length: 400,
                related: Boolean(selected),
              },
            ],
          }),
        });
        const context = flow.canvas.getContext(
          "2d",
        ) as unknown as CanvasRenderingContext2D;
        const lit = new Set<number>();
        for (let now = 0; now < 3000; now += 16) {
          const callback = next!;
          next = undefined;
          callback(now);
          const { data } = context.getImageData(0, 0, width, height);
          for (let i = 3; i < data.length; i += 4) {
            if (data[i]! < 26) continue;
            const x = ((i - 3) / 4) % width,
              y = Math.floor((i - 3) / 4 / width);
            lit.add(x);
            // A pixel at the edge of a body is lit in part.
            for (const body of bodies)
              assert.isAbove(
                Math.hypot(x + 0.5 - body.x, y + 0.5 - body.y),
                body.radius - 1.5,
                `${now} ms: light at ${x}, ${y}`,
              );
          }
        }
        for (const x of [40, 180, 240, 380])
          assert.isTrue(lit.has(x), `the light came by ${x}`);
        flow.dispose();
      });

  for (const style of ["point", "comet"] as const)
    it(`draws a ${style} in the colour of the star's relation, whatever is selected`, function () {
      const { document } = Zotero.getMainWindow();
      /** Red minus blue, over all the light of one frame. */
      const warmth = (tint?: "up" | "down", selected?: string) => {
        let next: FrameRequestCallback | undefined;
        const listeners = {
          addEventListener: () => {},
          removeEventListener: () => {},
        };
        const flow = new CitationGraphFlow(
          {
            ...listeners,
            document: {
              ...listeners,
              createElementNS: (space: string, name: string) =>
                document.createElementNS(space, name),
              hasFocus: () => true,
              hidden: false,
            },
            devicePixelRatio: 1,
            matchMedia: () => ({ ...listeners, matches: false }),
            getComputedStyle: tints,
            requestAnimationFrame: (callback: FrameRequestCallback) => {
              next = callback;
              return 1;
            },
            cancelAnimationFrame: () => (next = undefined),
          } as unknown as Window,
          () => {},
        );
        flow.setChoice({ motion: "dynamic", style, color: "aurora" });
        flow.show({
          svg: document.createElementNS(
            "http://www.w3.org/2000/svg",
            "svg",
          ) as unknown as SVGSVGElement,
          flowScene: () => ({
            width: 400,
            height: 100,
            selected,
            bodies: [],
            tracks: [
              {
                key: "W1->W2",
                source: "W1",
                target: "W2",
                curve: graphEdgeCurve(
                  { x: 10, y: 50 },
                  { x: 390, y: 50 },
                  5,
                  40,
                  5,
                ),
                length: 380,
                related: Boolean(selected),
                tint,
              },
            ],
          }),
        });
        for (let now = 0; now <= 1600; now += 16) {
          const callback = next!;
          next = undefined;
          callback(now);
        }
        const context = flow.canvas.getContext(
          "2d",
        ) as unknown as CanvasRenderingContext2D;
        const { data } = context.getImageData(0, 0, 400, 100);
        let sum = 0;
        for (let i = 0; i < data.length; i += 4)
          sum += ((data[i]! - data[i + 2]!) * data[i + 3]!) / 255;
        flow.dispose();
        return sum;
      };
      const resting = warmth();
      assert.isBelow(resting, 0, "Aurora is cold");
      assert.isAbove(warmth("up"), 0, "to the star's references");
      assert.isAbove(warmth("up", "W1"), 0, "over the blue of a selection");
      assert.isBelow(warmth("down", "W2"), 0, "over the orange of one");
      assert.notEqual(warmth("down"), resting, "not the chosen colour");
    });

  it("takes over the five old Lines values and defaults unknown ones to dynamic, comet, aurora", function () {
    const read = (value: string) => {
      const { motion, style, color } = mapLines(value);
      return [motion, style, color];
    };
    for (const [old, expected] of [
      ["comet-aurora", ["dynamic", "comet", "aurora"]],
      ["comet-ice", ["dynamic", "comet", "ice"]],
      ["point-aurora", ["dynamic", "point", "aurora"]],
      ["point-ice", ["dynamic", "point", "ice"]],
      ["arrows", ["static", "comet", "aurora"]],
    ] as const)
      assert.deepEqual(read(old), [...expected], old);
    for (const value of [
      "",
      "unknown",
      "COMET-ICE",
      "static-comet",
      "static-comet-red",
      "static-arrows-ice",
      "static-point-ice-more",
    ])
      assert.deepEqual(read(value), ["dynamic", "comet", "aurora"], value);
  });

  it("reads back each of the eight choices as it was written", function () {
    const values = new Set<string>();
    for (const motion of ["dynamic", "static"] as const)
      for (const style of ["point", "comet"] as const)
        for (const color of ["aurora", "ice"] as const) {
          const value = mapLinesValue({ motion, style, color });
          assert.deepEqual(mapLines(value), { motion, style, color });
          values.add(value);
        }
    assert.equal(values.size, 8);
  });

  it("carries the cited-to-citing curve in both Map directions", function () {
    const points = new Map([
      ["W1", { x: 30, y: 50 }],
      ["W2", { x: 170, y: 50 }],
    ]);
    for (const direction of ["references", "citing"] as const) {
      const model = new CitationGraphModel({
        kind: "paper",
        root: "W1",
        direction,
      });
      model.acceptNeighborhood(model.beginBase()!, {
        revision: 1,
        retrievedAt: 0,
        value: { ids: ["W2"], status: "complete" },
      });
      const [edge] = projectCitationGraph(model.snapshot()).edges;
      const [source, target] =
        direction === "references" ? ["W2", "W1"] : ["W1", "W2"];
      assert.equal(edge!.referenced, source);
      assert.equal(edge!.citing, target);
      const curve = graphEdgeCurve(
        points.get(edge!.referenced)!,
        points.get(edge!.citing)!,
        14,
        24,
        14,
      );
      const [eligible] = flowEligible(
        [
          {
            key: `${source}->${target}`,
            source,
            target,
            curve,
            length: 112,
            related: true,
          },
        ],
        { x: 0, y: 0, width: 200, height: 100 },
      );
      assert.exists(eligible);
      assert.exists(eligible!.curve);
      const { start, end } = eligible!.curve!;
      const cited = points.get(source)!;
      const citing = points.get(target)!;
      assert.closeTo(
        Math.hypot(start.x - cited.x, start.y - cited.y),
        14,
        0.03,
      );
      assert.closeTo(Math.hypot(end.x - citing.x, end.y - citing.y), 14, 0.03);
    }
  });

  it("fills the 24 resting and 16 selected budgets with at most one signal per track", function () {
    for (const [selected, budget] of [
      [undefined, 24],
      ["W0", 16],
    ] as const) {
      const schedule = new FlowSchedule();
      const list = tracks(80, 250);
      let peak = 0;
      for (let t = 0; t < 8000; t += 10) {
        const signals = schedule.step(10, list, selected);
        assert.isAtMost(signals.length, budget);
        assert.equal(byKey(signals).size, signals.length);
        peak = Math.max(peak, signals.length);
      }
      assert.equal(peak, budget);
    }
  });

  it("enforces the selected budget immediately when 24 incident signals are under way", function () {
    const list = tracks(24, 250);
    const schedule = new FlowSchedule();
    let resting: readonly FlowSignal[] = [];
    for (let t = 0; t < 2800 && resting.length < 24; t += 10)
      resting = schedule.step(10, list, undefined);
    assert.lengthOf(resting, 24);

    // Every track touches W0, so relatedness alone cannot enforce the budget.
    assert.isAtMost(schedule.step(0, list, "W0").length, 16);
    for (let t = 0; t < 8000; t += 10)
      assert.isAtMost(schedule.step(10, list, "W0").length, 16);
  });

  it("gives every track a turn in a fixed order independent of input order", function () {
    const list = tracks(40);
    const order = (input: FlowTrack[]) => {
      const schedule = new FlowSchedule();
      const seen = new Set<string>();
      let previous = new Map<string, number>();
      for (let t = 0; t < 20000 && seen.size < input.length; t += 10) {
        const current = byKey(schedule.step(10, input, undefined));
        for (const [key, progress] of current) {
          if (previous.has(key) && progress >= previous.get(key)!) continue;
          assert.isFalse(
            seen.has(key),
            "one turn for every eligible track before repeating",
          );
          seen.add(key);
        }
        previous = current;
      }
      assert.equal(seen.size, input.length);
      return [...seen];
    };
    const first = order(list);
    assert.deepEqual(order([...list].reverse()), first);
    assert.notDeepEqual(
      first,
      list.map((track) => track.key),
      "turns spread neighbouring input edges",
    );
  });

  it("travels at 45/70 px per second within trip limits and spaces launches and arrivals", function () {
    for (const [selected, speed] of [
      [undefined, 45],
      ["W0", 70],
    ] as const) {
      for (const length of [12, speed * 1.5, 300]) {
        const list = tracks(1, length);
        const schedule = new FlowSchedule();
        const duration = Math.max(600, Math.min(2800, (length / speed) * 1000));
        let previous: FlowSignal | undefined;
        let started = false;
        let steps = 0;
        for (let t = 0; t < 4000; t += 10) {
          const [signal] = schedule.step(10, list, selected);
          if (started && (!signal || signal.progress < previous!.progress))
            break;
          if (signal) {
            started = true;
            if (previous) {
              assert.closeTo(
                signal.progress - previous.progress,
                10 / duration,
                1e-6,
              );
              steps++;
            }
            previous = { ...signal };
          }
        }
        assert.isTrue(started);
        assert.closeTo(
          steps * 10,
          duration,
          20,
          "the trip ends at its stated duration",
        );
      }
    }
    const schedule = new FlowSchedule();
    // Different trip durations can cause coincident arrivals even when launches
    // are 70ms apart. All of these tracks arrive at the same work.
    const list = Array.from({ length: 18 }, (_, i) => ({
      key: `W${i}->target`,
      target: "target",
      length: 45 * (0.6 + i * 0.07),
      related: true,
    }));
    const durations = new Map(
      list.map((track) => [track.key, (track.length / 45) * 1000]),
    );
    let previous = new Map<string, number>();
    let lastLaunch = -Infinity;
    const arrivals: number[] = [];
    for (let t = 10; t <= 10000; t += 10) {
      const current = byKey(schedule.step(10, list, undefined));
      for (const [key, progress] of current) {
        if (previous.has(key) && progress >= previous.get(key)!) continue;
        const launch = t - progress * durations.get(key)!;
        const arrival = launch + durations.get(key)!;
        assert.isAtLeast(launch - lastLaunch, 70 - 1e-6);
        for (const other of arrivals)
          assert.isAtLeast(Math.abs(arrival - other), 120 - 1e-6);
        lastLaunch = launch;
        arrivals.push(arrival);
      }
      previous = current;
    }
    assert.isAtLeast(
      arrivals.length,
      list.length,
      "spacing still permits turns",
    );
  });

  it("keeps progress and turn on redraw, and keeps fractional progress when a track changes length", function () {
    const list = tracks(40);
    const control = new FlowSchedule();
    const redrawn = new FlowSchedule();
    for (let t = 0; t < 5000; t += 10) {
      const expected = byKey(control.step(10, list, undefined));
      const actual = byKey(
        redrawn.step(
          10,
          [...list].reverse().map((track) => ({ ...track })),
          undefined,
        ),
      );
      assert.deepEqual(actual, expected);
    }
    const zoom = new FlowSchedule();
    const single = tracks(1, 45);
    let before = 0;
    for (let i = 0; i < 30; i++)
      before = zoom.step(10, single, undefined)[0]?.progress ?? 0;
    assert.isAbove(before, 0.1);
    const longer = [{ ...single[0]!, length: 90 }];
    assert.closeTo(zoom.step(0, longer, undefined)[0]!.progress, before, 1e-9);
    assert.closeTo(
      zoom.step(100, longer, undefined)[0]!.progress,
      before + 0.05,
      1e-9,
    );
  });

  it("drops unrelated signals and starts a fresh turn order on selection change", function () {
    const list = tracks(40).map((track, i) => ({
      ...track,
      related: i % 2 === 0,
    }));
    const schedule = new FlowSchedule();
    const oldSelection = list.map((track) => ({
      ...track,
      related: !track.related,
    }));
    for (let t = 0; t < 2300; t += 10) schedule.step(10, oldSelection, "other");
    assert.isNotEmpty(
      schedule.step(0, oldSelection, "other"),
      "old selection has signals to drop",
    );
    const fresh = new FlowSchedule();
    const related = new Set(
      list.filter((track) => track.related).map((track) => track.key),
    );
    const newOrder = new Set<string>(),
      freshOrder = new Set<string>();
    // The two selections have disjoint incident tracks. Compare turns, not
    // the absolute launch clock: old signals cannot survive this change.
    for (let t = 0; t < 10000; t += 10) {
      const actual = byKey(schedule.step(10, list, "W0"));
      for (const key of actual.keys()) {
        assert.isTrue(related.has(key));
        newOrder.add(key);
      }
      for (const signal of fresh.step(10, list, "W0"))
        freshOrder.add(signal.key);
    }
    assert.equal(newOrder.size, related.size);
    assert.deepEqual([...newOrder], [...freshOrder]);
  });

  it("skips short, undrawn, off-frame and indistinguishable reciprocal tracks", function () {
    const line = (
      source: string,
      target: string,
      y: number,
      reverse = false,
      x = 10,
    ) => ({
      key: `${source}->${target}`,
      source,
      target,
      length: 80,
      related: true,
      curve: {
        start: { x: 100 + x + (reverse ? 80 : 0), y: 100 + y },
        control: { x: 100 + x + 40, y: 100 + y },
        end: { x: 100 + x + (reverse ? 0 : 80), y: 100 + y },
      },
    });
    const bowedReverse = (
      source: string,
      target: string,
      y: number,
      bow: number,
    ) => {
      const track = line(source, target, y, true);
      return {
        ...track,
        curve: { ...track.curve, control: { x: 150, y: 100 + y + bow } },
      };
    };
    const input = [
      line("a", "b", 10),
      bowedReverse("b", "a", 10, 7.8),
      line("c", "d", 20),
      bowedReverse("d", "c", 20, 8),
      line("e", "f", 90, false, 110),
      line("g", "h", 80, false, -40),
      { ...line("i", "j", 40), curve: undefined },
      {
        ...line("k", "l", -10),
        length: 185,
        curve: {
          start: { x: 80, y: 90 },
          control: { x: 150, y: 200 },
          end: { x: 220, y: 90 },
        },
      },
    ];
    const kept = flowEligible(input, {
      x: 100,
      y: 100,
      width: 100,
      height: 100,
    });
    assert.sameMembers(
      kept.map((track: FlowTrack) => track.key),
      ["c->d", "d->c", "g->h", "k->l"],
    );
    const schedule = new FlowSchedule();
    const lengths = [
      { ...tracks(1)[0]!, length: 11.99 },
      { ...tracks(2)[1]!, length: 12 },
    ];
    const seen = new Set<string>();
    for (let t = 0; t < 3000; t += 10)
      for (const signal of schedule.step(10, lengths, undefined))
        seen.add(signal.key);
    assert.deepEqual([...seen], [lengths[1]!.key]);
  });

  it("filters a curved track at rest by the curve itself rather than its control triangle", function () {
    const frame = { x: 0, y: 0, width: 200, height: 100 };
    const track = (dy: number) => ({
      ...tracks(1, 160)[0]!,
      source: "W0",
      curve: {
        start: { x: 20, y: -20 + dy },
        control: { x: 100, y: 4 + dy },
        end: { x: 180, y: -20 + dy },
      },
    });
    // The control point is inside the frame, but the curve reaches only y=-8.
    assert.isEmpty(flowEligible([track(0)], frame));
    // Moving the same curve down 12px puts its midpoint at y=4.
    const moved = track(12);
    assert.deepEqual(flowEligible([moved], frame), [moved]);
  });

  it("counts a long step as just 100ms and keeps progress through a stop", function () {
    const list = tracks(1, 90);
    const schedule = new FlowSchedule();
    const reference = new FlowSchedule();
    for (let t = 0; t < 300; t += 10) {
      schedule.step(10, list, undefined);
      reference.step(10, list, undefined);
    }
    const before = schedule.step(0, list, undefined)[0]!.progress;
    assert.isAbove(before, 0);
    // Advance the wall clock without any steps: a resumed frame gets only
    // running time, so even a long stop cannot move the signal.
    const now = Date.now;
    try {
      Date.now = () => now() + 60000;
      assert.equal(schedule.step(0, list, undefined)[0]!.progress, before);
    } finally {
      Date.now = now;
    }
    const after = schedule.step(5000, list, undefined);
    assert.deepEqual(byKey(after), byKey(reference.step(100, list, undefined)));
    assert.closeTo(after[0]!.progress, before + 0.05, 1e-9);
  });
});

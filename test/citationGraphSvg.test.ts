import { assert } from "chai";
import {
  CitationGraphSvg,
  GraphRenderingLimit,
  graphCitationColor,
  graphCitationFraction,
  graphCitationMaximum,
  graphCitationRamp,
  GRAPH_CITATION_COLORS,
} from "../src/modules/citationGraphSvg";
import {
  CitationGraphModel,
  projectCitationGraph,
  type GraphProjection,
} from "../src/modules/citationGraph";
import { parseRelationshipWork } from "../src/modules/relationshipData";
import {
  placeFreeNodes,
  type GraphPoint,
} from "../src/modules/citationGraphLayout";
import { renderTitle, titleText } from "../src/modules/richTitle";

// The free layout (design6-free.md, 2026-12-23). These cases rely on the
// render options `layout: "rings" | "free"` and `settling: boolean` (the
// first read still runs) and on `placeFreeNodes`; they need no other new
// name. A place is read where a reader sees it: the `translate(x,y)` of the
// work's `[data-map-node]` group. The year guides are `[data-map-ring]` and
// `.map-ring-label`, as before.
const SMALLEST = 36; // RING_MIN_ARC, which is not exported
const PARENTS = new Map([["W14", "W2"]]);
/** Two groups of six that each cite the next of their group and all cite
 * the root, and W14: a work of level 2 without a line, admitted by W2. */
const IDS = Array.from({ length: 14 }, (_, i) => `W${i + 1}`);
const LINKS: [string, string][] = [
  ...[2, 8].flatMap((start) =>
    Array.from({ length: 6 }, (_, i): [string, string][] => [
      [`W${start + i}`, "W1"],
      [`W${start + i}`, `W${start + ((i + 1) % 6)}`],
    ]).flat(),
  ),
];
const graphOf = (
  ids: readonly string[],
  links: readonly [string, string][] = LINKS,
): GraphProjection => ({
  nodes: ids.map((id) => ({
    id,
    depth: id === "W1" ? 0 : PARENTS.has(id) ? 2 : 1,
    metadata: parseRelationshipWork(
      {
        id,
        title: id,
        publication_date: `${id === "W1" ? 2014 : 2015 + (Number(id.slice(1)) % 6)}-03-01`,
      },
      "metadata",
    ),
  })),
  edges: links
    .filter((pair) => pair.every((id) => ids.includes(id)))
    .map(([citing, referenced]) => ({
      citing,
      referenced,
      evidence: [],
      disputed: false,
    })),
  contextRoot: null,
  scopeCount: ids.length,
});
const FULL = graphOf(IDS);

describe("Citation Map SVG in the native document environment", function () {
  function pointerFixture() {
    const document =
      Zotero.getMainWindow().document.implementation.createHTMLDocument(
        "Pointer fixture",
      );
    const selected: string[] = [];
    const renderer = new CitationGraphSvg(document, (id) => selected.push(id));
    document.body!.append(renderer.svg);
    const model = new CitationGraphModel({
      kind: "paper",
      root: "W1",
      direction: "references",
    });
    model.acceptNeighborhood(model.beginBase()!, {
      revision: 1,
      retrievedAt: 0,
      value: { ids: ["W2"], status: "complete" },
    });
    const graph = projectCitationGraph(model.snapshot());
    const render = (visible = graph, scope = graph) =>
      renderer.render(scope, visible, "W1", undefined, new Map(), new Set());
    render();
    // Synthetic events cannot acquire OS pointer capture. Stub only that boundary;
    // the real event handlers, SVG DOM and layout retention are exercised below.
    const captured = new Set<number>();
    Object.defineProperties(renderer.svg, {
      setPointerCapture: { value: (id: number) => captured.add(id) },
      hasPointerCapture: { value: (id: number) => captured.has(id) },
      releasePointerCapture: { value: (id: number) => captured.delete(id) },
    });
    const send = (
      type: string,
      overrides: Record<string, unknown> = {},
      node?: string,
    ) => {
      const event = document.createEvent("Event");
      event.initEvent(type, true, true);
      for (const [key, value] of Object.entries({
        pointerId: 1,
        button: 0,
        buttons: 1,
        clientX: 0,
        clientY: 0,
        ...overrides,
      }))
        Object.defineProperty(event, key, { value });
      (node
        ? renderer.svg.querySelector(`[data-map-node="${node}"]`)!
        : renderer.svg
      ).dispatchEvent(event);
    };
    return { renderer, graph, render, send, captured, selected };
  }

  it("fits just the requested works and restores a saved camera in the SVG", function () {
    // camera is readable and assignable as { x, y, width, height } in world
    // units, with assignment updating the visible viewBox immediately.
    const { renderer, graph } = pointerFixture();
    try {
      const full = {
        ...graph,
        nodes: [
          ...graph.nodes.map((node) => ({
            ...node,
            metadata: parseRelationshipWork(
              { id: node.id, title: node.id, publication_date: "1999-01-01" },
              "metadata",
            ),
          })),
          ...Array.from({ length: 8 }, (_, i) => ({
            ...graph.nodes[1]!,
            id: `W${i + 3}`,
            metadata: parseRelationshipWork(
              {
                id: `W${i + 3}`,
                title: `W${i + 3}`,
                publication_date: `${2000 + i}-01-01`,
              },
              "metadata",
            ),
          })),
        ],
      };
      const render = (visible: typeof full) =>
        renderer.render(
          visible,
          visible,
          "W1",
          undefined,
          new Map(),
          new Set(),
          new Map(),
          { layoutScope: full },
        );
      const box = () =>
        renderer.svg.getAttribute("viewBox")!.split(" ").map(Number);
      render(full);
      renderer.fit();
      const all = { ...renderer.camera };
      const allBox = box();
      assert.deepEqual(allBox, [all.x, all.y, all.width, all.height]);
      // Keep the full layout's outer rings and points while showing two works.
      const shown = { ...full, nodes: full.nodes.slice(0, 2) };
      render(shown);
      renderer.fit(new Set(["W1", "W2"]));
      const [x, y, width, height] = box();
      assert.isBelow(width, all.width);
      assert.isBelow(height, all.height);
      for (const id of ["W1", "W2"]) {
        const transform = renderer.svg
          .querySelector(`[data-map-node="${id}"]`)!
          .getAttribute("transform")!;
        const [, px, py] = transform.match(/translate\(([^,]+),([^)]+)\)/)!;
        assert.isAbove(Number(px), x);
        assert.isBelow(Number(px), x + width);
        assert.isAbove(Number(py), y);
        assert.isBelow(Number(py), y + height);
      }
      renderer.camera = all;
      assert.deepEqual(box(), allBox);
      renderer.fit();
      assert.deepEqual(
        box(),
        allBox,
        "Fit without ids still includes the whole graph",
      );
    } finally {
      renderer.dispose();
    }
  });

  it("retains hidden node positions and full-year layout across a bounded overview", function () {
    const { renderer, graph } = pointerFixture();
    const full = {
      ...graph,
      nodes: [
        ...graph.nodes,
        ...Array.from({ length: 203 }, (_, index) => ({
          ...graph.nodes[1]!,
          id: `W${index + 3}`,
        })),
      ],
    };
    const shown = {
      ...full,
      nodes: full.nodes.filter((node) => node.id === "W1" || node.id === "W2"),
    };
    const render = (drawing: typeof shown) =>
      renderer.render(
        drawing,
        drawing,
        "W1",
        undefined,
        new Map(),
        new Set(),
        new Map(),
        { layoutScope: full },
      );
    render(shown);
    const first = new Map(
      (renderer.retainedView() as { points: [string, GraphPoint][] }).points,
    );
    assert.lengthOf([...first], 205);
    assert.lengthOf(renderer.svg.querySelectorAll("[data-map-node]"), 2);
    const next = { ...shown, nodes: full.nodes.slice(-2), edges: [] };
    render(next);
    const retained = new Map(
      (renderer.retainedView() as { points: [string, GraphPoint][] }).points,
    );
    assert.deepEqual(retained.get("W2"), first.get("W2"));
    assert.deepEqual(retained.get("W205"), first.get("W205"));
    renderer.dispose();
  });

  it("describes node states and disputed evidence without losing directed timestamps", function () {
    const { renderer, graph } = pointerFixture();
    const evidenceGraph = {
      ...graph,
      edges: graph.edges.map((edge) => ({ ...edge, disputed: true })),
    };
    renderer.render(
      evidenceGraph,
      evidenceGraph,
      "W1",
      "W2",
      new Map(),
      new Set(),
      new Map(),
      {
        accessibleLabel: (id) => `${id}; In Library; Monitored; New Citation`,
        disputedLabel: "Conflicting evidence",
      },
    );
    assert.include(
      renderer.svg
        .querySelector('[data-map-node="W2"]')!
        .getAttribute("aria-label")!,
      "Monitored; New Citation",
    );
    const edge = renderer.svg.querySelector(".map-edge")!;
    assert.isTrue(edge.classList.contains("map-disputed"));
    assert.include(edge.textContent!, "Conflicting evidence");
    assert.include(edge.textContent!, graph.edges[0]!.referenced);
    assert.include(
      edge.textContent!,
      new Date(graph.edges[0]!.evidence[0]!.retrievedAt).toLocaleString(),
    );
    const body = renderer.svg.querySelector('[data-map-node="W2"]')!;
    const layers = body.querySelectorAll(".map-sphere, .map-selection");
    assert.isTrue(layers[0]!.classList.contains("map-sphere"));
    assert.isTrue(layers[1]!.classList.contains("map-selection"));
    renderer.dispose();
  });

  for (const attempt of [1, 2, 3, 4])
    it(`uses native manual themes without rebuilding SVG, dragging state or scrolled card actions (window ${attempt})`, async function () {
      this.timeout(20000);
      const runtime = (Zotero as unknown as { CitationTracker: typeof addon })
        .CitationTracker;
      const occlusionPref = "widget.windows.window_occlusion_tracking.enabled";
      const hasOcclusion = Services.prefs.getPrefType(occlusionPref) !== 0;
      const hadOcclusion = Services.prefs.prefHasUserValue(occlusionPref);
      const previousOcclusion = hasOcclusion
        ? Services.prefs.getBoolPref(occlusionPref)
        : undefined;
      const win = Zotero.getMainWindow().openDialog(
        `chrome://${runtime.data.config.addonRef}/content/citationCenter.xhtml`,
        "",
        "chrome,dialog=no,resizable",
      ) as Window;
      const pref = "browser.theme.toolbar-theme";
      const hadPref = Services.prefs.prefHasUserValue(pref);
      const previous = Services.prefs.getIntPref(pref, 2);
      const waits: {
        label: string;
        elapsed: number;
        ready: string;
        dark: boolean;
        pref: number;
        polls: number;
        longestTick: number;
        visibility: string;
        focused: boolean;
        occlusion: boolean | undefined;
      }[] = [];
      try {
        // This checks foreground theme materials. Windows may mark a focused
        // diagnostic window hidden mid-cycle when occlusion tracking is on;
        // hidden-window CSS scheduling is a separate lifecycle concern.
        if (hasOcclusion) Services.prefs.setBoolPref(occlusionPref, false);
        const wait = async (
          test: () => boolean,
          label = "native window document loads",
        ) => {
          const started = Date.now();
          const until = started + 4000;
          let polls = 0,
            longestTick = 0;
          while (!test() && Date.now() < until)
            await new Promise((resolve) => {
              const tick = Date.now();
              win.setTimeout(() => {
                polls++;
                longestTick = Math.max(longestTick, Date.now() - tick);
                resolve(undefined);
              }, 25);
            });
          const state = {
            label,
            elapsed: Date.now() - started,
            ready: win.document.readyState,
            dark: win.matchMedia("(prefers-color-scheme: dark)")!.matches,
            pref: Services.prefs.getIntPref(pref, 2),
            polls,
            longestTick,
            visibility: win.document.visibilityState,
            focused: win.document.hasFocus(),
            occlusion: hasOcclusion
              ? Services.prefs.getBoolPref(occlusionPref)
              : undefined,
          };
          waits.push(state);
          assert.isTrue(test(), `${label}: ${JSON.stringify(state)}`);
        };
        // Before the styles are there nothing can take the focus.
        await wait(
          () =>
            win.document.readyState === "complete" &&
            Boolean(win.document.getElementById("citation-center-host")),
        );
        const doc = win.document;
        const host = doc.getElementById("citation-center-host")!;
        const make = (tag: string) =>
          doc.createElementNS(
            "http://www.w3.org/1999/xhtml",
            tag,
          ) as HTMLElement;
        const region = make("section");
        region.id = "citation-center-map";
        const surface = make("div");
        surface.className = "map-surface";
        surface.style.cssText = "width:600px;height:400px;flex:none";
        region.append(surface);
        host.append(region);
        const { graph } = pointerFixture();
        const renderer = new CitationGraphSvg(doc, () => undefined);
        surface.append(renderer.svg);
        const deepGraph = {
          ...graph,
          nodes: graph.nodes.map((node) =>
            node.id === "W2" ? { ...node, depth: 2 } : node,
          ),
        };
        renderer.render(
          deepGraph,
          deepGraph,
          "W1",
          "W2",
          new Map(),
          new Set(),
          new Map(),
          { unread: new Set(["W2"]), monitored: new Set(["W2"]) },
        );
        const card = make("section");
        card.className = "map-popup";
        card.style.height = "180px";
        const action = make("button") as HTMLButtonElement;
        action.textContent = "Action";
        const content = make("div");
        content.style.height = "900px";
        const badgeFills = [
          ["referenceMembership", "local", "rgb(40, 126, 79)"],
          ["referenceMembership", "absent", "rgb(114, 114, 114)"],
          ["mapState", "unread", "rgb(13, 128, 130)"],
        ];
        const badges = badgeFills.map(([key, value]) => {
          const badge = make("span");
          badge.className = "cc-badge";
          badge.dataset[key!] = value;
          badge.textContent = "State";
          return badge;
        });
        card.append(action, ...badges, content);
        surface.append(card);
        const rootNode = renderer.svg.querySelector('[data-map-node="W1"]')!;
        const selectedNode = renderer.svg.querySelector(
          '[data-map-node="W2"]',
        )!;
        (rootNode as unknown as SVGElement).focus();
        renderer.setSelection("W1");
        assert.strictEqual(
          doc.activeElement,
          rootNode,
          "selection paint moves retain native node focus",
        );
        const tab = (target: Element, backward = false) => {
          const event = doc.createEvent("Event");
          event.initEvent("keydown", true, true);
          Object.defineProperty(event, "key", { value: "Tab" });
          Object.defineProperty(event, "shiftKey", { value: backward });
          target.dispatchEvent(event);
        };
        tab(rootNode);
        assert.strictEqual(doc.activeElement, selectedNode);
        tab(selectedNode);
        assert.isFalse(
          renderer.svg.contains(doc.activeElement),
          "native Tab exits the graph rather than cycling through reordered nodes",
        );
        (selectedNode as unknown as SVGElement).focus();
        tab(selectedNode, true);
        assert.strictEqual(doc.activeElement, rootNode);
        renderer.setSelection("W2");
        // Stable synthetic capture checks the renderer handler without an OS drag.
        const captures = new Set<number>();
        Object.defineProperties(renderer.svg, {
          setPointerCapture: { value: (id: number) => captures.add(id) },
          hasPointerCapture: { value: (id: number) => captures.has(id) },
          releasePointerCapture: { value: (id: number) => captures.delete(id) },
        });
        const event = doc.createEvent("Event");
        event.initEvent("pointerdown", true, true);
        for (const [key, value] of Object.entries({
          button: 0,
          pointerId: 9,
          clientX: 10,
          clientY: 10,
        }))
          Object.defineProperty(event, key, { value });
        renderer.svg.dispatchEvent(event);
        const retained = renderer.retainedView();
        const first = renderer.svg.firstChild;
        const node = renderer.svg.querySelector('[data-map-node="W2"]')!;
        const phase = node.querySelector(".map-breath")!.getAttribute("style");
        const coreBreath = renderer.svg.querySelector(
          '[data-map-core-marker="W1"] .map-reticle-breath',
        )!;
        const corePhase = coreBreath.getAttribute("style");
        action.focus({ preventScroll: true });
        card.scrollTop = 100;
        const scroll = card.scrollTop;
        win.focus();
        await wait(
          () => win.document.visibilityState === "visible",
          "foreground diagnostic window becomes visible",
        );
        for (const [value, dark] of [
          [1, false],
          [0, true],
          [1, false],
        ] as const) {
          win.focus();
          await wait(
            () => win.document.visibilityState === "visible",
            "theme cycle window is visible",
          );
          Services.prefs.setIntPref(pref, value);
          await wait(
            () =>
              win.matchMedia("(prefers-color-scheme: dark)")!.matches === dark,
            `native ${dark ? "dark" : "light"} media query settles`,
          );
          await wait(
            () =>
              win
                .getComputedStyle(surface)!
                .getPropertyValue("--map-air")
                .trim() === (dark ? "#ffffff" : "#6486a3"),
            `native ${dark ? "dark" : "light"} Map materials settle`,
          );
          assert.strictEqual(renderer.svg.firstChild, first);
          assert.strictEqual(doc.activeElement, action);
          assert.equal(card.scrollTop, scroll);
          assert.deepEqual(renderer.retainedView(), retained);
          assert.isTrue(captures.has(9));
          assert.equal(
            node.querySelector(".map-breath")!.getAttribute("style"),
            phase,
          );
          assert.equal(coreBreath.getAttribute("style"), corePhase);
          assert.equal(
            win.getComputedStyle(
              renderer.svg.querySelector(
                '[data-map-core-marker="W1"] .map-reticle',
              )!,
            )!.stroke,
            dark ? "rgb(122, 213, 240)" : "rgb(23, 107, 145)",
          );
          const head = renderer.svg.querySelector("#map-arrow path")!;
          assert.equal(
            win.getComputedStyle(renderer.svg.querySelector(".map-edge")!)!
              .pointerEvents,
            "none",
          );
          assert.equal(
            win.getComputedStyle(renderer.svg.querySelector(".map-edge-hit")!)!
              .pointerEvents,
            "stroke",
          );
          // The palette's tint: Aurora, until the Map says Ice.
          assert.equal(
            win.getComputedStyle(head)!.fill,
            dark ? "rgb(111, 240, 200)" : "rgb(6, 122, 106)",
          );
          const air = renderer.svg.querySelector("#map-atmosphere stop")!;
          assert.equal(
            win.getComputedStyle(air)!.stopColor,
            dark ? "rgb(255, 255, 255)" : "rgb(100, 134, 163)",
          );
          const alertStops = renderer.svg.querySelectorAll("#map-alert stop");
          assert.equal(
            win.getComputedStyle(alertStops[1]!)!.stopColor,
            dark ? "rgb(0, 0, 0)" : "rgb(240, 219, 171)",
          );
          assert.equal(
            win.getComputedStyle(alertStops[3]!)!.stopColor,
            dark ? "rgb(255, 210, 74)" : "rgb(209, 138, 21)",
          );
          assert.closeTo(
            Number(
              win.getComputedStyle(node.querySelector(".map-atmosphere")!)!
                .opacity,
            ),
            dark ? 0.9 : 0.78,
            0.0001,
          );
          assert.equal(win.getComputedStyle(node)!.opacity, "1");
          assert.equal(
            win.getComputedStyle(node.querySelector(".map-sphere")!)!.opacity,
            "1",
          );
          const wash = node.querySelector(".map-node-wash")!;
          const halo = make("span");
          halo.style.color = "var(--ct-halo)";
          surface.append(halo);
          assert.equal(win.getComputedStyle(wash)!.opacity, "0");
          node.classList.remove("map-foreground");
          node.classList.add("map-dim");
          assert.equal(
            win.getComputedStyle(node.querySelector(".map-sphere")!)!.opacity,
            dark ? "0.22" : "1",
          );
          assert.equal(
            win.getComputedStyle(wash)!.opacity,
            dark ? "0" : "0.68",
          );
          assert.equal(
            win.getComputedStyle(wash)!.fill,
            // The Map has no ground of its own; this is the opaque one that
            // stands for it.
            win.getComputedStyle(halo)!.color,
          );
          const edge = renderer.svg.querySelector(".map-edge")!;
          edge.classList.add("map-dim");
          assert.equal(
            win.getComputedStyle(edge)!.opacity,
            dark ? "0.22" : "0.12",
          );
          edge.classList.remove("map-dim");
          node.classList.remove("map-dim");
          node.classList.add("map-foreground");
          for (let i = 0; i < badges.length; i++) {
            const style = win.getComputedStyle(badges[i]!)!;
            assert.equal(style.backgroundColor, badgeFills[i]![2]);
            assert.equal(style.color, "rgb(255, 255, 255)");
          }
          assert.notEqual(
            win.getComputedStyle(node.querySelector(".map-selection")!)!
              .display,
            "none",
          );
        }
        renderer.dispose();
      } finally {
        this.test!.title += ` waits=${JSON.stringify(waits)}`;
        if (hadPref) Services.prefs.setIntPref(pref, previous);
        else Services.prefs.clearUserPref(pref);
        if (hadOcclusion)
          Services.prefs.setBoolPref(occlusionPref, previousOcclusion!);
        else if (hasOcclusion) Services.prefs.clearUserPref(occlusionPref);
        if (!win.closed) win.close();
      }
    });

  it("fits a small graph around its centre, not from the frame's corner", function () {
    // One ring (radius 90) is far below the camera's 400×300 floor; the
    // floor must grow around the graph (user review 2026-09-24: a small
    // graph sat in the left third of the frame).
    const { renderer } = pointerFixture();
    const view = renderer.retainedView() as {
      points: [string, { x: number; y: number }][];
      camera: { x: number; y: number; width: number; height: number };
    };
    const root = view.points.find(([id]) => id === "W1")![1];
    assert.equal(view.camera.width, 400, "the width floor applies");
    assert.isAtLeast(view.camera.height, 300);
    assert.closeTo(view.camera.x + view.camera.width / 2, root.x, 1e-6);
    // The extent keeps 24 units above the top ring for its year label, so
    // the vertical centre sits 12 units above the root.
    assert.closeTo(view.camera.y + view.camera.height / 2, root.y - 12, 1e-6);
  });

  it("pans the canvas instead of moving the root, and still selects it on a click", function () {
    const { renderer, send, selected } = pointerFixture();
    const view = () =>
      renderer.retainedView() as {
        points: [string, { x: number; y: number }][];
        camera: { x: number; y: number };
      };
    const before = view();
    send("pointerdown", {}, "W1");
    send("pointermove", { clientX: 80 });
    const after = view();
    assert.deepEqual(
      after.points.find(([id]) => id === "W1"),
      before.points.find(([id]) => id === "W1"),
      "the root keeps the rings' centre",
    );
    assert.notEqual(after.camera.x, before.camera.x, "the canvas panned");
    send("pointerup");
    assert.deepEqual(selected, [], "a drag is not a click");
    send("pointerdown", {}, "W1");
    send("pointerup", {}, "W1");
    assert.deepEqual(selected, ["W1"], "a click on the root selects it");
  });

  it("slides a dragged node along its year ring", function () {
    const { renderer, graph, send } = pointerFixture();
    renderer.render(
      graph,
      graph,
      "W1",
      undefined,
      new Map(),
      new Set(),
      new Map(),
      {
        subCores: new Set(["W2"]),
      },
    );
    const node = renderer.svg.querySelector('[data-map-node="W2"]')!;
    const marker = renderer.svg.querySelector('[data-map-core-marker="W2"]')!;
    const edge = renderer.svg.querySelector("path.map-edge")!;
    const definitions = renderer.svg.querySelector("defs")!;
    const previousPath = edge.getAttribute("d");
    const at = (id: string) =>
      (
        renderer.retainedView() as {
          points: [string, { x: number; y: number }][];
        }
      ).points.find(([node]) => node === id)![1];
    const root = at("W1");
    const before = Math.hypot(at("W2").x - root.x, at("W2").y - root.y);
    send("pointerdown", {}, "W2");
    send("pointermove", { clientX: 300, clientY: 40 });
    const after = at("W2");
    assert.strictEqual(
      renderer.svg.querySelector('[data-map-node="W2"]'),
      node,
    );
    assert.strictEqual(
      renderer.svg.querySelector('[data-map-core-marker="W2"]'),
      marker,
    );
    assert.equal(
      marker.getAttribute("transform"),
      node.getAttribute("transform"),
    );
    assert.strictEqual(renderer.svg.querySelector("path.map-edge"), edge);
    assert.strictEqual(renderer.svg.querySelector("defs"), definitions);
    assert.notEqual(edge.getAttribute("d"), previousPath);
    assert.closeTo(
      Math.hypot(after.x - root.x, after.y - root.y),
      before,
      1e-6,
      "the distance from the root, the year, is kept",
    );
    assert.closeTo(
      Math.atan2(after.y - root.y, after.x - root.x),
      Math.atan2(40 - root.y, 300 - root.x),
      1e-6,
      "the angle follows the pointer",
    );
    send("pointerup");
  });

  it("updates selection colours without replacing nodes, edges or their geometry", function () {
    const { renderer, graph } = pointerFixture();
    const nodes = [...renderer.svg.querySelectorAll("[data-map-node]")];
    const edges = [...renderer.svg.querySelectorAll("path.map-edge")];
    const geometry = edges.map((edge) => edge.getAttribute("d"));
    const expected = new CitationGraphSvg(
      renderer.svg.ownerDocument!,
      () => {},
    );
    const classes = (node: Element) => [...node.classList].sort();
    for (const selected of ["W1", "W2", undefined]) {
      renderer.setSelection(selected);
      expected.render(graph, graph, "W1", selected, new Map(), new Set());
      assert.sameMembers(
        [...renderer.svg.querySelectorAll("[data-map-node]")],
        nodes,
      );
      assert.sameMembers(
        [...renderer.svg.querySelectorAll("path.map-edge")],
        edges,
      );
      assert.deepEqual(
        edges.map((edge) => edge.getAttribute("d")),
        geometry,
      );
      for (const node of nodes)
        assert.deepEqual(
          classes(node),
          classes(
            expected.svg.querySelector(
              `[data-map-node="${node.getAttribute("data-map-node")}"]`,
            )!,
          ),
        );
      assert.deepEqual(
        edges.map((edge) => [classes(edge), edge.getAttribute("marker-end")]),
        [...expected.svg.querySelectorAll("path.map-edge")].map((edge) => [
          classes(edge),
          edge.getAttribute("marker-end"),
        ]),
      );
    }
    renderer.dispose();
    expected.dispose();
  });

  it("places selected neighbours above unrelated roots and incident edges above every sphere, then restores", function () {
    const { renderer, graph } = pointerFixture();
    const edge = graph.edges[0]!;
    const expanded = {
      ...graph,
      nodes: [
        ...graph.nodes,
        { ...graph.nodes[1]!, id: "W3", depth: 2 },
        { ...graph.nodes[1]!, id: "W4" },
      ],
      edges: [
        ...graph.edges,
        { ...edge, referenced: "W2", citing: "W3" },
        { ...edge, referenced: "W1", citing: "W4" },
      ],
    };
    renderer.render(expanded, expanded, "W1", undefined, new Map(), new Set());
    const nodes = new Map(
      [...renderer.svg.querySelectorAll("[data-map-node]")].map((node) => [
        node.getAttribute("data-map-node"),
        node,
      ]),
    );
    const edges = [...renderer.svg.querySelectorAll(".map-edge")];
    const geometry = edges.map((edge) => edge.getAttribute("d"));
    const mainMarker = renderer.svg.querySelector(
      '[data-map-core-marker="W1"]',
    )!;
    const markerLayer = mainMarker.parentElement!;
    assert.equal(markerLayer.getAttribute("pointer-events"), "none");
    const order = (node: Element) =>
      [
        ...renderer.svg.querySelectorAll(
          ".map-edge-hit, .map-edge, [data-map-node]",
        ),
      ].indexOf(node);
    for (const selected of ["W3", "W4", "W3", undefined]) {
      renderer.setSelection(selected);
      const foreground =
        selected === "W3"
          ? ["W2", "W3"]
          : selected === "W4"
            ? ["W1", "W4"]
            : [];
      for (const [id, node] of nodes) {
        assert.strictEqual(
          renderer.svg.querySelector(`[data-map-node="${id}"]`),
          node,
        );
        assert.equal(
          node.classList.contains("map-foreground"),
          foreground.includes(id!),
        );
        assert.equal(
          node.classList.contains("map-dim"),
          Boolean(selected) && !foreground.includes(id!),
        );
      }
      assert.strictEqual(
        renderer.svg.querySelector('[data-map-core-marker="W1"]'),
        mainMarker,
        "selection does not recreate the marker of the Main Core",
      );
      assert.lengthOf(mainMarker.querySelectorAll("line.map-reticle"), 4);
      assert.isTrue(
        Boolean(
          renderer.svg
            .querySelector(".map-foreground-edges")!
            .compareDocumentPosition(markerLayer) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        ),
        "the core's mark remains above related edges and unrelated spheres",
      );
      for (const incident of edges.filter((edge) =>
        edge.classList.contains("map-related"),
      ))
        for (const node of nodes.values())
          assert.isAbove(order(incident), order(node));
      for (const id of foreground)
        for (const [otherId, background] of nodes)
          if (!foreground.includes(otherId!))
            assert.isAbove(order(nodes.get(id)!), order(background));
      assert.deepEqual(
        edges.map((edge) => edge.getAttribute("d")),
        geometry,
      );
      for (const hit of renderer.svg.querySelectorAll(".map-edge-hit"))
        for (const node of nodes.values())
          assert.isBelow(order(hit), order(node));
      if (!selected)
        for (const edge of edges)
          for (const node of nodes.values())
            assert.isBelow(order(edge), order(node));
    }
    renderer.dispose();
  });

  it("binds a drag to one pointer and stops on capture loss, cancellation or missing buttons", function () {
    const { renderer, send, captured, selected } = pointerFixture();
    const initial = renderer.retainedView();
    send("pointerdown", {}, "W2");
    send("pointerdown", { pointerId: 2 }, "W1");
    send("pointermove", { pointerId: 2, clientX: 80 });
    send("pointerup", { pointerId: 2 });
    send("pointercancel", { pointerId: 2 });
    send("lostpointercapture", { pointerId: 2 });
    assert.deepEqual(renderer.retainedView(), initial);
    assert.isTrue(captured.has(1));
    assert.isEmpty(selected);
    send("pointerup");
    send("click", {}, "W2");
    assert.deepEqual(selected, ["W2"], "a click selects exactly once");
    assert.isEmpty([...captured]);
    for (const cancel of [
      "lostpointercapture",
      "pointercancel",
      "buttons",
      "suspend",
    ]) {
      send("pointerdown", {}, "W2");
      if (cancel === "buttons")
        send("pointermove", { buttons: 0, clientX: 80 });
      else if (cancel === "suspend") renderer.suspend();
      else send(cancel);
      const before = renderer.retainedView();
      send("pointermove", { clientX: 120 });
      send("pointerup");
      assert.deepEqual(renderer.retainedView(), before, cancel);
      assert.isEmpty([...captured], cancel);
      assert.deepEqual(selected, ["W2"], cancel);
    }
  });

  it("continues surviving-node drags but cancels hidden, removed and reconciled nodes", function () {
    for (const mode of ["retained", "hidden", "removed", "reconciled"]) {
      const { renderer, graph, render, send, captured } = pointerFixture();
      send("pointerdown", {}, "W2");
      const smaller = {
        ...graph,
        nodes: graph.nodes.filter((n) => n.id !== "W2"),
        edges: [],
      };
      if (mode === "retained") render();
      else if (mode === "hidden") render(smaller);
      else if (mode === "removed") render(smaller, smaller);
      else renderer.reconcileNodes((id) => (id === "W2" ? undefined : id));
      const before = renderer.retainedView();
      send("pointermove", { clientX: 80 });
      if (mode === "retained")
        assert.notDeepEqual(renderer.retainedView(), before);
      else {
        assert.deepEqual(renderer.retainedView(), before, mode);
        assert.isEmpty([...captured], mode);
      }
      send("pointerup");
      renderer.dispose();
    }
  });

  it("measures bounded native rendering and rejects oversized dense graphs without discarding the drawing", async function () {
    this.timeout(20000);
    const runtime = (Zotero as unknown as { CitationTracker: typeof addon })
      .CitationTracker;
    const url = `chrome://${runtime.data.config.addonRef}/content/citationCenter.xhtml`;
    const window = Zotero.getMainWindow().openDialog(
      url,
      "",
      "chrome,dialog=no,resizable,centerscreen",
    ) as Window;
    try {
      const deadline = Date.now() + 6000;
      while (
        window.document.documentURI !== url ||
        window.document.readyState !== "complete"
      ) {
        if (Date.now() > deadline)
          throw new Error("Native scale fixture did not load");
        await new Promise((resolve) =>
          Zotero.getMainWindow().setTimeout(resolve, 20),
        );
      }
      const document = window.document;
      const timer = window.performance;
      if (!timer) throw new Error("Native performance timer unavailable");
      const renderer = new CitationGraphSvg(document, () => undefined);
      renderer.svg.style.cssText = "width:1000px;height:600px";
      document.getElementById("citation-center-host")!.append(renderer.svg);
      const measurements: {
        nodes: number;
        edges: number;
        samplesMs: number[];
        selectionMs: number[];
      }[] = [];
      for (const [count, degree] of [
        [50, 2],
        [200, 10],
      ]) {
        const ids = Array.from({ length: count }, (_, i) => `W${i + 1}`);
        const model = new CitationGraphModel({
          kind: "collection",
          seeds: ids,
        });
        model.acceptWorks(
          model.hydrationToken(),
          ids.map((id, i) => ({
            revision: i + 1,
            retrievedAt: 0,
            value: parseRelationshipWork(
              {
                id,
                title: `Synthetic paper ${id} with a representative long title`,
                referenced_works: Array.from(
                  { length: degree },
                  (_, j) => ids[(i + j + 1) % count],
                ),
              },
              "references",
            ),
          })),
        );
        const graph = projectCitationGraph(model.snapshot());
        const samplesMs: number[] = [];
        for (let i = 0; i < 5; i++) {
          const start = timer.now();
          renderer.render(graph, graph, "", ids[i], new Map(), new Set());
          renderer.svg.getBoundingClientRect();
          renderer.svg
            .querySelector("[data-map-node]")!
            .getBoundingClientRect();
          samplesMs.push(Number((timer.now() - start).toFixed(2)));
          await new Promise((resolve) => window.setTimeout(resolve, 0));
        }
        assert.equal(
          renderer.svg.querySelectorAll("[data-map-node]").length,
          count,
        );
        assert.equal(
          renderer.svg.querySelectorAll("path.map-edge").length,
          count * degree,
        );
        const retained = renderer.svg.firstChild;
        const selectionMs: number[] = [];
        for (let i = 0; i < 5; i++) {
          const start = timer.now();
          renderer.setSelection(ids[i]);
          renderer.svg.getBoundingClientRect();
          selectionMs.push(Number((timer.now() - start).toFixed(2)));
          assert.strictEqual(renderer.svg.firstChild, retained);
          await new Promise((resolve) => window.setTimeout(resolve, 0));
        }
        const tooDense = {
          ...graph,
          edges: [
            ...graph.edges,
            ...Array.from(
              { length: 2001 - graph.edges.length },
              () => graph.edges[0],
            ),
          ],
        };
        assert.throws(
          () =>
            renderer.render(
              tooDense,
              tooDense,
              "",
              undefined,
              new Map(),
              new Set(),
            ),
          GraphRenderingLimit,
        );
        assert.strictEqual(renderer.svg.firstChild, retained);
        measurements.push({
          nodes: count,
          edges: graph.edges.length,
          samplesMs,
          selectionMs,
        });
      }
      renderer.suspend();
      assert.lengthOf(renderer.svg.childNodes, 0);
      assert.isNotEmpty(
        (renderer.retainedView() as { points: unknown[] }).points,
        "history suspension keeps layout",
      );
      renderer.dispose();
      assert.isEmpty(
        (renderer.retainedView() as { points: unknown[] }).points,
        "final disposal releases layout",
      );
      // Timings are observations, never machine-dependent pass/fail thresholds.
      this.test!.title += ` metrics=${JSON.stringify({ zotero: Zotero.version, measurements })}`;
    } finally {
      if (!window.closed) window.close();
    }
  });

  it("creates accessible text-only nodes and directed paths without interpreting titles as markup", function () {
    const document =
      Zotero.getMainWindow().document.implementation.createHTMLDocument(
        "Map renderer fixture",
      );
    const model = new CitationGraphModel({
      kind: "paper",
      root: "W1",
      direction: "references",
    });
    model.acceptNeighborhood(model.beginBase()!, {
      revision: 1,
      retrievedAt: 0,
      value: { ids: ["W2"], status: "complete" },
    });
    model.acceptWorks(model.hydrationToken(), [
      {
        revision: 2,
        retrievedAt: 0,
        value: parseRelationshipWork(
          { id: "W2", title: '<img src="bad" onerror="bad()">' },
          "metadata",
        ),
      },
    ]);
    const renderer = new CitationGraphSvg(document, () => undefined);
    document.body!.append(renderer.svg);
    const graph = projectCitationGraph(model.snapshot());
    renderer.render(graph, graph, "W1", undefined, new Map(), new Set());
    assert.equal(renderer.svg.namespaceURI, "http://www.w3.org/2000/svg");
    assert.equal(renderer.svg.querySelectorAll("[data-map-node]").length, 2);
    assert.equal(renderer.svg.querySelectorAll("path.map-edge").length, 1);
    assert.isNull(document.querySelector("img"));
    assert.include(
      renderer.svg
        .querySelector('[data-map-node="W2"]')!
        .getAttribute("aria-label")!,
      "<img",
    );
  });

  it("renders a title's markup rather than printing it", function () {
    // User report 2026-09-24: a sidebar row read
    // `GaAs<sub>0.51</sub>Sb<sub>0.49</sub>/InP`. Zotero keeps a small
    // citeproc-style markup set in its title fields and renders it
    // everywhere it shows a title; this plugin printed it.
    const document =
      Zotero.getMainWindow().document.implementation.createHTMLDocument(
        "Rich title fixture",
      );
    const node = document.createElement("div");
    const marked = "GaAs<sub>0.51</sub>Sb<sub>0.49</sub>/InP and H<sup>+</sup>";
    const text = renderTitle(node, marked);
    assert.equal(text, "GaAs0.51Sb0.49/InP and H+", "the words, no tags");
    assert.equal(titleText(marked), text, "the plain reading agrees");
    assert.lengthOf(node.querySelectorAll("sub"), 2);
    assert.lengthOf(node.querySelectorAll("sup"), 1);
    assert.equal(node.querySelector("sub")!.textContent, "0.51");
    assert.notInclude(node.textContent, "<sub>", "no tag survives as text");
    // A title with no markup is left exactly as it is, and rendering is
    // idempotent: the node is replaced, never appended to.
    assert.equal(renderTitle(node, "Plain title"), "Plain title");
    assert.equal(node.textContent, "Plain title");
    assert.equal(titleText("Plain title"), "Plain title");
    // Unbalanced markup cannot lose the words.
    assert.include(titleText("A <sub>broken"), "broken");
    // Control characters are stripped before anything reads the title:
    // a stored title can carry one, and a window title or accessible
    // label must not. The class is written as escapes, so the source
    // stays plain text.
    assert.equal(
      titleText("A\u0000B\u001fC\u007fD"),
      "ABCD",
      "no control character survives",
    );
  });

  it("scales a body against its own graph's highest citation count", function () {
    // User question 2026-09-24: the scale's top is the graph's own highest
    // count, not a fixed ceiling, and the curve is logarithmic so one
    // classic cannot flatten the rest.
    const rgb = (stop: string) =>
      `rgb(${parseInt(stop.slice(1, 3), 16)}, ${parseInt(
        stop.slice(3, 5),
        16,
      )}, ${parseInt(stop.slice(5, 7), 16)})`;
    assert.equal(graphCitationMaximum([3, null, 40, undefined]), 40);
    assert.equal(graphCitationMaximum([]), 0, "no known count, no scale");
    assert.equal(
      graphCitationColor(40, 40),
      rgb(GRAPH_CITATION_COLORS[GRAPH_CITATION_COLORS.length - 1]!),
    );
    assert.equal(
      graphCitationColor(400, 40),
      graphCitationColor(40, 40),
      "a count above the top clamps to it",
    );
    // The ramp starts above its own black so the least cited body reads
    // against the sky, which is why 0 is not the first stop.
    assert.notEqual(graphCitationColor(0, 40), rgb(GRAPH_CITATION_COLORS[0]!));
    assert.equal(
      graphCitationColor(0, 40),
      graphCitationRamp()[0],
      "the colour bar starts where the bodies do",
    );
    assert.lengthOf(graphCitationRamp(12), 12);
    // The same count reads differently against a different top: that is
    // what makes a small graph legible.
    assert.notEqual(graphCitationColor(20, 40), graphCitationColor(20, 4000));
    assert.isAbove(
      graphCitationFraction(20, 40),
      graphCitationFraction(20, 4000),
    );
    // Logarithmic, so a hundred against fifty thousand still reads well
    // clear of the bottom; a square root would have put it at 0.045.
    assert.isAbove(graphCitationFraction(100, 50000), 0.4);
    assert.equal(graphCitationFraction(50, 0), 0, "a graph with no scale");
  });

  it("draws a sphere whose body is the citation scale and whose marks are what the work is to you", function () {
    // User decision 2026-09-24, the sphere model: size and body colour are
    // how often the work was cited; the atmosphere is what it is to you,
    // absent, faint or bright; a ring system is a new unread citation. The
    // centre dot, the monitoring halo, the red star and the core paper's
    // own fill are all gone.
    const document =
      Zotero.getMainWindow().document.implementation.createHTMLDocument(
        "Map sphere fixture",
      );
    const model = new CitationGraphModel({
      kind: "paper",
      root: "W1",
      direction: "citing",
    });
    model.acceptNeighborhood(model.beginBase()!, {
      revision: 1,
      retrievedAt: 0,
      value: { ids: ["W2", "W3", "W4"], status: "complete" },
    });
    model.acceptWorks(model.hydrationToken(), [
      {
        revision: 2,
        retrievedAt: 0,
        value: parseRelationshipWork(
          { id: "W2", title: "W2", cited_by_count: 80 },
          "metadata",
        ),
      },
      {
        revision: 3,
        retrievedAt: 0,
        value: parseRelationshipWork(
          { id: "W4", title: "W4", cited_by_count: 8 },
          "metadata",
        ),
      },
    ]);
    const renderer = new CitationGraphSvg(document, () => undefined);
    document.body!.append(renderer.svg);
    const graph = projectCitationGraph(model.snapshot());
    renderer.render(
      graph,
      graph,
      "W1",
      undefined,
      new Map(),
      new Set(),
      new Map(),
      {
        memberships: new Map([
          ["W1", "local"],
          ["W2", "absent"],
          ["W3", "local"],
          ["W4", "local"],
        ]),
        monitored: new Set(["W1", "W3"]),
        unread: new Set(["W2", "W4"]),
        subCores: new Set(["W2", "W4"]),
      },
    );
    const node = (id: string) =>
      renderer.svg.querySelector(`[data-map-node="${id}"]`)!;
    const marker = (id: string) =>
      renderer.svg.querySelector(`[data-map-core-marker="${id}"]`)!;
    const body = (id: string) =>
      node(id).querySelector("circle.map-node-body")!;
    // The computed colour is an inline style, not a presentation
    // attribute: the stylesheet's neutral body would outrank an
    // attribute, which is how every sphere came out grey once.
    const bodyFill = (id: string) =>
      (body(id) as unknown as SVGElement & { style: CSSStyleDeclaration }).style
        .fill;
    // Every node is a sphere: one body, one shared light, no ring, dot,
    // halo or star anywhere in the drawing.
    for (const id of ["W1", "W2", "W3", "W4"]) {
      assert.exists(body(id), `${id} has a body`);
      assert.exists(
        node(id).querySelector("circle.map-node-light"),
        `${id} is lit`,
      );
    }
    for (const gone of [
      "circle.map-node-ring",
      "circle.map-dot",
      "circle.map-halo",
      "polygon.map-node-star",
      "circle.map-node-tint",
      "ellipse.map-ring-system",
      "ellipse.map-ring-casing",
      "circle.map-alert-rim",
    ])
      assert.isNull(renderer.svg.querySelector(gone), `${gone} is retired`);
    assert.exists(renderer.svg.querySelector("#map-sphere-light"));
    assert.exists(renderer.svg.querySelector("#map-atmosphere"));
    assert.exists(renderer.svg.querySelector("#map-alert"));
    // The atmosphere is what the work is to you: none, faint, bright.
    assert.isNull(
      node("W2").querySelector("circle.map-atmosphere"),
      "a work that is not yours has no atmosphere",
    );
    assert.exists(node("W4").querySelector("circle.map-atmosphere"));
    assert.isFalse(node("W4").classList.contains("map-monitored"));
    assert.exists(node("W3").querySelector("circle.map-atmosphere"));
    assert.isTrue(
      node("W3").classList.contains("map-monitored"),
      "monitored is the bright step of the same channel",
    );
    // An unread citation keeps its body colour and breathes inside its
    // own group. The glow and the library atmosphere have separate reaches.
    for (const id of ["W2", "W4"]) {
      const breath = node(id).querySelector("g.map-breath")!;
      assert.exists(breath, `${id} breathes`);
      const glow = node(id).querySelector("circle.map-alert-glow")!;
      assert.exists(glow, `${id} carries the corona`);
      assert.exists(
        breath.querySelector("circle.map-node-body"),
        "the body breathes",
      );
      // A click redraws the graph, so the period and the phase are the
      // renderer's: a new element resumes where the one it replaced was,
      // instead of snapping every corona back to full brightness.
      for (const animated of [breath, glow]) {
        const style = (animated as unknown as { style: CSSStyleDeclaration })
          .style;
        assert.equal(style.animationDuration, "2600ms");
        assert.match(
          style.animationDelay,
          /^(?:-\d+|0)ms$/,
          "the delay carries the work's phase",
        );
      }
    }
    // What keeps the corona off the atmosphere and off a pale body is a
    // dark shoulder inside its own gradient, not a rim drawn over them:
    // the rim read as a black ring louder than either light it separated
    // (user review 2026-09-25). An alerting work you hold keeps both
    // lights, and nothing but the gradient stands between them.
    assert.exists(node("W4").querySelector("circle.map-atmosphere"));
    const stops = [
      ...renderer.svg.querySelectorAll("#map-alert stop"),
    ] as Element[];
    assert.isAbove(
      Number(
        stops
          .find(
            (stop) => !stop.getAttribute("stop-color")!.includes("shoulder"),
          )!
          .getAttribute("offset")!
          .replace("%", ""),
      ),
      Number(
        stops
          .filter((stop) =>
            stop.getAttribute("stop-color")!.includes("shoulder"),
          )
          .at(-1)!
          .getAttribute("offset")!
          .replace("%", ""),
      ),
      "the dark shoulder sits inside the light it carries",
    );
    assert.isNull(node("W3").querySelector("circle.map-alert-glow"));
    assert.isNull(node("W3").querySelector("g.map-breath"));
    assert.equal(
      bodyFill("W2"),
      graphCitationColor(80, 80),
      "the most cited work sits at the top of this graph's scale",
    );
    assert.isNull(
      body("W2").getAttribute("fill"),
      "a presentation attribute would lose to the stylesheet",
    );
    assert.notEqual(
      bodyFill("W4"),
      bodyFill("W2"),
      "a flaring body still reports how often it was cited",
    );
    assert.equal(
      bodyFill("W3"),
      "",
      "an unknown count keeps the stylesheet's neutral body",
    );
    // The cores keep their ordinary bodies and state glows. The shape of the
    // reticle tells them apart: four ticks for the Main Core, two on opposite
    // sides for a sub-core, and no number.
    assert.isTrue(node("W1").classList.contains("map-root"));
    assert.equal(bodyFill("W1"), "");
    assert.equal(body("W1").getAttribute("r"), body("W3").getAttribute("r"));
    for (const [id, role, sides] of [
      ["W1", "main", ["down", "left", "right", "up"]],
      ["W2", "sub", ["left", "right"]],
      ["W4", "sub", ["left", "right"]],
    ] as const) {
      assert.equal(node(id).getAttribute("data-map-core-role"), role);
      const ticks = [...marker(id).querySelectorAll("line.map-reticle")];
      const side = (tick: Element) => {
        const x = Number(tick.getAttribute("x1"));
        const y = Number(tick.getAttribute("y1"));
        assert.isTrue((x === 0) !== (y === 0), "a tick points at the body");
        return x ? (x > 0 ? "right" : "left") : y > 0 ? "down" : "up";
      };
      assert.deepEqual(ticks.map(side).sort(), [...sides]);
      const breath = marker(id).querySelector(
        "g.map-reticle-breath",
      )! as unknown as SVGGElement;
      assert.lengthOf(
        breath.querySelectorAll("line.map-reticle"),
        ticks.length,
      );
      assert.equal(breath.style.animationDuration, "2400ms");
      assert.match(
        breath.style.animationDelay,
        /^(?:-\d+|0)ms$/,
        "the delay carries the work's phase, which can be the start",
      );
      assert.isNull(marker(id).querySelector(".map-reticle-pulse"));
      assert.isNull(marker(id).querySelector("text"), "no numeral");
      assert.equal(
        marker(id).getAttribute("transform"),
        node(id).getAttribute("transform"),
        "the mark stands at its work",
      );
    }
    assert.isFalse(node("W3").hasAttribute("data-map-core-role"));
    assert.isNull(renderer.svg.querySelector("circle.map-promoted-core"));
    assert.isNull(renderer.svg.querySelector('[data-map-core-marker="W3"]'));
    // The ticks clear whatever atmosphere the core paper carries.
    const radius = Number(body("W1").getAttribute("r"));
    const tick = marker("W1").querySelector("line.map-reticle")!;
    assert.isAbove(
      Math.abs(Number(tick.getAttribute("x1"))),
      radius * 1.4,
      "the reticle starts outside the atmosphere",
    );
    for (const id of ["W2", "W4"]) {
      const bodyRadius = Number(body(id).getAttribute("r"));
      const sideTick = marker(id).querySelector("line.map-reticle")!;
      assert.isAbove(
        Math.abs(Number(sideTick.getAttribute("x1"))),
        bodyRadius * 1.12 + 5.5,
        "the sub-core's reticle starts outside the largest unread glow",
      );
    }
    // A year label never covers a body (user decision 2026-09-24): it is
    // drawn under them, and keeps clear by sitting above its own ring,
    // far enough out that the largest body and its atmosphere cannot
    // reach it.
    const lastLabel = renderer.svg.querySelector(".map-ring-label")!;
    const lastNode = renderer.svg.querySelector("[data-map-node]")!;
    assert.isTrue(
      Boolean(
        lastLabel.compareDocumentPosition(lastNode) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      ),
      "the bodies are drawn over the labels",
    );
    // Gecko's SVG typings give className a different shape, which the
    // Element constraint on querySelectorAll rejects.
    const guides = [...renderer.svg.querySelectorAll("circle.map-ring")];
    const labels = [...renderer.svg.querySelectorAll("text.map-ring-label")];
    assert.isNotEmpty(labels);
    assert.lengthOf(labels, guides.length, "one label per ring");
    const centre = new Map(
      (renderer.retainedView() as { points: [string, GraphPoint][] }).points,
    ).get("W1")!;
    for (const [index, label] of labels.entries()) {
      const radius = Number(guides[index]!.getAttribute("r"));
      // Beside its own ring's line, close enough that no one has to work
      // out which ring it names; the drawing order is what keeps it off
      // the bodies (user decisions 2026-09-24).
      const outside = centre.y - Number(label.getAttribute("y")) - radius;
      assert.isAbove(outside, 0, "the label sits outside its ring");
      assert.isBelow(outside, 12, "and close beside its line");
    }
    // The breath is on while few bodies flare.
    assert.equal(renderer.svg.getAttribute("data-map-motion"), "on");
    // A core paper that is itself an unread citation keeps its ticks
    // outside the largest unread glow.
    renderer.render(
      graph,
      graph,
      "W1",
      undefined,
      new Map(),
      new Set(),
      new Map(),
      {
        memberships: new Map([["W1", "local"]]),
        monitored: new Set(["W1"]),
        unread: new Set(["W1"]),
      },
    );
    assert.isAbove(
      Math.abs(
        Number(
          marker("W1").querySelector("line.map-reticle")!.getAttribute("x1"),
        ),
      ),
      Number(body("W1").getAttribute("r")) * 1.12 + 5.5,
      "the reticle starts outside the largest unread glow",
    );
  });

  it("marks the Lines mode and preserves each unread work's breath and screen-pixel glow reach", async function () {
    this.timeout(20000);
    const runtime = (Zotero as unknown as { CitationTracker: typeof addon })
      .CitationTracker;
    const win = Zotero.getMainWindow().openDialog(
      `chrome://${runtime.data.config.addonRef}/content/citationCenter.xhtml`,
      "",
      "chrome,dialog=no,resizable",
    ) as Window;
    let renderer: CitationGraphSvg | undefined;
    try {
      const deadline = Date.now() + 4000;
      while (
        (win.document.readyState !== "complete" ||
          !win.document.getElementById("citation-center-host")) &&
        Date.now() < deadline
      )
        await new Promise((resolve) =>
          Zotero.getMainWindow().setTimeout(resolve, 25),
        );
      const doc = win.document;
      const host = doc.getElementById("citation-center-host")!;
      assert.exists(host);
      const region = doc.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "section",
      );
      region.id = "citation-center-map";
      const graphHost = doc.createElementNS(
        "http://www.w3.org/1999/xhtml",
        "div",
      ) as HTMLElement;
      graphHost.className = "map-graph";
      graphHost.style.cssText =
        "position:relative;width:600px;height:400px;flex:none";
      region.append(graphHost);
      host.append(region);
      const fixture = pointerFixture();
      const graph = {
        ...fixture.graph,
        nodes: fixture.graph.nodes.map((node) =>
          node.id === "W1"
            ? {
                ...node,
                metadata: parseRelationshipWork(
                  { id: "W1", title: "W1", cited_by_count: 80 },
                  "metadata",
                ),
              }
            : node,
        ),
      };
      fixture.renderer.dispose();
      renderer = new CitationGraphSvg(doc, () => undefined);
      graphHost.append(renderer.svg);
      const render = () =>
        renderer!.render(
          graph,
          graph,
          "W1",
          undefined,
          new Map(),
          new Set(),
          new Map(),
          {
            unread: new Set(["W1", "W2"]),
            memberships: new Map([["W1", "local"]]),
          },
        );
      const node = (id: string) =>
        renderer!.svg.querySelector(`[data-map-node="${id}"]`)!;
      const phase = (id: string) => {
        const breath = node(id).querySelector(
          ".map-breath",
        )! as unknown as SVGElement;
        return Number.parseFloat(breath.style.animationDelay);
      };
      const reticlePhase = () =>
        Number.parseFloat(
          (
            renderer!.svg.querySelector(
              '[data-map-core-marker="W1"] .map-reticle-breath',
            )! as unknown as SVGElement
          ).style.animationDelay,
        );
      const now = Date.now;
      let time = now();
      // Freeze only the phase clock, so redraw comparisons are independent
      // of the time needed to construct the SVG.
      Date.now = () => time;
      try {
        render();
        assert.equal(
          renderer.svg.getAttribute("data-map-lines"),
          "arrows",
          "a standalone SVG has no running flow",
        );
        const first = [phase("W1"), phase("W2")];
        const firstReticle = reticlePhase();
        assert.isTrue(first.every(Number.isFinite));
        assert.notEqual(
          first[0],
          first[1],
          "the two works do not pulse together",
        );
        time += 400;
        render();
        const wrapped = (value: number, period = 2600) =>
          ((value % period) + period) % period;
        assert.deepEqual(
          [phase("W1"), phase("W2")].map((delay) => wrapped(delay)),
          first.map((delay) => wrapped(delay - 400)),
        );
        assert.equal(
          wrapped(reticlePhase(), 2400),
          wrapped(firstReticle - 400, 2400),
          "the reticle goes on where it was",
        );
      } finally {
        Date.now = now;
      }
      const body = node("W1").querySelector(".map-node-body")!;
      const glow = node("W1").querySelector(".map-alert-glow")!;
      const air = node("W1").querySelector(".map-atmosphere")!;
      assert.exists(air);
      // The atmosphere's bright band is the peak of its radial gradient,
      // not the transparent edge of the enclosing circle.
      const gradientId = win
        .getComputedStyle(air)!
        .fill.match(/#([^"')]+)["']?\)/)![1]!;
      const peak = [
        ...doc.getElementById(gradientId)!.querySelectorAll("stop"),
      ].sort(
        (a, b) =>
          Number(win.getComputedStyle(b)!.stopOpacity) -
          Number(win.getComputedStyle(a)!.stopOpacity),
      )[0]! as unknown as SVGStopElement;
      const animations = [
        ...node("W1").querySelector(".map-breath")!.getAnimations(),
        ...glow.getAnimations(),
      ];
      assert.isAtLeast(animations.length, 2);
      // Seek native CSS animations through a full breath to measure actual
      // screen radii, including any animated transforms or circle geometry.
      for (const animation of animations) animation.pause();
      const radii: number[] = [];
      const reaches: number[] = [];
      const strengths: number[] = [];
      let largestGlow = 0,
        bandAtLargestGlow = 0;
      for (let t = 0; t <= 2600; t += 130) {
        for (const animation of animations)
          // Start a full period later so negative delays cannot put the
          // early samples before the animation's active interval.
          animation.currentTime =
            animation.effect!.getTiming().delay! + 2600 + t;
        const radius = body.getBoundingClientRect().width / 2;
        radii.push(radius);
        const glowRadius = glow.getBoundingClientRect().width / 2;
        reaches.push(glowRadius - radius);
        strengths.push(Number(win.getComputedStyle(glow)!.opacity));
        if (glowRadius > largestGlow) {
          largestGlow = glowRadius;
          bandAtLargestGlow =
            (air.getBoundingClientRect().width / 2) * peak.offset.baseVal;
        }
      }
      assert.closeTo(Math.min(...radii), 20, 0.5);
      assert.closeTo(Math.max(...radii) / Math.min(...radii), 1.12, 0.02);
      assert.closeTo(Math.min(...reaches), 2.5, 0.5);
      assert.closeTo(Math.max(...reaches), 5.5, 0.5);
      assert.closeTo(
        Math.min(...strengths) / Math.max(...strengths),
        0.3,
        0.03,
      );
      assert.closeTo(bandAtLargestGlow, largestGlow + 1.5, 0.5);
    } finally {
      renderer?.dispose();
      if (!win.closed) win.close();
    }
  });

  it("stops an edge a measured gap outside its target and sizes the head in screen pixels", function () {
    // User decisions 2026-09-24: the gap and the arrowhead are screen
    // measurements converted through the current scale, so they no longer
    // grow with the zoom or with the graph's own size.
    const document =
      Zotero.getMainWindow().document.implementation.createHTMLDocument(
        "Map edge fixture",
      );
    const renderer = new CitationGraphSvg(document, () => undefined);
    document.body!.append(renderer.svg);
    const model = new CitationGraphModel({
      kind: "paper",
      root: "W1",
      direction: "citing",
    });
    model.acceptNeighborhood(model.beginBase()!, {
      revision: 1,
      retrievedAt: 0,
      value: { ids: ["W2"], status: "complete" },
    });
    const graph = projectCitationGraph(model.snapshot());
    renderer.render(graph, graph, "W1", undefined, new Map(), new Set());
    // An unmeasured fixture surface leaves the scale at 1, so a screen
    // pixel is one graph unit here and the numbers read directly.
    const marker = renderer.svg.querySelector("marker")!;
    assert.equal(marker.getAttribute("markerUnits"), "userSpaceOnUse");
    assert.equal(marker.getAttribute("markerWidth"), "8");
    assert.equal(marker.getAttribute("refX"), "10", "the tip is the path end");
    assert.isNull(
      renderer.svg.querySelector("#map-arrow-related"),
      "the unreferenced head is gone",
    );
    const path = renderer.svg.querySelector("path.map-edge")!;
    const numbers = path
      .getAttribute("d")!
      .match(
        /^M ([\d.-]+) ([\d.-]+) Q ([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+)$/,
      )!
      .slice(1)
      .map(Number);
    const [sx, sy, , , ex, ey] = numbers as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const points = new Map(
      (renderer.retainedView() as { points: [string, GraphPoint][] }).points,
    );
    const source = points.get("W1")!;
    // W2 cites the root in a Citations Map, and the arrow follows the
    // citation forward in time (user decision 2026-09-24): it leaves the
    // work that was cited, here the root, and points at W2.
    assert.closeTo(
      Math.hypot(source.x - sx, source.y - sy),
      14,
      0.03,
      "the line leaves just outside the body of the work that was cited",
    );
    const target = points.get("W2")!;
    // Every body shares the 10px floor now, and the gap is 4px more; the
    // path's numbers are rounded to two decimals.
    assert.closeTo(Math.hypot(target.x - ex, target.y - ey), 14, 0.03);
    assert.isFalse(path.classList.contains("map-edge-hidden"));
  });

  it("asks for a node's details on a right-click, not on a click", function () {
    // User decision 2026-09-24: the map is the point, so an ordinary click
    // only reads it; the card is the right-click's (or the context-menu
    // key's, which Gecko delivers as the same event).
    const document =
      Zotero.getMainWindow().document.implementation.createHTMLDocument(
        "Map gesture fixture",
      );
    const chosen: { id: string; card?: boolean }[] = [];
    const renderer = new CitationGraphSvg(document, (id, card) =>
      chosen.push({ id, card }),
    );
    document.body!.append(renderer.svg);
    const model = new CitationGraphModel({
      kind: "paper",
      root: "W1",
      direction: "citing",
    });
    model.acceptNeighborhood(model.beginBase()!, {
      revision: 1,
      retrievedAt: 0,
      value: { ids: ["W2"], status: "complete" },
    });
    const graph = projectCitationGraph(model.snapshot());
    renderer.render(graph, graph, "W1", undefined, new Map(), new Set());
    // EventTarget, not Element: Gecko's SVG typings give className a
    // different shape, which an Element parameter would reject.
    const fire = (type: string, target: EventTarget) => {
      const event = document.createEvent("Event");
      event.initEvent(type, true, true);
      target.dispatchEvent(event);
      return event;
    };
    const node = renderer.svg.querySelector('[data-map-node="W2"]')!;
    fire("click", node);
    assert.deepEqual(chosen, [{ id: "W2", card: undefined }]);
    const menu = fire("contextmenu", node);
    assert.deepEqual(chosen[1], { id: "W2", card: true });
    assert.isTrue(menu.defaultPrevented, "no native menu over the graph");
    // The empty canvas has no details to ask for.
    const outside = fire("contextmenu", renderer.svg);
    assert.lengthOf(chosen, 2, "the canvas itself is not a node");
    assert.isFalse(outside.defaultPrevented);
  });

  it("rejects oversized drawing without changing graph facts", function () {
    const document =
      Zotero.getMainWindow().document.implementation.createHTMLDocument(
        "Map limit fixture",
      );
    const model = new CitationGraphModel({
      kind: "paper",
      root: "W1",
      direction: "references",
    });
    model.acceptNeighborhood(model.beginBase()!, {
      revision: 1,
      retrievedAt: 0,
      value: {
        ids: Array.from({ length: 200 }, (_, i) => `W${i + 2}`),
        status: "complete",
      },
    });
    const snapshot = model.snapshot(),
      graph = projectCitationGraph(snapshot);
    const renderer = new CitationGraphSvg(document, () => undefined);
    assert.throws(
      () =>
        renderer.render(graph, graph, "W1", undefined, new Map(), new Set()),
      GraphRenderingLimit,
    );
    assert.strictEqual(model.snapshot(), snapshot);
    assert.lengthOf(graph.nodes, 201);
  });

  describe("free layout", function () {
    /** What the design asks of a placement that depends on the graph alone. */
    const expected = (
      loaded: GraphProjection,
      fixed: ReadonlyMap<string, GraphPoint> = new Map(),
    ) =>
      placeFreeNodes(
        loaded.nodes.map(({ id }) => ({ id, parent: PARENTS.get(id) })),
        loaded.edges,
        "W1",
        fixed,
      );
    const distance = (a: GraphPoint, b: GraphPoint) =>
      Math.hypot(a.x - b.x, a.y - b.y);
    const same = (
      actual: ReadonlyMap<string, GraphPoint>,
      wanted: ReadonlyMap<string, GraphPoint>,
      ids: Iterable<string> = wanted.keys(),
      message = "",
    ) => {
      for (const id of ids) {
        assert.exists(actual.get(id), `${message} ${id} is drawn`);
        assert.exists(wanted.get(id), `${message} ${id} is expected`);
        assert.closeTo(
          actual.get(id)!.x,
          wanted.get(id)!.x,
          1e-6,
          message + id,
        );
        assert.closeTo(
          actual.get(id)!.y,
          wanted.get(id)!.y,
          1e-6,
          message + id,
        );
      }
    };
    const apart = (points: ReadonlyMap<string, GraphPoint>) => {
      for (const [id, a] of points)
        for (const [other, b] of points)
          if (id < other)
            assert.isAtLeast(
              distance(a, b),
              SMALLEST - 1e-6,
              `${id} and ${other}`,
            );
    };
    function fixture() {
      const document =
        Zotero.getMainWindow().document.implementation.createHTMLDocument(
          "Free layout fixture",
        );
      const renderer = new CitationGraphSvg(document, () => undefined);
      document.body!.append(renderer.svg);
      // Synthetic events cannot acquire OS pointer capture: stub that boundary
      // only, as the pointer fixture above does.
      const captured = new Set<number>();
      Object.defineProperties(renderer.svg, {
        setPointerCapture: { value: (id: number) => captured.add(id) },
        hasPointerCapture: { value: (id: number) => captured.has(id) },
        releasePointerCapture: { value: (id: number) => captured.delete(id) },
      });
      const send = (type: string, at: GraphPoint, node?: string) => {
        const event = document.createEvent("Event");
        event.initEvent(type, true, true);
        for (const [key, value] of Object.entries({
          pointerId: 1,
          button: 0,
          buttons: 1,
          clientX: at.x,
          clientY: at.y,
        }))
          Object.defineProperty(event, key, { value });
        (node
          ? renderer.svg.querySelector(`[data-map-node="${node}"]`)!
          : renderer.svg
        ).dispatchEvent(event);
      };
      /** Draws `shown` of the `loaded` graph, as the Map does with a filter, a
       * scope, a year, a level or the limit of 200 drawn works. */
      const draw = (
        layout: "rings" | "free",
        settling: boolean,
        loaded: GraphProjection,
        shown: GraphProjection = loaded,
      ) =>
        renderer.render(
          shown,
          shown,
          "W1",
          undefined,
          new Map(),
          new Set(),
          new Map(),
          { layoutScope: loaded, parents: PARENTS, layout, settling },
        );
      const places = () =>
        new Map(
          [...renderer.svg.querySelectorAll("[data-map-node]")].map(
            (node): [string, GraphPoint] => {
              const [, x, y] = node
                .getAttribute("transform")!
                .match(/translate\(([^,]+),([^)]+)\)/)!;
              return [
                node.getAttribute("data-map-node")!,
                { x: Number(x), y: Number(y) },
              ];
            },
          ),
        );
      const guides = () =>
        [...renderer.svg.querySelectorAll("[data-map-ring]")].map((ring) => [
          ring.getAttribute("data-map-ring"),
          ring.getAttribute("cx"),
          ring.getAttribute("cy"),
          ring.getAttribute("r"),
        ]);
      const labels = () =>
        [...renderer.svg.querySelectorAll(".map-ring-label")].map(
          (label) => label.textContent,
        );
      /** Presses a work where it stands, moves it by `by` and, unless the
       * drag is to stay open, lets it go. Returns where the pointer ended.
       * The detached document has no screen transform, so a pointer's client
       * position is its graph position. */
      const drag = (id: string, by: GraphPoint, release = true) => {
        const from = places().get(id)!;
        const to = { x: from.x + by.x, y: from.y + by.y };
        send("pointerdown", from, id);
        send("pointermove", to);
        if (release) send("pointerup", to);
        return to;
      };
      return { renderer, draw, places, guides, labels, drag, send };
    }

    it("draws Free without year guides and brings the Rings back as they were", function () {
      const { renderer, draw, places, guides, labels } = fixture();
      try {
        const marks = () => ({
          edges: renderer.svg.querySelectorAll("path.map-edge").length,
          radius: renderer.svg
            .querySelector('[data-map-node="W2"] .map-node-body')!
            .getAttribute("r"),
        });
        draw("rings", false, FULL);
        const ringPlaces = places(),
          ringGuides = guides(),
          ringLabels = labels(),
          ringMarks = marks();
        assert.lengthOf([...ringPlaces], IDS.length);
        assert.isAbove(ringGuides.length, 1);
        assert.lengthOf(ringLabels, ringGuides.length);
        draw("free", false, FULL);
        assert.lengthOf(guides(), 0, "no year guides in Free");
        assert.lengthOf(labels(), 0, "no year labels in Free");
        assert.deepEqual(marks(), ringMarks, "the same lines and sizes");
        const free = places();
        same(free, expected(FULL), IDS, "placed by the relations: ");
        assert.closeTo(free.get("W1")!.x, 0, 1e-9);
        assert.closeTo(free.get("W1")!.y, 0, 1e-9);
        assert.isTrue(
          IDS.some((id) => distance(free.get(id)!, ringPlaces.get(id)!) > 1),
          "Free is another picture than the rings",
        );
        // One map of points for both layouts would carry the free places into
        // the rings, which keep a retained work's angle.
        draw("rings", false, FULL);
        same(places(), ringPlaces, IDS, "rings again: ");
        assert.deepEqual(guides(), ringGuides);
        assert.deepEqual(labels(), ringLabels);
        draw("free", false, FULL);
        same(places(), free, IDS, "free again: ");
        assert.lengthOf(guides(), 0);
      } finally {
        renderer.dispose();
      }
    });

    it("places all loaded works by all their relations, so that what is shown moves nothing", function () {
      const first = fixture();
      try {
        const wanted = expected(FULL);
        // A filter, a scope, a year or a level shows three works at first:
        // they stand where the whole loaded graph puts them.
        const few = ["W1", "W2", "W9"];
        first.draw("free", false, FULL, graphOf(few));
        assert.sameMembers([...first.places().keys()], few);
        same(first.places(), wanted, few, "three shown: ");
        first.draw("free", false, FULL);
        same(first.places(), wanted, IDS, "all shown: ");
        const others = ["W1", "W3", "W4", "W10", "W14"];
        first.draw("free", false, FULL, graphOf(others));
        same(first.places(), wanted, others, "others shown: ");
        first.draw("free", false, FULL);
        same(first.places(), wanted, IDS, "all shown again: ");
      } finally {
        first.renderer.dispose();
      }
    });

    it("keeps a drag in Free over a redraw, a suspension and a switch to the Rings and back, each layout with its own drags", function () {
      const { renderer, draw, places, drag, send } = fixture();
      try {
        draw("rings", false, FULL);
        const ringPlaces = places();
        draw("free", false, FULL);
        const before = places();
        const dropped = drag("W3", { x: 120, y: 50 });
        const moved = new Map(before).set("W3", dropped);
        same(places(), moved, IDS, "a drag moves one work, freely: ");
        // A redraw that placed the settled graph anew would move the works
        // around the dragged one.
        draw("free", false, FULL);
        same(places(), moved, IDS, "redraw: ");
        renderer.suspend();
        draw("free", false, FULL);
        same(places(), moved, IDS, "after a suspension: ");
        draw("rings", false, FULL);
        same(places(), ringPlaces, IDS, "the Rings do not know the drag: ");
        // A quarter turn around the root, so that the angle changes.
        const centre = ringPlaces.get("W1")!,
          held = ringPlaces.get("W5")!;
        drag("W5", {
          x: centre.x - (held.y - centre.y) - held.x,
          y: centre.y + (held.x - centre.x) - held.y,
        });
        const ringMoved = places();
        assert.isAbove(
          distance(ringMoved.get("W5")!, ringPlaces.get("W5")!),
          1,
          "a drag in the Rings works as before",
        );
        assert.closeTo(
          distance(ringMoved.get("W5")!, ringMoved.get("W1")!),
          distance(ringPlaces.get("W5")!, ringPlaces.get("W1")!),
          1e-6,
          "along its year ring",
        );
        draw("free", false, FULL);
        same(places(), moved, IDS, "a drag in the Rings does not touch Free: ");
        draw("rings", false, FULL);
        same(places(), ringMoved, IDS, "and stays in the Rings: ");
        draw("free", false, FULL);
        // The root cannot be moved: a drag on it pans.
        const camera = { ...renderer.camera };
        send("pointerdown", { x: 0, y: 0 }, "W1");
        send("pointermove", { x: 80, y: 0 });
        send("pointerup", { x: 80, y: 0 });
        same(places(), moved, IDS, "after a drag on the root: ");
        assert.notEqual(renderer.camera.x, camera.x, "the canvas panned");
        // A work that takes over another's identity takes over its place.
        renderer.reconcileNodes((id) => (id === "W3" ? "W33" : id));
        const renamed = IDS.map((id) => (id === "W3" ? "W33" : id));
        draw(
          "free",
          false,
          graphOf(
            renamed,
            LINKS.map(
              (pair) =>
                pair.map((id) => (id === "W3" ? "W33" : id)) as [
                  string,
                  string,
                ],
            ),
          ),
        );
        same(
          places(),
          new Map(moved).set("W33", dropped),
          renamed,
          "after a reconciliation: ",
        );
      } finally {
        renderer.dispose();
      }
    });

    it("ends the first read with the same places for any order of arrival, and then adds a later work without moving the others", function () {
      const orders = [
        [
          ["W1", "W2", "W3", "W8"],
          ["W1", "W2", "W3", "W8", "W4", "W9", "W10", "W14"],
          IDS,
        ],
        [
          ["W1", "W13", "W12", "W7", "W6", "W14"],
          ["W1", "W13", "W12", "W7", "W6", "W14", "W2", "W11", "W5"],
          IDS,
        ],
      ];
      const fixtures = orders.map((order) => {
        const made = fixture();
        for (const loaded of order) made.draw("free", true, graphOf(loaded));
        // The drawing made once more when the read ends is the one that stays.
        made.draw("free", false, FULL);
        return made;
      });
      try {
        const [one, other] = fixtures.map((made) => made.places());
        same(one!, other!, IDS, "two orders of arrival: ");
        same(one!, expected(FULL), IDS, "the graph alone decides: ");
        // A later level adds a work that cites the work farthest out.
        const far = IDS.slice(1).reduce((a, b) =>
          distance(one!.get(a)!, { x: 0, y: 0 }) >=
          distance(one!.get(b)!, { x: 0, y: 0 })
            ? a
            : b,
        );
        const grown = graphOf([...IDS, "W20"], [...LINKS, ["W20", far]]);
        const { draw, places } = fixtures[0]!;
        draw("free", false, grown);
        const after = places();
        same(after, one!, IDS, "a later work moves no other: ");
        const added = after.get("W20")!;
        assert.exists(added);
        assert.isBelow(
          distance(added, after.get(far)!),
          distance(added, { x: 0, y: 0 }),
          "it stands beside the work it cites",
        );
        apart(after);
        draw("free", false, grown);
        same(places(), after, [...IDS, "W20"], "redraw: ");
      } finally {
        for (const made of fixtures) made.renderer.dispose();
      }
    });

    it("keeps a work dragged during the first read where it was dropped and places nothing during the drag", function () {
      const { renderer, draw, places, drag, send } = fixture();
      try {
        const early = IDS.slice(0, 8);
        // The first answers carry the lines to the root only.
        draw(
          "free",
          true,
          graphOf(
            early,
            LINKS.filter(([, referenced]) => referenced === "W1"),
          ),
        );
        const dropped = drag("W3", { x: 150, y: -90 }, false);
        const during = places();
        assert.closeTo(during.get("W3")!.x, dropped.x, 1e-6);
        assert.closeTo(during.get("W3")!.y, dropped.y, 1e-6);
        // An answer with more lines arrives while the reader holds the work.
        draw("free", true, graphOf(early));
        same(places(), during, early, "during the drag: ");
        send("pointerup", dropped);
        draw("free", true, graphOf(IDS.slice(0, 11)));
        assert.closeTo(places().get("W3")!.x, dropped.x, 1e-6);
        assert.closeTo(places().get("W3")!.y, dropped.y, 1e-6);
        draw("free", false, FULL);
        // The end depends on the graph and on what the reader dragged.
        same(
          places(),
          expected(FULL, new Map([["W3", dropped]])),
          IDS,
          "the end of the read: ",
        );
        assert.isAbove(
          distance(expected(FULL).get("W3")!, dropped),
          SMALLEST,
          "the drop is not where the graph alone puts the work",
        );
      } finally {
        renderer.dispose();
      }
    });

    it("places only the drawn works of more than 200 and keeps every place a work once had", function () {
      const ids = Array.from({ length: 205 }, (_, i) => `W${i + 1}`);
      const many = graphOf(
        ids,
        ids.slice(1).flatMap((id, i): [string, string][] => [
          [id, "W1"],
          [id, ids[1 + ((i + 1) % 204)]!],
          [id, ids[1 + ((i + 17) % 204)]!],
        ]),
      );
      const firstIds = ids.slice(0, 150);
      const secondIds = ["W1", ...ids.slice(100)];
      const shown = (wanted: readonly string[]) => ({
        ...many,
        nodes: many.nodes.filter((node) => wanted.includes(node.id)),
        edges: many.edges.filter(
          (edge) =>
            wanted.includes(edge.citing) && wanted.includes(edge.referenced),
        ),
      });
      const { renderer, draw, places } = fixture();
      try {
        // Also during the first read: here the order of arrival may show.
        draw("free", true, many, shown(firstIds));
        const first = places();
        assert.lengthOf([...first], 150);
        for (const point of first.values())
          assert.isTrue(Number.isFinite(point.x) && Number.isFinite(point.y));
        assert.closeTo(distance(first.get("W1")!, { x: 0, y: 0 }), 0, 1e-9);
        apart(first);
        draw("free", true, many, shown(secondIds));
        const second = places();
        assert.lengthOf([...second], 106);
        const kept = secondIds.filter((id) => firstIds.includes(id));
        assert.lengthOf(kept, 51);
        same(second, first, kept, "a work that had a place keeps it: ");
        for (const point of second.values())
          assert.isTrue(Number.isFinite(point.x) && Number.isFinite(point.y));
        apart(second);
        draw("free", false, many, shown(firstIds));
        same(places(), first, firstIds, "at the end of the read: ");
        draw("free", false, many, shown(secondIds));
        same(places(), second, secondIds, "and afterwards: ");
      } finally {
        renderer.dispose();
      }
    });

    for (const ended of [false, true])
      it(`gives a work that arrives during a drag a place, moves no other and places the graph anew at the drop${ended ? ", also when the first read ended during the drag" : ""}`, function () {
        const { renderer, draw, places, drag, send } = fixture();
        try {
          const early = IDS.slice(0, 8),
            later = IDS.slice(0, 11);
          draw("free", true, graphOf(early));
          const dropped = drag("W3", { x: 150, y: -90 }, false);
          const during = places();
          draw("free", true, graphOf(later));
          const grown = places();
          same(grown, during, early, "an arrival moves no other: ");
          for (const id of later.slice(8)) {
            const point = grown.get(id)!;
            assert.exists(point, `${id} is drawn`);
            assert.isTrue(Number.isFinite(point.x) && Number.isFinite(point.y));
            for (const [other, at] of grown)
              if (other !== id)
                assert.isAtLeast(
                  distance(point, at),
                  SMALLEST - 1e-6,
                  `${id} and ${other}`,
                );
          }
          const last = ended ? IDS : later;
          if (ended) {
            draw("free", false, FULL);
            same(places(), grown, later, "the end of the read waits: ");
          }
          // No render follows from outside: the drop itself draws.
          send("pointerup", dropped);
          const wanted = expected(graphOf(last), new Map([["W3", dropped]]));
          assert.isTrue(
            later.some((id) => distance(wanted.get(id)!, grown.get(id)!) > 1),
            "the placement anew is another picture than the one held",
          );
          same(places(), wanted, last, "the drop places the graph anew: ");
          draw("free", !ended, graphOf(last));
          same(places(), wanted, last, "and the next drawing agrees: ");
        } finally {
          renderer.dispose();
        }
      });

    it("keeps the places of its last drawing when the first read passes 200 loaded works", function () {
      const ids = Array.from({ length: 205 }, (_, i) => `W${i + 1}`);
      const links = ids.slice(1).flatMap((id, i): [string, string][] => [
        [id, "W1"],
        [id, ids[1 + ((i + 1) % 204)]!],
        [id, ids[1 + ((i + 17) % 204)]!],
      ]);
      const { renderer, draw, places } = fixture();
      try {
        const before = ids.slice(0, 150),
          drawn = ids.slice(0, 190);
        draw("free", true, graphOf(before, links));
        const last = places();
        assert.lengthOf([...last], 150);
        // The next answer brings the 205th work; 190 are drawn.
        draw("free", true, graphOf(ids, links), graphOf(drawn, links));
        const passed = places();
        assert.lengthOf([...passed], 190);
        same(passed, last, before, "passing 200: ");
        for (const point of passed.values())
          assert.isTrue(Number.isFinite(point.x) && Number.isFinite(point.y));
        draw("free", false, graphOf(ids, links), graphOf(drawn, links));
        same(places(), passed, drawn, "the end of the read: ");
      } finally {
        renderer.dispose();
      }
    });

    describe("the two relations of the star", function () {
      /** W1 cites W2 to W4 and is cited by W5 to W8; W5 cites W2 as well. */
      const LEFT = ["W2", "W3", "W4"];
      const RIGHT = ["W5", "W6", "W7", "W8"];
      const both = (
        left = LEFT,
        right = RIGHT,
      ): { graph: GraphProjection; sides: Map<string, "left" | "right"> } => ({
        graph: graphOf(
          ["W1", ...left, ...right],
          [
            ...left.map((id): [string, string] => ["W1", id]),
            ...right.map((id): [string, string] => [id, "W1"]),
            ["W5", "W2"],
          ],
        ),
        sides: new Map([
          ...right.map((id) => [id, "right"] as const),
          ...left.map((id) => [id, "left"] as const),
        ]),
      });
      const drawBoth = (
        renderer: CitationGraphSvg,
        layout: "rings" | "free",
        { graph, sides } = both(),
        selected?: string,
      ) =>
        renderer.render(
          graph,
          graph,
          "W1",
          selected,
          new Map(),
          new Set(),
          new Map(),
          { layoutScope: graph, layout, sides },
        );
      const colours = (renderer: CitationGraphSvg) =>
        Object.fromEntries(
          [...renderer.svg.querySelectorAll("path.map-edge")].map((line) => [
            line.querySelector("title")!.textContent!.split("\n")[0],
            `${line.classList.contains("map-edge-up") ? "up" : ""}${line.classList.contains("map-edge-down") ? "down" : ""} ${line.getAttribute("marker-end")}`,
          ]),
        );
      const rest = () => ({
        ...Object.fromEntries(
          LEFT.map((id) => [`${id} → W1`, "up url(#map-arrow-up)"]),
        ),
        ...Object.fromEntries(
          RIGHT.map((id) => [`W1 → ${id}`, "down url(#map-arrow-down)"]),
        ),
        "W2 → W5": " url(#map-arrow)",
      });

      it("gives the star's lines the colour of their relation, through every selection, and the light with them", function () {
        const { renderer } = fixture();
        try {
          drawBoth(renderer, "rings");
          assert.deepEqual(colours(renderer), rest());
          const tints = () =>
            Object.fromEntries(
              renderer
                .flowScene()
                .tracks.map(({ key, tint }) => [key, tint ?? ""]),
            );
          const lights = {
            "W2->W1": "up",
            "W3->W1": "up",
            "W4->W1": "up",
            "W1->W5": "down",
            "W1->W6": "down",
            "W1->W7": "down",
            "W1->W8": "down",
            "W2->W5": "",
          };
          assert.deepEqual(tints(), lights);
          // W2 cites nothing here: a selection alone would draw both blue.
          renderer.setSelection("W2");
          assert.deepEqual(colours(renderer), {
            ...rest(),
            "W2 → W5": "down url(#map-arrow-down)",
          });
          assert.isTrue(
            renderer.svg
              .querySelector(".map-foreground-edges")!
              .textContent!.includes("W2 → W1"),
            "emphasised with the others of the selected work",
          );
          renderer.setSelection("W5");
          assert.deepEqual(colours(renderer), {
            ...rest(),
            "W2 → W5": "up url(#map-arrow-up)",
          });
          assert.deepEqual(tints(), lights);
          renderer.setSelection("W1");
          assert.deepEqual(colours(renderer), rest());
          renderer.setSelection(undefined);
          assert.deepEqual(colours(renderer), rest());
        } finally {
          renderer.dispose();
        }
      });

      it("keeps a dragged work on its half, at the end beyond which the pointer is", function () {
        const { renderer, places, drag, send } = fixture();
        const root = () => places().get("W1")!;
        const top = (id: string) => {
          const { x, y } = places().get(id)!;
          return Math.atan2(Math.abs(x - root().x), root().y - y);
        };
        try {
          drawBoth(renderer, "rings");
          const others = () =>
            [...places()].filter(([id]) => id !== "W3" && id !== "W6");
          const before = others();
          for (const [id, sign] of [
            ["W3", -1],
            ["W6", 1],
          ] as const) {
            const radius = distance(places().get(id)!, root());
            const to = (x: number, y: number) => {
              const from = places().get(id)!;
              drag(id, {
                x: root().x + x - from.x,
                y: root().y + y - from.y,
              });
              assert.closeTo(
                distance(places().get(id)!, root()),
                radius,
                1e-6,
                "its year",
              );
              assert.isAbove(sign * (places().get(id)!.x - root().x), 0, id);
              return top(id);
            };
            assert.closeTo(to(sign * 50, 0), Math.PI / 2, 1e-6);
            const high = to(sign, -200);
            assert.isAbove(high, 0.2, "clear of the years");
            assert.closeTo(to(-sign * 30, -200), high, 1e-6, "past the top");
            assert.closeTo(to(-sign * 30, 50), high, 1e-6, "and stays there");
            to(sign * 50, 50);
            const low = to(sign, 200);
            assert.isAbove(low, Math.PI / 2);
            assert.isBelow(low, Math.PI, "clear of the seam");
            assert.closeTo(to(-sign * 30, 200), low, 1e-6, "past the foot");
          }
          assert.deepEqual(others(), before, "the others stay");
          const kept = places().get("W3")!;
          drawBoth(renderer, "rings");
          assert.deepEqual(places().get("W3"), kept, "over a redraw");
          drawBoth(renderer, "free");
          const y = places().get("W6")!.y;
          drag("W6", { x: -1000, y: 25 });
          assert.isAtLeast(places().get("W6")!.x - root().x, 36);
          assert.closeTo(places().get("W6")!.y, y + 25, 1e-6);
          void send;
        } finally {
          renderer.dispose();
        }
      });

      it("parts two dragged works of Clusters when more works widen the gap", function () {
        const { renderer, places, drag } = fixture();
        try {
          drawBoth(renderer, "free");
          const put = (id: string, x: number, y: number) => {
            const from = places().get(id)!;
            drag(id, { x: x - from.x, y: y - from.y });
          };
          put("W5", 50, 300);
          put("W6", 86.5, 300);
          const y = places().get("W5")!.y;
          assert.closeTo(
            distance(places().get("W5")!, places().get("W6")!),
            36,
            2,
          );
          drawBoth(
            renderer,
            "free",
            both(LEFT, [
              ...RIGHT,
              ...Array.from({ length: 190 }, (_, i) => `W${i + 100}`),
            ]),
          );
          const [a, b] = ["W5", "W6"].map((id) => places().get(id)!);
          assert.isAbove(a.x, 80, "the gap is wider");
          assert.isAtLeast(distance(a, b), 36 - 1e-6);
          assert.isAtMost(Math.abs(a.y - y) + Math.abs(b.y - y), 40);
        } finally {
          renderer.dispose();
        }
      });

      it("moves a work that becomes shared to the left, without the place it was dragged to, and keeps its selection", function () {
        const { renderer, places, drag } = fixture();
        try {
          for (const layout of ["rings", "free"] as const) {
            drawBoth(renderer, layout, both(), "W6");
            drag("W6", { x: 40, y: 90 });
            drag("W7", { x: 30, y: 60 });
            const dragged = places().get("W7")!;
            const old = places().get("W6")!;
            const next = both(
              [...LEFT, "W6"],
              RIGHT.filter((id) => id !== "W6"),
            );
            drawBoth(renderer, layout, next, "W6");
            assert.isBelow(
              places().get("W6")!.x,
              places().get("W1")!.x,
              layout,
            );
            assert.isAbove(
              Math.abs(places().get("W6")!.y - old.y),
              1,
              "its old place is gone",
            );
            const angle = ({ x, y }: GraphPoint) => Math.atan2(y, x);
            assert.closeTo(
              angle(places().get("W7")!),
              angle(dragged),
              1e-6,
              "the other drag holds",
            );
            assert.isTrue(
              renderer.svg
                .querySelector('[data-map-node="W6"]')!
                .classList.contains("map-selected"),
            );
          }
        } finally {
          renderer.dispose();
        }
      });

      it("draws half circles with their own years beside the seam", function () {
        const { renderer, labels } = fixture();
        try {
          drawBoth(renderer, "rings");
          const halves = [...renderer.svg.querySelectorAll("[data-map-ring]")];
          assert.deepEqual(
            halves.map((ring) => [
              ring.localName,
              ring.getAttribute("data-map-half"),
              ring.getAttribute("data-map-ring"),
            ]),
            [
              ["path", "left", "2017"],
              ["path", "left", "2018"],
              ["path", "left", "2019"],
              ["path", "right", "2015"],
              ["path", "right", "2016"],
              ["path", "right", "2017"],
              ["path", "right", "2020"],
            ],
          );
          assert.deepEqual(
            labels(),
            halves.map((ring) => ring.getAttribute("data-map-ring")),
          );
          const x = (label: Element) => Number(label.getAttribute("x"));
          const texts = [...renderer.svg.querySelectorAll(".map-ring-label")];
          assert.isTrue(texts.slice(0, 3).every((label) => x(label) < 0));
          assert.isTrue(texts.slice(3).every((label) => x(label) > 0));
        } finally {
          renderer.dispose();
        }
      });
    });
  });
});

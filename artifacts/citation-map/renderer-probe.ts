import { CitationGraphSvg } from "../../src/modules/citationGraphSvg";
import {
  CitationGraphModel,
  projectCitationGraph,
} from "../../src/modules/citationGraph";
import { parseRelationshipWork } from "../../src/modules/relationshipData";

const canvas = document.getElementById("canvas")!;
const status = document.getElementById("status")!;
let renderer: CitationGraphSvg;
let selected = "W1";
let model: CitationGraphModel;
let count = 20;
function draw() {
  const graph = projectCitationGraph(model.snapshot());
  const before = performance.now();
  try {
    renderer.render(
      graph,
      graph,
      "W1",
      selected,
      new Map(
        graph.nodes.map((n) => [
          n.id,
          n.id === "W1" ? "In Library" : "Unresolved",
        ]),
      ),
      new Set(),
    );
    status.textContent = `${count} nodes, ${graph.edges.length} edges. Layout + SVG DOM update: ${(performance.now() - before).toFixed(2)} ms. Selected ${selected}. Synthetic browser probe; not native Zotero acceptance.`;
  } catch {
    canvas.replaceChildren();
    status.textContent =
      "Graph drawing limit reached; same-scope list fallback required.";
  }
}
function load(size: number) {
  count = size;
  selected = "W1";
  model = new CitationGraphModel({
    kind: "paper",
    root: "W1",
    direction: "references",
  });
  const ids = Array.from({ length: size }, (_, i) => `W${i + 1}`);
  model.acceptNeighborhood(model.beginBase()!, {
    revision: 1,
    retrievedAt: 0,
    value: { ids: ids.slice(1), status: "complete" },
  });
  model.acceptWorks(
    model.hydrationToken(),
    ids.map((id, i) => ({
      revision: 2,
      retrievedAt: 0,
      value: parseRelationshipWork(
        {
          id,
          title:
            i === 0
              ? "Synthetic root: optical devices"
              : i % 3 === 0
                ? "合成示例：飞秒激光制备光波导的长标题研究"
                : `Synthetic paper ${i}: nonlinear optical waveguides`,
          referenced_works: i
            ? [ids[(i % (size - 1)) + 1], "W1"]
            : ids.slice(1),
        },
        "references",
      ),
    })),
  );
  renderer = new CitationGraphSvg(document, (id) => {
    selected = id;
    draw();
  });
  canvas.replaceChildren(renderer.svg);
  draw();
}
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-size]",
))
  button.addEventListener("click", () => load(Number(button.dataset.size)));
document.getElementById("fit")!.addEventListener("click", () => renderer.fit());
document.getElementById("theme")!.addEventListener("click", () => {
  document.documentElement.style.colorScheme =
    document.documentElement.style.colorScheme === "dark" ? "light" : "dark";
});
load(20);

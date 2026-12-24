# SVG renderer probe, 2026-09-21

> Synthetic browser observations for the initial Paper Map implementation.
> This is not native Zotero acceptance or a scalability guarantee. Current
> implementation and remaining work belong to the product design and handoff.

Run `node artifacts/citation-map/renderer-probe.mjs` from the repository root.
The runner builds the production SVG module into the ignored `.scaffold/` area
and serves only the synthetic probe and its stylesheet on loopback. Stop the
runner after inspecting it. No local library or OpenAlex requests are used.

The Codex in-app browser rendered the probe and exposed its SVG nodes as named,
focusable buttons in the accessibility tree. Enter selected W2 and preserved
keyboard focus after the SVG was updated. The probe reported these single-run
layout plus DOM-update durations (not paint time or latency distributions):

| Nodes | Edges | Initial update |
| ----- | ----- | -------------- |
| 20    | 57    | 10.20 ms       |
| 100   | 297   | 3.20 ms        |
| 200   | 597   | 5.10 ms        |

The 201-node case reached the drawing-limit branch as intended. This probe does
not implement the application's fallback list, so it establishes only the
renderer guard, not native graph-to-list behavior. The warm 20-node keyboard
update reported 3.00 ms. These samples do not justify raising any limit.

Programmatic accessibility activation of the SVG group was unsupported by the
browser automation provider; keyboard activation succeeded. Screenshot capture
was unavailable. Pointer dragging, zoom, pan, visual label readability, themes,
scaling and the native XUL window therefore remain unvalidated. Deterministic
layout tests check cell spacing and CJK label truncation, not visual acceptance.

SVG is a provisional locally bundled surface with no graph-library dependency.
It offers a small integration surface and named keyboard targets, while the
current grid placement lacks force-layout refinement and can produce dense edge
crossings. The 200-node/2000-edge drawing guards are conservative presentation
limits, not measured Zotero capacity. Keep the same-scope list available; revisit
the renderer after native interaction/readability measurements. The underlying
mechanisms are described in the [SVG interaction specification](https://www.w3.org/TR/SVG2/interact.html)
and [coordinate specification](https://www.w3.org/TR/SVG2/coords.html).

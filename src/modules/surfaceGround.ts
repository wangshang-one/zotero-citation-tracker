import { htmlElement } from "./windowDom";

let serial = 0;

/** In paint order. A surface can be part of a larger layer (the Map bar). */
export type GroundLayer = { layer: HTMLElement; surface?: HTMLElement };

/** Gecko exposes the window material only where nothing is painted. Keep one
 * SVG in the pane, with one hole per surface. Each lower layer needs its own
 * view of the mask: its origin differs and it must never cut itself out. */
export function surfaceGround(pane: Element, layers: GroundLayer[]) {
  const document = pane.ownerDocument!;
  const win = document.defaultView!;
  const root = document.documentElement!;
  const media = win.matchMedia(
    "(-moz-windows-mica) and (not (prefers-reduced-transparency)) and (not (forced-colors))",
  )!;
  function svg(tag: string, attrs: Record<string, string | number> = {}) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attrs))
      node.setAttribute(name, String(value));
    return node;
  }
  const image = svg("svg", { width: 0, height: 0, "aria-hidden": "true" });
  image.setAttribute("style", "position:absolute;pointer-events:none");
  const tint = htmlElement(document, "div");
  tint.className = "cc-content-tint";
  if (!pane.classList.contains("cc-sidebar")) layers.unshift({ layer: tint });

  function clear() {
    for (const { layer, surface } of layers) {
      layer.style.removeProperty("mask");
      surface?.removeAttribute("data-cut");
    }
    tint.remove();
    image.remove();
    image.replaceChildren();
  }

  function update() {
    const active = media.matches && root.getAttribute("windowsmica") === "true";
    if (!active) return clear();
    const frame = pane.getBoundingClientRect();
    const visible = layers.flatMap(({ layer, surface }) => {
      const box = layer === tint ? frame : layer.getBoundingClientRect();
      if (!box.width || !box.height) return [];
      const at = surface?.getBoundingClientRect();
      const radius = surface
        ? parseFloat(win.getComputedStyle(surface)!.borderTopLeftRadius)
        : 0;
      return [{ layer, box, surface, at, radius }];
    });
    clear();
    if (!visible.some(({ at }) => at?.width && at.height)) return;
    const defs = svg("defs");
    image.append(defs);
    const holes: { href: string; box: DOMRect }[] = [];
    for (const { layer, box, surface, at, radius } of visible.reverse()) {
      // A surface can cast a shadow even where the two boxes do not meet.
      if (
        holes.length &&
        (surface ||
          holes.some(
            ({ box: r }) =>
              r.left < box.right &&
              r.right > box.left &&
              r.top < box.bottom &&
              r.bottom > box.top,
          ))
      ) {
        // Cover the entire pane, including any shadow outside the layer.
        const x = frame.left - box.left;
        const y = frame.top - box.top;
        const bounds = { x, y, width: frame.width, height: frame.height };
        const id = `ct-mask-${++serial}`;
        const mask = svg("mask", {
          id,
          maskUnits: "userSpaceOnUse",
          ...bounds,
        });
        mask.append(svg("rect", { ...bounds, fill: "var(--ct-mask-show)" }));
        for (const { href } of holes) mask.append(svg("use", { href, x, y }));
        defs.append(mask);
        layer.style.mask = `url(#${id}) no-clip`;
      }
      if (surface && at?.width && at.height) {
        const id = `ct-hole-${++serial}`;
        defs.append(
          svg("rect", {
            id,
            x: at.left - frame.left,
            y: at.top - frame.top,
            width: at.width,
            height: at.height,
            rx: radius,
            fill: "var(--ct-mask-cut)",
          }),
        );
        holes.push({ href: `#${id}`, box: at });
      }
    }
    if (tint.style.maskImage) pane.append(tint);
    pane.append(image);
    for (const { surface, at } of visible)
      if (at?.width && at.height) surface?.setAttribute("data-cut", "");
  }

  const { ResizeObserver, MutationObserver } =
    win as unknown as typeof globalThis;
  const size = new ResizeObserver(update);
  const changes = new MutationObserver(update);
  changes.observe(root, { attributeFilter: ["windowsmica"] });
  size.observe(pane);
  for (const { layer, surface } of layers) {
    if (layer !== tint) size.observe(layer, { box: "border-box" });
    if (surface) changes.observe(surface, { attributeFilter: ["hidden"] });
    if (surface && surface !== layer)
      size.observe(surface, { box: "border-box" });
  }
  media.addEventListener("change", update);
  function dispose() {
    size.disconnect();
    changes.disconnect();
    media.removeEventListener("change", update);
    clear();
  }
  return { update, dispose };
}

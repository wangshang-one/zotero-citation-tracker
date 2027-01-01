import { assert } from "chai";

export const materialQuery =
  "(-moz-windows-mica) and (not (prefers-reduced-transparency)) and (not (forced-colors))";

export type PixelAt = readonly [x: number, y: number];
export const css = (element: Element, pseudo?: string) =>
  element.ownerDocument!.defaultView!.getComputedStyle(element, pseudo)!;

export const hasMaterial = (window: Window) =>
  window.document.documentElement!.getAttribute("windowsmica") === "true" &&
  window.matchMedia(materialQuery)!.matches;

export function surfaceValue(
  surface: Element,
  name: string,
  property: "color" | "boxShadow" = "color",
): string {
  const probe = surface.ownerDocument!.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "span",
  ) as HTMLElement;
  probe.style.display = "none";
  probe.style.setProperty("forced-color-adjust", "none");
  const fallback = property === "color" ? "#010203" : "#010203 1px 2px 3px";
  probe.style[property] = `var(--ct-${name}, ${fallback})`;
  surface.append(probe);
  const value = css(probe)[property];
  probe.remove();
  assert.notInclude(value, "rgb(1, 2, 3)", `--ct-${name} exists`);
  return value;
}

export function surfaceGround(surface: HTMLElement, cut: boolean): void {
  const what = surface.id || surface.className;
  assert.equal(surface.hasAttribute("data-cut"), cut, what);
  assert.equal(
    css(surface).backgroundColor,
    surfaceValue(surface, cut ? "surface" : "surface-solid"),
    what,
  );
}

export function center(box: DOMRect): PixelAt {
  return [box.left + box.width / 2, box.top + box.height / 2];
}

/** Save the last reading during each refresh. The probe ensures a resize
 * delivery each frame. Watching the cut also catches a later mask replacement
 * when Gecko already reported the new box to this resize observer.
 */
export function watchLayoutFrames<T>(
  window: Window,
  pane: Element,
  read: () => T,
  commit: (reading: T) => void,
  {
    watched = [],
    watchCutChanges = false,
    missed = () => {},
  }: {
    watched?: readonly Element[];
    watchCutChanges?: boolean;
    missed?: () => void;
  } = {},
): { stop(): void; finish(): Promise<void> } {
  const { MessageChannel, MutationObserver, ResizeObserver } =
    window as unknown as typeof globalThis;
  const probe = window.document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "span",
  ) as HTMLElement;
  probe.style.cssText =
    "position:fixed;left:-100px;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none";
  pane.append(probe);
  let frame = 0;
  let last: { value: T } | undefined;
  let finished: (() => void) | undefined;
  let collecting = false;
  let renderingTime = window.document.timeline.currentTime;
  const sample = () => {
    if (collecting && renderingTime === window.document.timeline.currentTime)
      last = { value: read() };
  };
  const observer = new ResizeObserver(sample);
  observer.observe(probe);
  for (const element of watched)
    observer.observe(element, { box: "border-box" });

  const cut = watchCutChanges ? new MutationObserver(sample) : undefined;
  // surfaceGround removes and reinserts its mask SVG and tint as pane children.
  cut?.observe(pane, { childList: true });

  const boundary = new MessageChannel();
  let timer: number | undefined;
  const seal = (completed: number) => {
    if (completed !== frame) return;
    collecting = false;
    window.clearTimeout(timer);
  };
  boundary.port1.onmessage = (event) => {
    const { data } = event as MessageEvent;
    if (typeof data === "number") seal(data);
  };

  let animation = window.requestAnimationFrame(function tick() {
    // Commit the saved reading. Reading live geometry here could see an
    // update that ran in this new frame and miss a frame-late hole.
    if (last) commit(last.value);
    else if (frame) missed();
    if (finished) {
      stop();
      return;
    }
    last = undefined;
    const current = ++frame;
    renderingTime = window.document.timeline.currentTime;
    collecting = true;
    // These tasks are queued from rAF, before ResizeObserver can defer an
    // update. The timer also orders the cutoff ahead of later window timers.
    window.clearTimeout(timer);
    boundary.port2.postMessage(current);
    timer = window.setTimeout(() => seal(current), 0);
    probe.style.width = `${1 + (current % 2)}px`;
    animation = window.requestAnimationFrame(tick);
  });
  function stop() {
    collecting = false;
    window.cancelAnimationFrame(animation);
    window.clearTimeout(timer);
    boundary.port1.close();
    boundary.port2.close();
    cut?.disconnect();
    observer.disconnect();
    probe.remove();
    finished?.();
  }
  return {
    stop,
    finish: () =>
      new Promise<void>((resolve) => {
        finished = resolve;
      }),
  };
}

type Box = readonly [left: number, top: number, width: number, height: number];
type MeasuredBox = Pick<Element, "getBoundingClientRect">;
export type SurfaceLayer = { layer: HTMLElement; surface?: HTMLElement };
export const position = (element: MeasuredBox): Box => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return [left, top, width, height];
};

/** The pane tint is the lowest layer, so its mask must include every visible
 * surface. Resolve its SVG references in window coordinates as Gecko does.
 */
export function checkSurfaceHoles(
  pane: HTMLElement,
  surfaces: readonly HTMLElement[],
): void {
  const tint = pane.querySelector<HTMLElement>(":scope > .cc-content-tint");
  const visible = surfaces
    .map((surface) => ({ surface, at: position(surface) }))
    .filter(({ at }) => at[2] && at[3]);
  if (!visible.length) {
    assert.notExists(tint, "the pane has no cut tint without surfaces");
    return;
  }
  if (!tint) throw new Error("The pane tint is missing");
  checkLayerHoles(pane, tint, visible, true);
}

/** Check the applied mask on each painted layer in back-to-front order.
 * The same SVG hole is translated separately for each layer's origin.
 */
export function checkSurfaceMasks(
  pane: HTMLElement,
  layers: readonly SurfaceLayer[],
): void {
  const upper: { surface: HTMLElement; at: Box }[] = [];
  for (const { layer, surface } of [...layers].reverse()) {
    const [x, y, width, height] = position(layer);
    if (!width || !height) {
      assert.notInclude(
        css(layer).maskImage,
        "#ct-mask-",
        `hidden ${layer.className}`,
      );
      continue;
    }
    const required =
      upper.length > 0 &&
      (!!surface ||
        upper.some(
          ({ at: [sX, sY, sWidth, sHeight] }) =>
            x < sX + sWidth &&
            sX < x + width &&
            y < sY + sHeight &&
            sY < y + height,
        ));
    checkLayerHoles(pane, layer, upper, required);
    if (surface) {
      const at = position(surface);
      if (at[2] && at[3]) upper.push({ surface, at });
    }
  }
  checkSurfaceHoles(
    pane,
    upper.map(({ surface }) => surface),
  );
}

function checkLayerHoles(
  pane: HTMLElement,
  layer: HTMLElement,
  visible: readonly { surface: HTMLElement; at: Box }[],
  required: boolean,
): void {
  const name = layer.id || layer.className;
  const maskId = css(layer).maskImage.match(/#(ct-mask-\d+)/)?.[1];
  if (!maskId && !required) return;
  const mask = maskId ? pane.ownerDocument!.getElementById(maskId) : null;
  if (!mask || !pane.contains(mask))
    throw new Error(`${name} is missing its mask`);
  assert.isNotEmpty(visible, `${name} has a mask with no surfaces above it`);
  const [left, top] = position(layer);
  const attr = (element: Element, name: string) => {
    const value = element.getAttribute(name);
    assert.isNotNull(value, `${element.localName} has ${name}`);
    return Number(value);
  };
  const holes: Box[] = [...mask.querySelectorAll("use")].map((use) => {
    const rect = pane.ownerDocument!.getElementById(
      use.getAttribute("href")!.slice(1),
    );
    assert.exists(rect, "the mask references a live hole");
    return [
      left + attr(use, "x") + attr(rect!, "x"),
      top + attr(use, "y") + attr(rect!, "y"),
      attr(rect!, "width"),
      attr(rect!, "height"),
    ];
  });
  for (const { surface, at } of visible) {
    const n = holes.findIndex(
      (hole) =>
        at.every((value, i) => Math.abs(value - hole[i]!) <= 0.5) &&
        Math.abs(at[0] + at[2] - (hole[0] + hole[2])) <= 0.5 &&
        Math.abs(at[1] + at[3] - (hole[1] + hole[3])) <= 0.5,
    );
    assert.isAtLeast(
      n,
      0,
      `${name}: ${surface.className} at [${at}] has its hole in this frame. Holes: ${holes.map((hole) => `[${hole}]`).join(", ")}`,
    );
    holes.splice(n, 1);
  }
  assert.isEmpty(holes, `${name}: no holes remain for hidden surfaces`);
}

/** Sample the same CSS coordinates over two simulated native backdrops.
 * Their difference measures how much of the window below Gecko is exposed.
 * It includes everything Gecko paints (canvas, SVG, veil, shadows and tint).
 */
async function transmission(
  window: Window,
  points: readonly PixelAt[],
  current: () => boolean,
): Promise<number[]> {
  if (!points.length || !current()) return [];
  const left = Math.floor(Math.min(...points.map(([x]) => x)));
  const top = Math.floor(Math.min(...points.map(([, y]) => y)));
  const width = Math.ceil(Math.max(...points.map(([x]) => x))) - left + 1;
  const height = Math.ceil(Math.max(...points.map(([, y]) => y))) - top + 1;
  const box = new window.DOMRect(left, top, width, height);
  const global = (
    window.browsingContext as unknown as {
      currentWindowGlobal: {
        drawSnapshot(
          rect: DOMRect,
          scale: number,
          ground: string,
        ): Promise<ImageBitmap>;
      };
    }
  ).currentWindowGlobal;
  const canvas = window.document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "canvas",
  ) as HTMLCanvasElement;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext(
    "2d",
  ) as unknown as CanvasRenderingContext2D;
  const read = async (ground: string) => {
    const picture = await global.drawSnapshot(box, 1, ground);
    try {
      context.clearRect(0, 0, width, height);
      context.drawImage(picture, 0, 0);
      const { data } = context.getImageData(0, 0, width, height);
      return points.map(([x, y]) => {
        const offset =
          4 * ((Math.floor(y) - top) * width + Math.floor(x) - left);
        return Array.from(data.slice(offset, offset + 3));
      });
    } finally {
      picture.close();
    }
  };
  const black = await read("black");
  if (!current()) return [];
  const white = await read("white");
  if (!current()) return [];
  return white.map((pixel, n) =>
    Math.min(...pixel.map((channel, c) => (channel - black[n]![c]!) / 255)),
  );
}

/** Read the points only when the watched boxes agree across three rendered
 * frames. Discard a capture if layout changes during either backdrop.
 */
export async function stableTransmission(
  window: Window,
  watched: readonly MeasuredBox[],
  choosePoints: () => readonly PixelAt[],
): Promise<{ points: readonly PixelAt[]; samples: number[] }> {
  const stamp = () => watched.map(position).join(";");
  const deadline = Date.now() + 4000;
  let layout = stamp();
  let revision = 0;
  let consecutive = 0;
  const frames = watchLayoutFrames(
    window,
    window.document.documentElement!,
    stamp,
    (next) => {
      if (next !== layout) {
        layout = next;
        revision++;
        consecutive = 0;
      }
      consecutive++;
    },
    {
      missed: () => {
        revision++;
        consecutive = 0;
      },
    },
  );
  try {
    while (Date.now() < deadline) {
      if (consecutive >= 3 && stamp() === layout) {
        const before = revision;
        const current = () => revision === before && stamp() === layout;
        const points = choosePoints();
        const samples = await transmission(window, points, current);
        if (current() && samples.length === points.length)
          return { points, samples };
        consecutive = 0;
      }
      await Zotero.Promise.delay(16);
    }
    throw new Error(
      "The sampled layout did not stay still for a capture within 4 seconds",
    );
  } finally {
    frames.stop();
  }
}

/** Sample the empty gutters inside the border, away from text and controls.
 * A one-pixel miss in the edge can matter even if the centre is clear.
 */
export function gutter(box: DOMRect): PixelAt[] {
  const [x, y] = center(box);
  return [
    [x, box.top + 3],
    [x, box.bottom - 4],
    [box.left + 3, y],
    [box.right - 4, y],
  ];
}

export async function checkPaint(
  window: Window,
  surface: HTMLElement,
  cut: boolean,
  choosePoints = () => gutter(surface.getBoundingClientRect()),
  below: readonly MeasuredBox[] = [],
): Promise<readonly PixelAt[]> {
  const watched = [...below];
  for (
    let ancestor: Element | null = surface;
    ancestor;
    ancestor = ancestor.parentElement
  )
    watched.push(ancestor);
  const { points, samples } = await stableTransmission(
    window,
    watched,
    choosePoints,
  );
  assert.isNotEmpty(points, "the surface has paint samples");
  const dark = window.matchMedia("(prefers-color-scheme: dark)")!.matches;
  const expected = cut ? (dark ? 0.95 : 0.4) : 0;
  for (const [i, sample] of samples.entries())
    assert.closeTo(
      sample,
      expected,
      0.025,
      `${surface.className} at ${points[i]}`,
    );
  surfaceGround(surface, cut);
  return points;
}

/** Send a Gecko hit-tested click to the frontmost element at these coordinates. */
export function clickAt(window: Window, [x, y]: PixelAt): void {
  // Zotero 11's EventUtils uses the chrome Window method for widget hit testing.
  const chrome = window as Window & {
    windowUtils: { DEFAULT_MOUSE_POINTER_ID: number };
    MouseEvent: { MOZ_SOURCE_MOUSE: number };
    synthesizeMouseEvent(
      type: "mousedown" | "mouseup",
      x: number,
      y: number,
      event: {
        identifier: number;
        button: number;
        buttons: number;
        clickCount: number;
        inputSource: number;
      },
      options: {
        isDOMEventSynthesized: boolean;
        isWidgetEventSynthesized: boolean;
        isAsyncEnabled: boolean;
      },
    ): void;
  };
  for (const type of ["mousedown", "mouseup"] as const)
    chrome.synthesizeMouseEvent(
      type,
      x,
      y,
      {
        identifier: chrome.windowUtils.DEFAULT_MOUSE_POINTER_ID,
        button: 0,
        buttons: type === "mousedown" ? 1 : 0,
        clickCount: 1,
        inputSource: chrome.MouseEvent.MOZ_SOURCE_MOUSE,
      },
      {
        isDOMEventSynthesized: true,
        isWidgetEventSynthesized: false,
        isAsyncEnabled: false,
      },
    );
}

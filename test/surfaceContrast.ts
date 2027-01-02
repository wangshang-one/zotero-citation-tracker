import { assert } from "chai";
import { css, surfaceValue } from "./surfacePixels";

type Color = [number, number, number, number];

export function color(value: string): Color {
  const [r, g, b, alpha = 1] = value
    .match(/-?[\d.]+(?:e[+-]?\d+)?/gi)!
    .map(Number);
  const scale = value.startsWith("color(srgb ") ? 255 : 1;
  return [r! * scale, g! * scale, b! * scale, alpha];
}

export function over(below: Color, above: Color, a = above[3]): Color {
  return [
    below[0] * (1 - a) + above[0] * a,
    below[1] * (1 - a) + above[1] * a,
    below[2] * (1 - a) + above[2] * a,
    1,
  ];
}

export function ratio(foreground: Color, background: Color): number {
  const luminance = (rgb: Color) =>
    [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
      const c = rgb[i]! / 255;
      return (
        sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      );
    }, 0);
  const a = luminance(over(background, foreground));
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Sample the fixed-lightness plane, including its gamut boundary. Each hue
 * runs from neutral to the most saturated color at the specified lightness.
 * This is the design's Mica model, independent of the test desktop's wallpaper.
 */
export function micaGrounds(dark: boolean): Color[] {
  const lightness = dark ? 32 : 243;
  const neutral: Color = [lightness, lightness, lightness, 1];
  const tint = dark ? 0.8 : 0.5;
  const corners = [
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 1, 1],
    [0, 0, 1],
    [1, 0, 1],
  ];
  const grounds = [neutral];
  for (const [n, start] of corners.entries()) {
    const end = corners[(n + 1) % corners.length];
    for (let h = 0; h < 60; h++) {
      const [r, g, b] = start.map((v, i) => v + ((end[i] - v) * h) / 60);
      const l = 0.3 * r + 0.59 * g + 0.11 * b;
      const spread = Math.min(lightness / l, (255 - lightness) / (1 - l));
      const saturated: Color = [
        lightness + (r - l) * spread,
        lightness + (g - l) * spread,
        lightness + (b - l) * spread,
        1,
      ];
      for (const saturation of [0.25, 0.5, 0.75, 1])
        grounds.push(over(neutral, saturated, saturation * (1 - tint)));
    }
  }
  return grounds;
}

const sign =
  ".cc-state-sign, .map-card-icon, .button-icon, .data-button-sign, [part=icon], svg [data-map-lit], [data-state] > [aria-hidden=true], .data-signed-action > [aria-hidden=true]";
const interactive =
  "button, a[href], input, select, textarea, menulist, [role=button]";

export function checkSurfaceContrast(root: HTMLElement, dark: boolean): void {
  const named = (name: string) => color(surfaceValue(root, name));
  const translucent = named("surface");
  const grounds = [
    ...micaGrounds(dark).map((below) => over(below, translucent)),
    named("surface-solid"),
  ];
  const inspector = (
    root.ownerDocument!.defaultView as unknown as {
      InspectorUtils: typeof InspectorUtils;
    }
  ).InspectorUtils;
  const weak = new Set<string>();
  let textCount = 0;
  const check = (fg: string, layers: Color[], needs: number, what: string) => {
    if (fg === "none") return;
    const paint = color(fg);
    let least = Infinity;
    for (const ground of grounds)
      least = Math.min(
        least,
        ratio(
          paint,
          layers.reduce((on, layer) => over(on, layer), ground),
        ),
      );
    if (least < needs) weak.add(`${what}: ${least.toFixed(3)} < ${needs}`);
  };
  const inspect = (element: Element, state: string) => {
    const style = css(element);
    if (!element.getClientRects().length || style.visibility !== "visible")
      return;
    if (element.closest(":disabled, [aria-disabled=true], [disabled=true]"))
      return;
    const text =
      [...element.childNodes]
        .find((node) => node?.nodeType === 3 && node.textContent?.trim())
        ?.textContent?.trim() ??
      element.getAttribute("label") ??
      (element as HTMLInputElement).value ??
      element.getAttribute("placeholder");
    const surrounding: Color[] = [];
    for (
      let box = element === root ? null : element.parentElement;
      box && box !== root;
      box = box.parentElement
    )
      surrounding.unshift(color(css(box).backgroundColor));
    const layers =
      element === root
        ? surrounding
        : [...surrounding, color(style.backgroundColor)];
    const what = `${text || element.getAttribute("aria-label") || element.localName} (${state})`;
    const isSign = element.matches(sign);
    if (text && !isSign) {
      textCount++;
      check(style.color, layers, 4.5, what);
    }
    if (isSign || element.shadowRoot?.querySelector(sign))
      check(style.color, layers, 3, `sign ${what}`);
    if (element.matches("svg [data-map-lit]"))
      for (const path of element.querySelectorAll("path, circle"))
        for (const paint of [css(path).fill, css(path).stroke])
          check(paint, layers, 3, `symbol ${what}`);
    if (state === "focus" && style.outlineStyle !== "none")
      check(style.outlineColor, surrounding, 3, `focus ${what}`);
  };
  for (const name of [
    "text",
    "text-secondary",
    "teal",
    "green",
    "blue",
    "amber",
    "red",
  ])
    check(surfaceValue(root, name), [], 4.5, name);
  check(surfaceValue(root, "focus"), [], 3, "focus at its gap");
  for (const element of [root, ...root.querySelectorAll("*")])
    inspect(element, "rest");
  for (const control of root.querySelectorAll(interactive)) {
    for (const [state, locks] of [
      ["pointed", [":hover"]],
      ["pressed", [":hover", ":active"]],
      ["focus", [":focus", ":focus-visible"]],
    ] as const) {
      for (const lock of locks) inspector.addPseudoClassLock(control, lock);
      try {
        inspect(control, state);
        if (state !== "focus")
          for (const child of control.querySelectorAll("*"))
            inspect(child, state);
      } finally {
        for (const lock of locks)
          inspector.removePseudoClassLock(control, lock);
      }
    }
  }
  assert.isAbove(textCount, 0, root.className);
  assert.deepEqual([...weak], [], root.className);
}

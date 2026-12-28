import {
  CITATION_CENTER_RAIL_WIDTH,
  citationCenterWindowDimension,
} from "./citationCenterModel";
import { getPref } from "../utils/prefs";

type AvailableScreen = Pick<Screen, "availWidth" | "availHeight">;
export interface WindowSize {
  width: number;
  height: number;
  maximized: boolean;
}

function rememberedSize(last: string): WindowSize | undefined {
  if (!last) return;
  try {
    const size = JSON.parse(last) as WindowSize | null;
    if (
      size &&
      Number.isFinite(size.width) &&
      size.width > 0 &&
      Number.isFinite(size.height) &&
      size.height > 0 &&
      typeof size.maximized === "boolean"
    )
      return size;
  } catch {
    // A damaged local preference gives the first automatic size.
  }
}

export function openingSize(
  choice: string,
  last: string,
  screen: AvailableScreen,
): WindowSize {
  const fixed = choice === "80" || choice === "90";
  const saved = fixed ? undefined : rememberedSize(last);
  const pixels = (available: number, minimum: number, ratio: number) =>
    citationCenterWindowDimension(
      available,
      fixed || saved ? 1 : minimum,
      fixed ? Number(choice) / 100 : ratio,
    );
  return {
    width: pixels(
      screen.availWidth,
      980 + CITATION_CENTER_RAIL_WIDTH,
      saved?.width ?? 0.9,
    ),
    height: pixels(screen.availHeight, 720, saved?.height ?? 0.88),
    maximized: choice === "maximized" || Boolean(saved?.maximized),
  };
}

export function closingSize(
  last: string,
  window: {
    windowState: number;
    outerWidth: number;
    outerHeight: number;
    screen: AvailableScreen;
  },
): string {
  // Chrome window states: maximized, minimized, normal, fullscreen.
  if (window.screen.availWidth <= 0 || window.screen.availHeight <= 0)
    return last;
  if (window.windowState === 1) {
    const saved = rememberedSize(last);
    if (saved)
      return JSON.stringify({
        width: saved.width,
        height: saved.height,
        maximized: true,
      });
    const first = openingSize("automatic", "", window.screen);
    return JSON.stringify({
      width: first.width / window.screen.availWidth,
      height: first.height / window.screen.availHeight,
      maximized: true,
    });
  }
  if (
    window.windowState !== 3 ||
    window.outerWidth <= 0 ||
    window.outerHeight <= 0
  )
    return last;
  return JSON.stringify({
    width: window.outerWidth / window.screen.availWidth,
    height: window.outerHeight / window.screen.availHeight,
    maximized: false,
  });
}

export function centerWindowGeometry(): WindowSize {
  return openingSize(
    getPref("centerWindowSize"),
    getPref("centerWindowLast"),
    Zotero.getMainWindow().screen,
  );
}

export function sharedWindowGeometry(): { width: number; height: number } {
  const { width, height } = openingSize(
    "automatic",
    "",
    Zotero.getMainWindow().screen,
  );
  return { width, height };
}

export function sharedWindowFeatures(): string {
  const geometry = sharedWindowGeometry();
  return `chrome,dialog=no,resizable,centerscreen,width=${geometry.width},height=${geometry.height}`;
}

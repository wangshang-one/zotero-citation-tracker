/** Owned feature roots follow the same UI-size mechanism as Zotero dialogs.
 * Older hosts without this API retain their native default stylesheet. */
const registeredRoots = new WeakSet<Element>();
export function registerNativeTypography(root: Element): void {
  if (registeredRoots.has(root)) return;
  const ui = (
    Zotero as unknown as {
      UIProperties?: { registerRoot(root: Element): void };
    }
  ).UIProperties;
  if (typeof ui?.registerRoot === "function") {
    ui.registerRoot(root);
    registeredRoots.add(root);
  }
}

/** Native UIPropertiesChanged does not bubble. Capture also supports the item
 * tree, whose registered root belongs to Zotero rather than this plugin. */
export function observeNativeTypography(
  document: Document,
  changed: () => void,
): () => void {
  const window = document.defaultView;
  if (!window) return () => {};
  let disposed = false;
  let pending: number | undefined;
  const schedule = () => {
    if (disposed || pending !== undefined) return;
    // Unlike animation frames, this also updates occluded feature windows.
    pending = window.setTimeout(() => {
      pending = undefined;
      if (!disposed) changed();
    }, 0);
  };
  document.addEventListener("UIPropertiesChanged", schedule, true);
  document.fonts?.addEventListener("loadingdone", schedule);
  void document.fonts?.ready.then(schedule);
  return () => {
    disposed = true;
    if (pending !== undefined) window.clearTimeout(pending);
    document.removeEventListener("UIPropertiesChanged", schedule, true);
    document.fonts?.removeEventListener("loadingdone", schedule);
  };
}

/** The registered host's computed size is native root size times UI scale.
 * Keep graph camera scale and devicePixelRatio out of interface typography. */
export function nativeTypographyScale(document: Document): number {
  const host = document.getElementById("citation-center-host");
  const size = host && document.defaultView?.getComputedStyle(host)?.fontSize;
  const scale = size ? parseFloat(size) / 13 : 1;
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

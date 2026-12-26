/**
 * The window material of Windows 11 (Mica) under the plugin's own window.
 *
 * Gecko draws it only while two global preferences allow it. No other window
 * of Zotero may change, so the two are set on the default branch alone: it is
 * not written to the profile, and a crash leaves nothing behind. They stay as
 * long as a window of the plugin is open, and then each original returns.
 * Where the material is missing, windowValues.css has the opaque colours.
 */
const MICA = "widget.windows.mica";
const BACKDROP = "widget.windows.mica.toplevel-backdrop";
/** Never set here: Zotero's frosted menus follow its default. */
const POPUPS = "widget.windows.mica.popups";
/** Standard Mica: neither the automatic choice nor Acrylic. */
const STANDARD_MICA = 1;

const holders = new Set<Window>();
let originals: { mica: boolean; backdrop: number } | undefined;

function restore(): void {
  if (!originals) return;
  const { mica, backdrop } = originals;
  originals = undefined;
  const defaults = Services.prefs.getDefaultBranch("");
  // Only where the value is still the one set here.
  if (defaults.getBoolPref(MICA)) defaults.setBoolPref(MICA, mica);
  if (defaults.getIntPref(BACKDROP) === STANDARD_MICA)
    defaults.setIntPref(BACKDROP, backdrop);
}

/**
 * Allows the material for one window of the plugin. Returns false where the
 * window takes the opaque colours: on another system, and where the user has a
 * value of their own for one of the three preferences, since the isolation
 * from Zotero's windows holds for the defaults only.
 */
export function holdWindowMaterial(window: Window): boolean {
  if (!Zotero.isWin) return false;
  try {
    if (
      [MICA, BACKDROP, POPUPS].some((name) =>
        Services.prefs.prefHasUserValue(name),
      )
    )
      return false;
    if (!originals) {
      const defaults = Services.prefs.getDefaultBranch("");
      originals = {
        mica: defaults.getBoolPref(MICA),
        backdrop: defaults.getIntPref(BACKDROP),
      };
      defaults.setIntPref(BACKDROP, STANDARD_MICA);
      defaults.setBoolPref(MICA, true);
    }
    holders.add(window);
    return true;
  } catch (error) {
    Zotero.logError(error as Error);
    releaseWindowMaterial(window);
    return false;
  }
}

/** The window has closed. The last one gives the originals back. */
export function releaseWindowMaterial(window: Window): void {
  holders.delete(window);
  for (const holder of holders) if (holder.closed) holders.delete(holder);
  if (!holders.size) restore();
}

/** The plugin is switched off or updated: `unload` would come too late. */
export function releaseAllWindowMaterial(): void {
  holders.clear();
  restore();
}

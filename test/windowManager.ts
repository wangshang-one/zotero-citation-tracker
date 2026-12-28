/** Whether a window can be minimized and maximized here, and brought before another one.
 * The virtual display on which the default suite runs on Linux has no window manager,
 * which carries this out; a desktop has one, and a run without a display does it by
 * itself. So only Linux with a display is asked: nothing can be left out elsewhere,
 * however slow the computer is. */
let known: Promise<boolean> | undefined;

function headless(): boolean {
  const service = (
    Components.classes as unknown as Record<
      string,
      { getService(type: unknown): { isHeadless: boolean } }
    >
  )["@mozilla.org/gfx/info;1"];
  const types = Components.interfaces as unknown as Record<string, unknown>;
  return service.getService(types.nsIGfxInfo).isHeadless;
}

async function ask(): Promise<boolean> {
  if (!Zotero.isLinux || headless()) return true;
  const window = Zotero.getMainWindow().openDialog(
    "about:blank",
    "",
    "chrome,dialog=no,resizable,width=300,height=200",
  ) as Window;
  try {
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
      if (window.document.readyState === "complete") window.maximize();
      if (window.windowState === window.STATE_MAXIMIZED) return true;
      await Zotero.Promise.delay(50);
    }
    return false;
  } finally {
    window.close();
  }
}

/** Leaves the case out, and says why in its name, where there is no window manager. */
export async function needWindowManager(context: Mocha.Context): Promise<void> {
  if (await (known ??= ask())) return;
  context.test!.title += " (NOT RUN: this display has no window manager)";
  context.skip();
}

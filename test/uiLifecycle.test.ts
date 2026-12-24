import { pluginInstance } from "./pluginInstance";

function failTest(message: string, cause?: unknown): never {
  const error = new Error(message, { cause });
  Object.defineProperty(error, "message", { enumerable: true });
  throw error;
}

describe("multi-window UI lifecycle", function () {
  it("keeps the process toolkit alive across main-window load and unload", async function () {
    const plugin = pluginInstance();
    if (!plugin) failTest("The Citation Tracker process instance is missing.");
    const toolkit = plugin.data.ztoolkit;
    const hooks = plugin.hooks;
    const window = Zotero.getMainWindow();
    try {
      try {
        await hooks.onMainWindowLoad(window);
      } catch (error) {
        failTest(`Main-window load failed: ${String(error)}`, error);
      }
      if (plugin.data.ztoolkit !== toolkit) {
        failTest("Main-window load replaced the process toolkit.");
      }

      try {
        await hooks.onMainWindowUnload(window);
      } catch (error) {
        failTest(`Main-window unload failed: ${String(error)}`, error);
      }
      if (plugin.data.ztoolkit !== toolkit) {
        failTest("Main-window unload replaced the process toolkit.");
      }
    } finally {
      await hooks.onMainWindowLoad(window);
      const deadline = Date.now() + 5000;
      while (
        !window.document.getElementById(
          "citation-tracker-status-column-style",
        ) &&
        Date.now() < deadline
      )
        await Zotero.Promise.delay(25);
      if (
        !window.document.getElementById("citation-tracker-status-column-style")
      )
        failTest("Main-window registration was not restored.");
      if (plugin.data.ztoolkit !== toolkit)
        failTest("Restoration replaced the process toolkit.");
    }
  });
});

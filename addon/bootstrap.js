/**
 * Most of this code is from Zotero team's official Make It Red example[1]
 * or the Zotero 7 documentation[2].
 * [1] https://github.com/zotero/make-it-red
 * [2] https://www.zotero.org/support/dev/zotero_7_for_developers
 */

var chromeHandle;
var stopping;

// On Windows Zotero uses native window-control strings without loading
// browser.ftl. Locale registration can retranslate the window before startup,
// so supply the resource now and keep it through locale unregistration.
function prepareNativeWindowLocalization(window) {
  try {
    if (!Zotero.isWin || window.closed) return;
    const document = window.document;
    if (
      document.documentURI === "chrome://zotero/content/zoteroPane.xhtml" &&
      document.querySelector(
        '[data-l10n-id="browser-window-minimize-button"]',
      ) &&
      !document.querySelector(
        'link[rel="localization"][href="browser/browser.ftl"]',
      )
    ) {
      window.MozXULElement.insertFTLIfNeeded("browser/browser.ftl");
    }
  } catch (error) {
    Zotero.logError(error);
  }
}

for (const window of Zotero.getMainWindows()) {
  prepareNativeWindowLocalization(window);
}

function install(data, reason) {}

async function startup({ id, version, resourceURI, rootURI }, reason) {
  // Zotero can re-enable the plugin in this scope while disable still runs.
  if (stopping) await stopping;
  if (reason !== APP_STARTUP) {
    ChromeUtils.clearResourceCache({
      types: ["stylesheet", "image"],
      target: "chrome",
    });
  }
  var aomStartup = Components.classes[
    "@mozilla.org/addons/addon-manager-startup;1"
  ].getService(Components.interfaces.amIAddonManagerStartup);
  var manifestURI = Services.io.newURI(rootURI + "manifest.json");
  chromeHandle = aomStartup.registerChrome(manifestURI, [
    ["content", "__addonRef__", rootURI + "content/"],
  ]);

  /**
   * Global variables for plugin code.
   * The `_globalThis` is the global root variable of the plugin sandbox environment
   * and all child variables assigned to it is globally accessible.
   * See `src/index.ts` for details.
   */
  const ctx = { rootURI, buildTime: "__buildTime__" };
  ctx._globalThis = ctx;

  Services.scriptloader.loadSubScriptWithOptions(
    `${rootURI}/content/scripts/__addonRef__.js`,
    { target: ctx, allowUnsafeURL: true },
  );
  await Zotero.__addonInstance__.hooks.onStartup();
}

function onMainWindowLoad({ window }) {
  prepareNativeWindowLocalization(window);
  Zotero.__addonInstance__?.hooks.onMainWindowLoad(window);
}

function onMainWindowUnload({ window }) {
  Zotero.__addonInstance__?.hooks.onMainWindowUnload(window);
}

function onLibraryViewLoad({ window, libraryView }) {
  Zotero.__addonInstance__?.hooks.onLibraryViewLoad(libraryView, window);
}

function onLibraryViewUnload({ window, libraryView }) {
  Zotero.__addonInstance__?.hooks.onLibraryViewUnload(libraryView, window);
}

async function shutdown({ id, version, resourceURI, rootURI }, reason) {
  if (reason === APP_SHUTDOWN) {
    return;
  }

  if (reason === ADDON_DISABLE) {
    if (stopping) return stopping;
    stopping = disable().catch((error) => Zotero.logError(error));
    await stopping;
    stopping = undefined;
    return;
  }

  await Zotero.__addonInstance__?.hooks.onShutdown();
  unregisterChrome();
}

async function disable() {
  try {
    await Zotero.__addonInstance__?.hooks.onShutdown();
  } finally {
    unregisterChrome();
  }
}

function unregisterChrome() {
  if (chromeHandle) {
    chromeHandle.destruct();
    chromeHandle = null;
  }
}

async function uninstall(data, reason) {}

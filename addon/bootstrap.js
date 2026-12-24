/**
 * Most of this code is from Zotero team's official Make It Red example[1]
 * or the Zotero 7 documentation[2].
 * [1] https://github.com/zotero/make-it-red
 * [2] https://www.zotero.org/support/dev/zotero_7_for_developers
 */

var chromeHandle;

// Zotero 10 on Windows references native window-control translations without
// loading browser.ftl. Plugin locale registration triggers retranslation before
// startup(), so supply that native document dependency while the scope loads.
// Retain it for the document lifetime: removing it on add-on disable would
// reintroduce the missing strings during native locale-source unregistration.
function ensureNativeWindowLocalization(window) {
  if (!Zotero.isWin || !Zotero.version.startsWith("10.")) return;
  if (window.closed) return;
  const document = window.document;
  if (
    document.documentURI !== "chrome://zotero/content/zoteroPane.xhtml" ||
    !document.querySelector(
      '[data-l10n-id="browser-window-minimize-button"]',
    ) ||
    document.querySelector(
      'link[rel="localization"][href="browser/browser.ftl"]',
    )
  ) {
    return;
  }
  window.MozXULElement.insertFTLIfNeeded("browser/browser.ftl");
}

function prepareNativeWindowLocalization(window) {
  try {
    ensureNativeWindowLocalization(window);
  } catch (error) {
    Zotero.logError(error);
  }
}

for (const window of Zotero.getMainWindows()) {
  prepareNativeWindowLocalization(window);
}

function install(data, reason) {}

async function startup({ id, version, resourceURI, rootURI }, reason) {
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
  const ctx = { rootURI };
  ctx._globalThis = ctx;

  Services.scriptloader.loadSubScript(
    `${rootURI}/content/scripts/__addonRef__.js`,
    ctx,
  );
  await Zotero.__addonInstance__.hooks.onStartup();
}

async function onMainWindowLoad({ window }, reason) {
  prepareNativeWindowLocalization(window);
  await Zotero.__addonInstance__?.hooks.onMainWindowLoad(window);
}

async function onMainWindowUnload({ window }, reason) {
  await Zotero.__addonInstance__?.hooks.onMainWindowUnload(window);
}

async function shutdown({ id, version, resourceURI, rootURI }, reason) {
  if (reason === APP_SHUTDOWN) {
    return;
  }

  await Zotero.__addonInstance__?.hooks.onShutdown();

  if (chromeHandle) {
    chromeHandle.destruct();
    chromeHandle = null;
  }
}

async function uninstall(data, reason) {}

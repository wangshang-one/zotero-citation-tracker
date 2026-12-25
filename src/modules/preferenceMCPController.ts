import type { FluentMessageId } from "../../typings/i10n";
import { getString } from "../utils/locale";
import { TRACKER_READ_TOPIC } from "./trackerReadAPI";
const owner = "zotero-mcp-server@wangshang-one";
const topic = "zotero-mcp-server-settings-lifecycle";
const controllers = new WeakMap<Window, () => void>();
/** The text itself: Zotero knows the id only with the plugin's prefix, which the
 * build gives to the ids of the page and not to those here. */
function show(element: Element, id: FluentMessageId): void {
  element.removeAttribute("data-l10n-id");
  element.textContent = getString(id);
}
interface MCPSettingsLink {
  contract: "zotero.mcp.settings.read.v1";
  owner: string;
  disposed: boolean;
  open(): void;
}
/** Read-only connection status. Authorization remains in the MCP pane. */
export function registerPreferenceMCPController(
  window: Window,
  currentAddon: () => { api: object } = () => addon,
): void {
  controllers.get(window)?.();
  const doc = window.document;
  const source = doc.getElementById("citationtracker-mcp-source");
  const status = doc.getElementById("citationtracker-mcp-status");
  const button = doc.getElementById(
    "citationtracker-mcp-open",
  ) as XULButtonElement | null;
  if (!source || !status || !button) return;
  let disposed = false,
    serial = 0,
    link: MCPSettingsLink | undefined;
  const currentLink = () =>
    (Zotero as typeof Zotero & { MCPServer?: { settings?: MCPSettingsLink } })
      .MCPServer?.settings;
  const { AddonManager } = ChromeUtils.importESModule(
    "resource://gre/modules/AddonManager.sys.mjs",
  );
  const refresh = async () => {
    if (disposed) return;
    if (!source.isConnected) {
      dispose();
      return;
    }
    const generation = ++serial;
    link = undefined;
    button.disabled = true;
    let api: { disposed: boolean } | undefined;
    try {
      api = (currentAddon().api as { trackerRead?: { disposed: boolean } })
        .trackerRead;
    } catch {
      /* Retiring native source. */
    }
    show(
      source,
      api && !api.disposed
        ? "pref-mcp-source-available"
        : "pref-mcp-source-unavailable",
    );
    show(status, "pref-mcp-checking");
    try {
      const record = await AddonManager.getAddonByID(owner);
      if (disposed || generation !== serial) return;
      const candidate = currentLink();
      if (
        record?.id === owner &&
        record.isActive &&
        candidate?.contract === "zotero.mcp.settings.read.v1" &&
        candidate.owner === owner &&
        !candidate.disposed &&
        typeof candidate.open === "function"
      ) {
        link = candidate;
        button.disabled = false;
        show(status, "pref-mcp-managed");
      } else
        show(
          status,
          record ? "pref-mcp-incompatible" : "pref-mcp-not-connected",
        );
    } catch {
      if (!disposed && generation === serial)
        show(status, "pref-mcp-unavailable");
    }
  };
  const command = () => {
    if (!disposed && link && link === currentLink() && !link.disposed) {
      try {
        link.open();
      } catch {
        link = undefined;
        button.disabled = true;
        show(status, "pref-mcp-unavailable");
      }
    } else void refresh();
  };
  const observer = {
    observe: () => {
      void refresh();
    },
  };
  const listener = {
    onEnabled: () => {
      void refresh();
    },
    onDisabled: () => {
      void refresh();
    },
    onUninstalled: () => {
      void refresh();
    },
  };
  button.addEventListener("command", command);
  Services.obs.addObserver(observer, topic);
  Services.obs.addObserver(observer, TRACKER_READ_TOPIC);
  AddonManager.addAddonListener(listener);
  function dispose() {
    if (disposed) return;
    disposed = true;
    serial++;
    link = undefined;
    button?.removeEventListener("command", command);
    Services.obs.removeObserver(observer, topic);
    Services.obs.removeObserver(observer, TRACKER_READ_TOPIC);
    AddonManager.removeAddonListener(listener);
    window.removeEventListener("unload", dispose);
    source
      ?.closest(".citationtracker-preferences")
      ?.removeEventListener("unload", dispose);
    if (controllers.get(window) === dispose) controllers.delete(window);
  }
  controllers.set(window, dispose);
  window.addEventListener("unload", dispose, { once: true });
  source
    .closest(".citationtracker-preferences")
    ?.addEventListener("unload", dispose, { once: true });
  void refresh();
}

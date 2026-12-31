import { config } from "../../../package.json";
import type { FluentMessageId } from "../../../typings/i10n";
import { getString } from "../../utils/locale";
import { getPref, setPref } from "../../utils/prefs";
import { untilSettingsClose } from "../preferencePaneLife";
import { LABEL_LENGTH } from "./contract";
import { paperKeys, papers } from "./paperPlugin";
import type { PaperPartState } from "./serviceContract";

const prefix = "zoterocraft-paper-";

function words(id: string, args?: Record<string, unknown>): string {
  return getString(("pref-paper-" + id) as FluentMessageId, { args });
}

function serviceStatus(state: PaperPartState | undefined): string {
  switch (state?.state) {
    case "starting":
      return words("starting");
    case "stopped":
      return words("store-" + state.reason);
    case "off":
      return words("off");
    case "running": {
      const { service } = state;
      if (service.state === "running")
        return words("running", { port: String(service.port) });
      return words(service.state === "stopped" ? service.reason : "off");
    }
    default:
      return words("unavailable");
  }
}

function clientSetup(port: number, key: string) {
  const url = "http://127.0.0.1:" + port + "/mcp";
  const remove = "mcp remove --scope user zotero-craft-data";
  const add =
    "mcp add --transport http --scope user zotero-craft-data " +
    url +
    ' --header "Authorization: Bearer ' +
    key +
    '"';
  return {
    claude: Zotero.isWin
      ? '& { $paperClaude = "$HOME\\.local\\bin\\claude.exe"; ' +
        'if (!(Test-Path -LiteralPath $paperClaude -PathType Leaf)) { $paperClaude = "claude" }; ' +
        "try { & $paperClaude " +
        remove +
        " 2>$null } catch {}; & $paperClaude " +
        add +
        " }"
      : "claude " + remove + " 2>/dev/null || true; claude " + add,
    codex:
      '[mcp_servers.zotero-craft-data]\nurl = "' +
      url +
      '"\nhttp_headers = { Authorization = "Bearer ' +
      key +
      '" }',
  };
}

const validPort = (port: number) =>
  Number.isInteger(port) && port >= 1 && port <= 65535;

interface PaperSettingsActions {
  part?: typeof papers;
  askName?: () => string | null;
  confirmRevoke?: (client: string) => boolean;
  copy?: (text: string) => void;
}

export function registerPaperSettings(
  window: Window,
  actions: PaperSettingsActions = {},
): void {
  const doc = window.document;
  const found = doc.getElementById(prefix + "settings") as XULElement | null;
  const root = found?.closest(".zoterocraft-preferences");
  const container = root?.parentElement;
  if (!found || !root || !container) return;
  const group = found;
  const pane = container;
  const promptWindow = doc.defaultView as unknown as mozIDOMWindowProxy;
  const {
    part: currentPart = papers,
    askName = () => {
      const name = { value: "" };
      return Services.prompt.prompt(
        promptWindow,
        words("title"),
        words("client-name"),
        name,
        "",
        { value: false },
      )
        ? name.value
        : null;
    },
    confirmRevoke = (client) =>
      Services.prompt.confirm(
        promptWindow,
        words("title"),
        words("revoke-question", { client }),
      ),
    copy = (text) => Zotero.Utilities.Internal.copyTextToClipboard(text),
  } = actions;

  const get = <T extends Element = HTMLElement>(id: string) =>
    group.querySelector<T>("#" + prefix + id)!;
  const service = get<XULCheckboxElement>("service");
  const port = get<HTMLInputElement>("port");
  const status = get("status");
  const message = get("message");
  const clients = get("clients");
  const create = get<XULButtonElement>("new");
  const notice = get<XULElement>("notice");
  const keyNote = get("key-note");
  const keyText = get("key");
  const claude = get("claude-command");
  const codex = get("codex-config");
  const keys = paperKeys();
  const release: (() => void)[] = [];
  let disposed = false;
  let turn = 0;
  let shownClient: string | null = null;
  get("codex-instructions").textContent = words("codex-setup", {
    path: Zotero.isWin
      ? "%USERPROFILE%\\.codex\\config.toml"
      : "~/.codex/config.toml",
  });

  function clearNotice() {
    turn++;
    shownClient = null;
    keyNote.textContent =
      keyText.textContent =
      claude.textContent =
      codex.textContent =
        "";
    notice.hidden = true;
    create.disabled = false;
  }

  const visible = () =>
    !disposed &&
    group.isConnected &&
    !group.closest("[hidden], .hidden-by-search") &&
    getPref("paperData.enabled");

  const failed = () => {
    if (!disposed) message.textContent = words("unavailable");
  };

  async function act(work: () => void | Promise<void>) {
    try {
      if (!visible()) return;
      message.textContent = "";
      await work();
    } catch {
      // A settings error can hold a credential, a client name or a path.
      failed();
    }
  }

  function refreshClients() {
    if (group.hidden) return;
    const buttons = keys.clients().map((client) => {
      const row = doc.createXULElement("hbox");
      row.setAttribute("align", "center");
      const name = doc.createXULElement("label");
      name.textContent = client;
      const button = doc.createXULElement("button");
      button.setAttribute(
        "label",
        getString("pref-paper-revoke" as FluentMessageId, "label"),
      );
      button.setAttribute("aria-label", words("revoke-client", { client }));
      button.addEventListener(
        "command",
        () =>
          void act(() => {
            if (confirmRevoke(client) && visible()) {
              keys.revoke(client);
              if (shownClient === client) {
                clearNotice();
                create.focus();
              }
            }
          }),
      );
      row.append(name, button);
      return row;
    });
    clients.replaceChildren(...buttons);
  }

  const refreshState = () => {
    try {
      status.textContent = serviceStatus(currentPart()?.state());
    } catch {
      status.textContent = words("unavailable");
    }
  };

  function refreshEnabled() {
    group.hidden = !getPref("paperData.enabled");
    if (group.hidden) clearNotice();
    else {
      refreshState();
      refreshClients();
    }
  }

  function showSetup(setup: ReturnType<typeof clientSetup> | null) {
    claude.textContent = setup?.claude ?? "";
    codex.textContent = setup?.codex ?? "";
  }

  async function newKey() {
    // Finish any queued hide before the next key owns the notice.
    clearOnHide(hidden.takeRecords());
    if (create.disabled) return;
    const name = askName();
    if (name === null) return;
    const client = name.trim();
    if (
      !client ||
      client.length > LABEL_LENGTH ||
      keys.clients().includes(client)
    ) {
      message.textContent = words("invalid-client", { limit: LABEL_LENGTH });
      return;
    }
    if (!visible()) return;
    const configured = getPref("paperData.port");
    if (!validPort(configured)) {
      message.textContent = words("key-needs-port");
      return;
    }
    const started = ++turn;
    create.disabled = true;
    let key: string | undefined;
    let shown = false;
    try {
      key = await keys.create(client);
      if (started !== turn || !visible()) return;
      keyText.textContent = key;
      keyNote.textContent = words("key-once", { client });
      showSetup(clientSetup(configured, key));
      shownClient = client;
      notice.hidden = false;
      shown = true;
    } finally {
      if (!shown) {
        if (started === turn) clearNotice();
        if (key && keys.clientOf(key) === client) keys.revoke(client);
      }
    }
  }

  function command(event: Event) {
    switch ((event.target as Element).id) {
      case service.id:
        void act(() => void setPref("paperData.service", service.checked));
        break;
      case create.id:
        void act(newKey);
        break;
      case prefix + "copy-claude":
      case prefix + "copy-codex":
        void act(() => {
          if (notice.hidden) return;
          const element = (event.target as Element).id.endsWith("claude")
            ? claude
            : codex;
          const text = element.textContent;
          if (!text) {
            message.textContent = words("key-needs-port");
            return;
          }
          copy(text);
          message.textContent = words("copied");
        });
        break;
      case prefix + "close-key":
        clearNotice();
        message.textContent = "";
        create.focus();
        break;
    }
  }

  const readPort = () => {
    const configured = getPref("paperData.port");
    port.value = String(configured);
    if (!notice.hidden)
      showSetup(
        validPort(configured)
          ? clientSetup(configured, keyText.textContent!)
          : null,
      );
  };
  const readService = () => {
    service.checked = getPref("paperData.service");
  };

  function savePort() {
    void act(() => {
      const entered = port.value.trim();
      const value = Number(entered);
      if (!/^\d+$/.test(entered) || !validPort(value)) {
        readPort();
        message.textContent = words("invalid-port");
      } else {
        if (value !== getPref("paperData.port")) {
          setPref("paperData.port", value);
          message.textContent = words("port-changed");
        }
        readPort();
      }
    });
  }

  function clearOnHide(changes: MutationRecord[]) {
    if (
      create.disabled &&
      changes.some(
        ({ target, attributeName, oldValue }) =>
          attributeName === "hidden" ||
          (target as Element).classList.contains("hidden-by-search") ||
          oldValue?.split(/\s+/).includes("hidden-by-search"),
      )
    )
      clearNotice();
  }

  const hidden = new doc.defaultView!.MutationObserver(clearOnHide);
  function dispose() {
    if (disposed) return;
    disposed = true;
    clearNotice();
    clients.replaceChildren();
    hidden.disconnect();
    group.removeEventListener("command", command);
    port.removeEventListener("change", savePort);
    root?.removeEventListener("unload", dispose);
    for (const end of release.splice(0))
      try {
        end();
      } catch {
        // A failed cleanup cannot keep the notice or the other subscriptions alive.
      }
  }

  const watch = (name: string, update: () => void) => {
    const token = Zotero.Prefs.registerObserver(
      config.prefsPrefix + ".paperData." + name,
      () => {
        if (disposed) return;
        try {
          update();
        } catch {
          failed();
        }
      },
      true,
    );
    release.push(() => Zotero.Prefs.unregisterObserver(token));
  };
  try {
    // Zotero keeps a pane's DOM when switching to another pane.
    hidden.observe(pane, {
      attributeFilter: ["hidden", "class"],
      attributeOldValue: true,
    });
    hidden.observe(group, {
      attributeFilter: ["class"],
      attributeOldValue: true,
    });
    group.addEventListener("command", command);
    port.addEventListener("change", savePort);
    root.addEventListener("unload", dispose, { once: true });
    untilSettingsClose(window, dispose);
    const part = currentPart();
    if (part) release.push(part.watch(refreshState));
    watch("enabled", refreshEnabled);
    watch("service", readService);
    watch("port", readPort);
    watch("keys", refreshClients);
    readService();
    readPort();
    refreshEnabled();
  } catch {
    group.hidden = true;
    dispose();
    throw new Error("Paper data settings could not be started");
  }
}

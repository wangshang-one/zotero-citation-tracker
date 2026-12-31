import { assert } from "chai";
import { config } from "../package.json";
import { LABEL_LENGTH } from "../src/modules/paperData/contract";
import { paperKeys } from "../src/modules/paperData/paperPlugin";
import { registerPaperSettings } from "../src/modules/paperData/paperSettings";
import type {
  PaperPart,
  PaperPartState,
} from "../src/modules/paperData/serviceContract";
import { registerPrefsScripts } from "../src/modules/preferenceScript";
import { getString } from "../src/utils/locale";
import { getPref, setPref } from "../src/utils/prefs";
import type { FluentMessageId } from "../typings/i10n";
import { cleanup, environment, prepared } from "./paperDataFixtures";
import { KeptPrefs, SettingsPage, watchForSecrets } from "./settingsPage";
import { realDelay } from "./testClock";

const portPref = config.prefsPrefix + ".paperData.port";

describe("Paper data settings", function () {
  let page: SettingsPage;
  let prefs: KeptPrefs;
  let originalPort: number | undefined;
  let messages: ReturnType<typeof watchForSecrets>;
  let state: PaperPartState;
  let reportState: () => void;
  let suggestedName: string;
  let confirmed: boolean;
  let questions: number;
  let copied: string[];

  beforeEach(function () {
    prefs = new KeptPrefs({
      "paperData.enabled": false,
      "paperData.service": false,
      "paperData.keys": "",
    });
    originalPort = Services.prefs.prefHasUserValue(portPref)
      ? getPref("paperData.port")
      : undefined;
    setPref("paperData.port", 23127);
    messages = watchForSecrets();
    state = { state: "off" };
    suggestedName = "Trial client";
    confirmed = false;
    questions = 0;
    copied = [];
  });

  afterEach(function () {
    page?.leave();
    messages.end();
    prefs.restore();
    if (originalPort === undefined) Zotero.Prefs.clear(portPref, true);
    else setPref("paperData.port", originalPort);
  });

  const element = <T extends Element = HTMLElement>(name: string) =>
    page.element<T>("paper-" + name);
  const text = (name: string) => element(name).textContent ?? "";
  const words = (id: string, args?: Record<string, unknown>) =>
    getString(("pref-paper-" + id) as FluentMessageId, { args });
  const visible = (name: string) => page.visible("paper-" + name);
  function event(target: Element, type: string) {
    const { Event } = target.ownerDocument!.defaultView!;
    target.dispatchEvent(new Event(type, { bubbles: true }));
  }
  const command = (name: string) => event(element(name), "command");

  async function open(enabled = true) {
    prefs.set("paperData.enabled", enabled);
    const part: PaperPart = {
      state: () => state,
      async apply() {},
      async close() {
        return "closed";
      },
      async reopen() {},
      watch(listener) {
        reportState = listener;
        return () => {
          reportState = () => {};
        };
      },
    };
    page = await SettingsPage.open((window) =>
      registerPaperSettings(window, {
        part: () => part,
        askName: () => suggestedName,
        confirmRevoke() {
          questions++;
          return confirmed;
        },
        copy: (text) => void copied.push(text),
      }),
    );
  }

  async function newKey(name: string) {
    suggestedName = name;
    command("new");
    await null;
    const secret = text("key");
    assert.isTrue(/^[a-zA-Z0-9_-]{43}$/.test(secret), "a new key is shown");
    assert.equal(paperKeys().clientOf(secret), name);
    assert.isTrue(
      messages.holds(secret).length === 0,
      "the key stays out of logs and preferences",
    );
    return secret;
  }

  it("follows the feature gate, saves only whole ports in range, and shows the current part state", async function () {
    await open(false);
    assert.isFalse(visible("settings"));
    command("new");
    assert.isEmpty(paperKeys().clients());
    prefs.set("paperData.enabled", true);
    assert.isTrue(visible("settings"));
    const service = element<XULCheckboxElement>("service");
    service.checked = true;
    event(service, "command");
    assert.isTrue(getPref("paperData.service"));
    assert.equal(text("status"), words("off"));
    state = { state: "starting" };
    reportState();
    assert.equal(text("status"), words("starting"));
    state = { state: "stopped", reason: "locked" };
    reportState();
    assert.equal(text("status"), words("store-locked"));

    const input = element<HTMLInputElement>("port");
    const enter = (value: string) => {
      input.value = value;
      event(input, "change");
    };
    for (const invalid of ["", "0", "-1", "1.5", "1e3", "65536"]) {
      enter(invalid);
      assert.equal(getPref("paperData.port"), 23127);
      assert.equal(text("message"), words("invalid-port"));
    }
    for (const valid of [1, 65535]) {
      enter(String(valid));
      assert.equal(getPref("paperData.port"), valid);
      assert.equal(text("message"), words("port-changed"));
    }
    enter("65535");
    assert.isEmpty(text("message"));
    prefs.set("paperData.enabled", false);
    assert.isFalse(visible("settings"));
  });

  it("shows a new key once, copies both persistent setups, and confirms each revocation once", async function () {
    await open();
    const secret = await newKey("Trial client");
    assert.isTrue(visible("notice"));
    command("copy-claude");
    command("copy-codex");
    const [claude, codex] = copied;
    // A failed assertion must not print a credential.
    assert.isTrue(claude === text("claude-command"), "copied Claude command");
    assert.isTrue(codex === text("codex-config"), "copied Codex configuration");
    const commandArgs =
      " mcp add --transport http --scope user zotero-craft-data " +
      'http://127.0.0.1:23127/mcp --header "Authorization: Bearer ' +
      secret +
      '"';
    assert.isTrue(
      Zotero.isWin
        ? claude.startsWith(
            '& { $paperClaude = "$HOME\\.local\\bin\\claude.exe"',
          ) && claude.endsWith("& $paperClaude" + commandArgs + " }")
        : claude.endsWith("claude" + commandArgs),
      "Claude setup uses the user scope and bearer header",
    );
    const codexAt = (port: number) =>
      "[mcp_servers.zotero-craft-data]\n" +
      'url = "http://127.0.0.1:' +
      port +
      '/mcp"\n' +
      'http_headers = { Authorization = "Bearer ' +
      secret +
      '" }';
    assert.isTrue(
      codex === codexAt(23127),
      "Codex setup uses the expected TOML",
    );
    const port = element<HTMLInputElement>("port");
    port.value = "31080";
    event(port, "change");
    assert.equal(text("message"), words("port-changed"));
    command("copy-codex");
    assert.isTrue(
      copied.at(-1) === codexAt(31080),
      "setup uses the changed port",
    );
    assert.isTrue(text("key") === secret, "the same one-time key is shown");
    command("close-key");
    assert.isFalse(visible("notice"));
    for (const name of ["key", "claude-command", "codex-config"])
      assert.isTrue(text(name) === "", "closed notice clears " + name);
    assert.equal(paperKeys().clientOf(secret), "Trial client");
    const revoke = () =>
      event(element("clients").querySelector("button")!, "command");
    revoke();
    assert.equal(questions, 1);
    assert.equal(paperKeys().clientOf(secret), "Trial client");
    confirmed = true;
    revoke();
    assert.equal(questions, 2);
    assert.isNull(paperKeys().clientOf(secret));
    assert.isTrue(messages.holds(secret).length === 0);
  });

  it("replaces the earlier client setup after revocation and uses the new credential", async function () {
    await open();
    const old = await newKey("Trial client");
    confirmed = true;
    const revoke = element("clients").querySelector("button")!;
    assert.equal(
      revoke.getAttribute("aria-label"),
      words("revoke-client", { client: "Trial client" }),
    );
    event(revoke, "command");
    assert.isNull(paperKeys().clientOf(old));
    assert.isFalse(visible("notice"));
    const key = await newKey("Trial client");
    assert.isTrue(key !== old);
    assert.equal(
      text("key-note"),
      words("key-once", { client: "Trial client" }),
    );
    command("copy-claude");
    command("copy-codex");
    const [claude, codex] = copied;
    const remove = "mcp remove --scope user zotero-craft-data";
    const add = "mcp add --transport http --scope user zotero-craft-data";
    assert.isTrue(
      claude.includes(remove) && claude.indexOf(remove) < claude.indexOf(add),
    );
    assert.isTrue(claude.includes("Bearer " + key) && !claude.includes(old));
    assert.isTrue(codex.includes("Bearer " + key) && !codex.includes(old));
    const path = Zotero.isWin
      ? "%USERPROFILE%\\.codex\\config.toml"
      : "~/.codex/config.toml";
    const instructions = text("codex-instructions");
    assert.equal(instructions, words("codex-setup", { path }));
    assert.include(instructions, "[mcp_servers.zotero-craft-data]");
    assert.match(instructions, /replace the existing|替换已有的/);
    assert.match(instructions, /If the section is absent|如果该段不存在/);
  });

  it("shows the running port and explains why a service stopped", async function () {
    await open();
    const { store } = await prepared(await environment());
    try {
      state = {
        state: "running",
        store,
        notices: store.notices,
        service: { state: "running", port: 31080 },
      };
      reportState();
      assert.equal(text("status"), words("running", { port: "31080" }));
      for (const reason of ["port-in-use", "failed"] as const) {
        state.service = { state: "stopped", reason };
        reportState();
        assert.equal(text("status"), words(reason));
      }
    } finally {
      await cleanup();
    }
  });

  it("refuses empty, overlong and duplicate names and a corrupt stored port", async function () {
    await open();
    const key = await newKey("Trial client");
    command("close-key");
    for (const name of ["", "x".repeat(LABEL_LENGTH + 1), "Trial client"]) {
      suggestedName = name;
      command("new");
      assert.equal(
        text("message"),
        words("invalid-client", { limit: LABEL_LENGTH }),
      );
      assert.isFalse(visible("notice"));
    }
    setPref("paperData.port", 0);
    suggestedName = "A second client";
    command("new");
    assert.equal(text("message"), words("key-needs-port"));
    assert.isFalse(visible("notice"));
    assert.deepEqual(paperKeys().clients(), ["Trial client"]);
    assert.equal(paperKeys().clientOf(key), "Trial client");
  });

  it("clears the one-time key on a pane switch, when search hides it, and on closure", async function () {
    await open();
    const secret = await newKey("First");
    const host = element("settings").closest(
      ".zoterocraft-preferences",
    )!.parentElement!;
    host.setAttribute("hidden", "true");
    await null;
    host.removeAttribute("hidden");
    page.showAgain();
    assert.isFalse(visible("notice"));
    const sensitive = ["key", "claude-command", "codex-config"];
    for (const name of sensitive)
      assert.isTrue(text(name) === "", "pane switch clears " + name);
    const another = await newKey("Second");
    element("settings").classList.add("hidden-by-search");
    await null;
    for (const name of sensitive)
      assert.isTrue(text(name) === "", "search clears " + name);
    element("settings").classList.remove("hidden-by-search");
    const third = await newKey("Third");
    // An entire hide and reveal can also arrive in one observer batch.
    host.setAttribute("hidden", "true");
    host.removeAttribute("hidden");
    const nodes = sensitive.map((name) => element(name));
    const last = await newKey("Fourth");
    page.close();
    for (const node of nodes)
      assert.isTrue(
        node.textContent === "",
        "window closure clears " + node.id,
      );
    for (const key of [secret, another, third, last])
      assert.isTrue(messages.holds(key).length === 0);
  });

  it("contains a settings registration failure while other controls still work", async function () {
    prefs.set("paperData.enabled", true);
    const { registerObserver } = Zotero.Prefs;
    const failure = "fixture details for a paper settings error";
    let attempted = false;
    try {
      Zotero.Prefs.registerObserver = (name, ...rest) => {
        if (name === config.prefsPrefix + ".paperData.keys") {
          attempted = true;
          throw new Error(failure);
        }
        return registerObserver.call(Zotero.Prefs, name, ...rest);
      };
      page = await SettingsPage.open(registerPrefsScripts);
      for (let tries = 0; !attempted && tries < 100; tries++)
        await realDelay(10);
      assert.isTrue(attempted);
      const theme = page.element<XULMenuListElement>("window-theme");
      const old = getPref("centerTheme");
      try {
        theme.value = old === "dark" ? "light" : "dark";
        event(theme, "command");
        assert.equal(getPref("centerTheme"), theme.value);
      } finally {
        setPref("centerTheme", old);
      }
      assert.include(
        messages.errors().join("\n"),
        "Paper data settings could not be started",
      );
      assert.isEmpty(messages.holds(failure));
    } finally {
      Zotero.Prefs.registerObserver = registerObserver;
    }
  });
});

/** The group MCP Access on the plugin's own XHTML: its texts say what was read. */
import { assert } from "chai";
import { registerPreferenceMCPController } from "../src/modules/preferenceMCPController";
import { getString } from "../src/utils/locale";
import type { FluentMessageId } from "../typings/i10n";
import { SettingsPage } from "./settingsPage";
import { realDelay } from "./testClock";

const OWNER = "zotero-mcp-server@wangshang-one";

describe("settings of the MCP access", function () {
  const { importESModule } = ChromeUtils;
  const zotero = Zotero as unknown as { MCPServer?: unknown };
  let server: unknown;
  let page: SettingsPage | undefined;

  /** The page beside this read interface and this MCP plugin. */
  async function open(
    trackerRead: { disposed: boolean } | undefined,
    record: () => Promise<unknown>,
    settings?: object,
  ): Promise<void> {
    server = zotero.MCPServer;
    zotero.MCPServer = { settings };
    page = await SettingsPage.open((window) => {
      // Zotero's list of plugins cannot be changed, so the page gets another one.
      const AddonManager = {
        getAddonByID: (id: string) => {
          assert.equal(id, OWNER);
          return record();
        },
        addAddonListener: () => undefined,
        removeAddonListener: () => undefined,
      };
      ChromeUtils.importESModule = (() => ({
        AddonManager,
      })) as unknown as typeof importESModule;
      try {
        registerPreferenceMCPController(window, () => ({
          api: { trackerRead },
        }));
      } finally {
        ChromeUtils.importESModule = importESModule;
      }
    });
  }

  /** The texts of the group, once this one stands in it. */
  async function shows(source: FluentMessageId, status: FluentMessageId) {
    const text = (name: string) => page!.element(name).textContent?.trim();
    const expected = [getString(source), getString(status)];
    const read = () => [text("mcp-source"), text("mcp-status")];
    // Zotero translates what the page holds later than the page opens.
    await realDelay(200);
    for (let tries = 0; tries < 40; tries++) {
      if (read().join() === expected.join()) break;
      await realDelay(25);
    }
    assert.deepEqual(read(), expected);
  }

  afterEach(function () {
    page?.leave();
    page = undefined;
    if (server === undefined) delete zotero.MCPServer;
    else zotero.MCPServer = server;
  });

  it("says that the interface is there and that Zotero MCP Server is not", async function () {
    await open({ disposed: false }, async () => null);
    await shows("pref-mcp-source-available", "pref-mcp-not-connected");
    assert.isTrue(page!.element<HTMLButtonElement>("mcp-open").disabled);
  });

  it("follows the interface and the connection while the page is open", async function () {
    const trackerRead = { disposed: false };
    const settings = {
      contract: "zotero.mcp.settings.read.v1",
      owner: OWNER,
      disposed: false,
      open: () => undefined,
    };
    await open(
      trackerRead,
      async () => ({ id: OWNER, isActive: true }),
      settings,
    );
    await shows("pref-mcp-source-available", "pref-mcp-managed");
    assert.isFalse(page!.element<HTMLButtonElement>("mcp-open").disabled);

    trackerRead.disposed = settings.disposed = true;
    Services.obs.notifyObservers(
      null as unknown as nsISupports,
      "zotero-mcp-server-settings-lifecycle",
    );
    await shows("pref-mcp-source-unavailable", "pref-mcp-incompatible");
    assert.isTrue(page!.element<HTMLButtonElement>("mcp-open").disabled);
  });

  it("says that it is still looking, and that it could not look", async function () {
    let refuse!: (error: Error) => void;
    await open(
      undefined,
      () => new Promise((_resolve, reject) => (refuse = reject)),
    );
    await shows("pref-mcp-source-unavailable", "pref-mcp-checking");
    refuse(new Error("no answer"));
    await shows("pref-mcp-source-unavailable", "pref-mcp-unavailable");
  });
});

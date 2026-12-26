import { assert } from "chai";
import { presentNewCitationNotification } from "../src/modules/citationNotifications";
import { refreshMonitoringItemIDs } from "../src/modules/monitoringRefresh";
import { pluginInstance } from "./pluginInstance";

interface Ctypes {
  winapi_abi: unknown;
  voidptr_t: unknown;
  uint32_t: { (): { value: number; address(): unknown }; ptr: unknown };
  open(library: string): {
    declare(name: string, ...types: unknown[]): (...values: unknown[]) => never;
    close(): void;
  };
}

/**
 * Whether the user works in another program now. Windows then does not let Zotero
 * come to the front, and Gecko makes a notification its active window although no
 * focus moves on the screen. Without any window in front, as on a locked computer,
 * the focus can be measured. In CI nobody works, so nothing excuses a failure there.
 */
function otherProgramInFront(): boolean {
  if (!Zotero.isWin || Services.env.get("CI")) return false;
  const { ctypes } = ChromeUtils.importESModule(
    "resource://gre/modules/ctypes.sys.mjs",
  ) as unknown as { ctypes: Ctypes };
  const { winapi_abi: abi, voidptr_t: handle, uint32_t: number } = ctypes;
  const user = ctypes.open("user32.dll");
  try {
    const front: { isNull(): boolean } = user.declare(
      "GetForegroundWindow",
      abi,
      handle,
    )();
    if (front.isNull()) return false;
    const owner = number();
    user.declare(
      "GetWindowThreadProcessId",
      abi,
      number,
      handle,
      number.ptr,
    )(front, owner.address());
    return owner.value !== Services.appinfo.processID;
  } finally {
    user.close();
  }
}

/**
 * The Citation Center intermittently loses focus to the Zotero main window.
 * Reasoning about which plugin operation causes that has been unreliable, so
 * each operation that touches the main window is measured here instead: focus
 * a plugin-owned window, run the operation, and check whether focus survived.
 */
describe("main window focus retention", function () {
  this.timeout(20000);

  let host: Window;

  const settle = (ms: number) =>
    new Promise<void>((resolve) => host.setTimeout(() => resolve(), ms));

  /** Waits for what a busy computer shows late, before the focus is looked at. */
  const until = async (done: () => boolean) => {
    const end = Date.now() + 15_000;
    while (!done() && Date.now() < end) await settle(20);
  };

  const activeWindowName = () => {
    const active = (
      Services as unknown as { focus?: { activeWindow?: unknown } }
    ).focus?.activeWindow;
    if (!active) return "none";
    if (active === host) return "plugin window";
    if (active === Zotero.getMainWindow()) return "Zotero main window";
    return "other";
  };

  async function retainsFocus(operation: () => Promise<void> | void): Promise<{
    before: boolean;
    after: boolean;
    active: string;
    /** Another program was in front at the start or at the end. */
    behind: boolean;
  }> {
    host.focus();
    await settle(300);
    const before = host.document.hasFocus();
    const behind = otherProgramInFront();
    await operation();
    await settle(500);
    return {
      before,
      after: host.document.hasFocus(),
      active: activeWindowName(),
      behind: behind || otherProgramInFront(),
    };
  }

  before(async function () {
    host = Zotero.getMainWindow().open(
      "about:blank",
      "",
      "chrome,width=420,height=320",
    ) as Window;
    if (host.document.readyState !== "complete") {
      await new Promise<void>((resolve) =>
        host.addEventListener("load", () => resolve(), { once: true }),
      );
    }
  });

  after(function () {
    if (!host.closed) host.close();
  });

  it("keeps focus while the Citation Status column is rebuilt", async function () {
    const result = await retainsFocus(() => {
      Zotero.ItemTreeManager.refreshColumns();
    });

    assert.isTrue(
      result.before,
      `The plugin window could not hold focus here, so this cannot be measured. active=${result.active}`,
    );
    assert.isTrue(
      result.after,
      `Rebuilding item tree columns took focus to the ${result.active}.`,
    );
  });

  it("keeps focus while monitored rows are refreshed through the notifier", async function () {
    const item = new Zotero.Item("journalArticle");
    item.libraryID = Zotero.Libraries.userLibraryID;
    item.setField("title", "Focus retention probe");
    await item.saveTx();
    try {
      const result = await retainsFocus(() =>
        refreshMonitoringItemIDs([item.id]),
      );

      assert.isTrue(
        result.before,
        `The plugin window could not hold focus here, so this cannot be measured. active=${result.active}`,
      );
      assert.isTrue(
        result.after,
        `Refreshing item rows took focus to the ${result.active}.`,
      );
    } finally {
      await item.eraseTx();
    }
  });

  it("keeps focus while an item is saved into the library", async function () {
    let item: Zotero.Item | undefined;
    try {
      const result = await retainsFocus(async () => {
        item = new Zotero.Item("journalArticle");
        item.libraryID = Zotero.Libraries.userLibraryID;
        item.setField("title", "Focus retention save probe");
        await item.saveTx();
      });

      assert.isTrue(
        result.before,
        `The plugin window could not hold focus here, so this cannot be measured. active=${result.active}`,
      );
      assert.isTrue(
        result.after,
        `Saving an item took focus to the ${result.active}.`,
      );
    } finally {
      if (item) await item.eraseTx();
    }
  });

  it("keeps focus while a notification of the plugin opens, shows and closes", async function () {
    this.timeout(60_000);
    const globals = globalThis as { addon?: unknown; ztoolkit?: unknown };
    const { addon, ztoolkit } = globals;
    globals.addon = pluginInstance();
    globals.ztoolkit = pluginInstance()?.data.ztoolkit;
    const opened: Window[] = [];
    const observer = {
      observe: (subject: unknown, topic: string) => {
        if (topic === "domwindowopened") opened.push(subject as Window);
      },
    };
    let behind: boolean;
    Services.ww.registerNotification(observer);
    try {
      const text = () =>
        opened[0]?.document.querySelector(".zotero-progress-item-hbox")
          ?.textContent ?? "";
      const shown = await retainsFocus(async () => {
        presentNewCitationNotification([
          {
            libraryID: 1,
            key: "AAAA1234",
            workIds: ["W1", "W2", "W3", "W4", "W5", "W6", "W7"],
          },
        ]);
        await until(() => text().includes("7"));
      });
      behind = shown.behind;
      assert.isTrue(
        behind || shown.before,
        `The plugin window could not hold focus here. active=${shown.active}`,
      );
      assert.lengthOf(opened, 1, "one notification has opened");
      assert.isFalse(opened[0].closed, "and it shows");
      assert.include(text(), "7", "with the number of citations");
      const { outerWidth, outerHeight, innerWidth, innerHeight } = opened[0];
      // Windows draws a line of one pixel around it.
      for (const frame of [outerWidth - innerWidth, outerHeight - innerHeight])
        assert.isAtMost(frame, 2, "and no frame around what it draws");
      assert.isTrue(
        behind || shown.after,
        `The notification took focus to the ${shown.active}.`,
      );

      Zotero.ProgressWindowSet.closeAll();
      await until(() => opened[0].closed);
      await settle(500);
      assert.isTrue(opened[0].closed, "it has closed");
      behind ||= otherProgramInFront();
      assert.isTrue(
        behind || host.document.hasFocus(),
        `Closing it moved focus to the ${activeWindowName()}.`,
      );
    } finally {
      Services.ww.unregisterNotification(observer);
      Zotero.ProgressWindowSet.closeAll();
      Object.assign(globals, { addon, ztoolkit });
    }
    if (behind) {
      // The results show the name of a skipped case and nothing else of it.
      this.test!.title +=
        " (the focus was NOT MEASURED: another program was in front)";
      this.skip();
    }
  });
});

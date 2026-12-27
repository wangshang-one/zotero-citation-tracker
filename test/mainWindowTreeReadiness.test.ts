import { assert } from "chai";
import { waitForMainWindowTrees } from "../src/modules/mainWindowUi";

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function fixture() {
  const collection = deferred();
  const item = deferred();
  const events: string[] = [];
  const window = {
    closed: false,
    ZoteroPane: {
      collectionsView: {
        waitForLoad() {
          events.push("collection");
          return collection.promise;
        },
      },
      itemsView: {
        waitForLoad() {
          events.push("item");
          return item.promise;
        },
      },
    },
  };
  const controller = new AbortController();
  return {
    collection,
    item,
    events,
    window,
    controller,
    wait: () =>
      waitForMainWindowTrees(
        window as unknown as _ZoteroTypes.MainWindow,
        controller.signal,
      ),
  };
}

describe("main-window native tree readiness", function () {
  it("waits for collection selection before reading the item's current load", async function () {
    const f = fixture();
    const waiting = f.wait();
    assert.deepEqual(f.events, ["collection"]);
    f.collection.resolve();
    await Promise.resolve();
    assert.deepEqual(f.events, ["collection", "item"]);
    f.item.resolve();
    assert.isTrue(await waiting);
  });

  for (const stage of ["collection", "item"] as const) {
    for (const action of ["abort", "close", "replace"] as const) {
      it(`does not accept a stale window after ${action} during ${stage} load`, async function () {
        const f = fixture();
        const waiting = f.wait();
        if (stage === "item") {
          f.collection.resolve();
          await Promise.resolve();
        }
        if (action === "abort") f.controller.abort();
        if (action === "close") f.window.closed = true;
        if (action === "replace") {
          f.window.ZoteroPane.collectionsView = {
            waitForLoad: async () => {
              f.events.push("new collection");
            },
          };
          f.window.ZoteroPane.itemsView = {
            waitForLoad: async () => {
              f.events.push("new item");
            },
          };
        }
        // A discarded native load may never settle.
        if (action === "replace") {
          assert.isTrue(await waiting);
          assert.deepEqual(
            f.events,
            stage === "collection"
              ? ["collection", "new collection", "new item"]
              : ["collection", "item", "new collection", "new item"],
          );
          return;
        }
        assert.isFalse(await waiting);
        if (stage === "collection") assert.deepEqual(f.events, ["collection"]);
      });
    }
  }

  for (const action of ["close", "abort", "load"]) {
    it(`ends a wait for late trees on ${action}`, async function () {
      const f = fixture();
      const pane = f.window.ZoteroPane;
      Object.assign(f.window, { ZoteroPane: {} });
      const waiting = f.wait();
      await new Promise((resolve) => setTimeout(resolve, 20));
      if (action === "close") f.window.closed = true;
      if (action === "abort") f.controller.abort();
      if (action === "load") {
        f.window.ZoteroPane = pane;
        f.collection.resolve();
        f.item.resolve();
      }
      assert.equal(await waiting, action === "load");
      assert.deepEqual(
        f.events,
        action === "load" ? ["collection", "item"] : [],
      );
    });
  }

  it("does not start loading an already cancelled window", async function () {
    const f = fixture();
    f.controller.abort();
    assert.isFalse(await f.wait());
    assert.isEmpty(f.events);
  });

  it("propagates a load failure so attachment can roll back and retry", async function () {
    const f = fixture();
    const waiting = f.wait();
    const failure = new Error("collection load failed");
    f.collection.reject(failure);
    let error: unknown;
    try {
      await waiting;
    } catch (cause) {
      error = cause;
    }
    assert.strictEqual(error, failure);
    assert.deepEqual(f.events, ["collection"]);
  });
});

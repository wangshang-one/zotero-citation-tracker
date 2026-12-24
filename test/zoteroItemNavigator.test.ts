import { assert } from "chai";
import {
  showItemInZotero,
  type ZoteroItemNavigatorAdapter,
} from "../src/modules/zoteroItemNavigator";
import type { ZoteroNavigationDestination } from "../src/modules/citationNavigation";

const destination: ZoteroNavigationDestination = {
  libraryID: 1,
  libraryName: "My Library",
  itemIDs: [10],
  label: "My Library",
};

describe("Zotero item navigator", function () {
  it("focuses Zotero once after the destination is selected", async function () {
    const calls: string[] = [];
    const adapter: ZoteroItemNavigatorAdapter = {
      selectDestination: async (selected) => {
        calls.push(`select:${selected.itemIDs.join(",")}`);
        return true;
      },
      focusMainWindow: () => calls.push("focus"),
    };

    assert.isTrue(await showItemInZotero(destination, adapter));
    assert.deepEqual(calls, ["select:10", "focus"]);
  });

  it("does not change focus when the destination cannot be selected", async function () {
    const calls: string[] = [];
    const adapter: ZoteroItemNavigatorAdapter = {
      selectDestination: async () => false,
      focusMainWindow: () => calls.push("focus"),
    };

    assert.isFalse(await showItemInZotero(destination, adapter));
    assert.deepEqual(calls, []);
  });
});

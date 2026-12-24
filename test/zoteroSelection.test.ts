import { assert } from "chai";
import {
  getMenuContextCollections,
  getSelectedCollections,
} from "../src/modules/zoteroSelection";

function collection(key: string): Zotero.Collection {
  return { key } as Zotero.Collection;
}

describe("Zotero collection selection compatibility", function () {
  it("uses Zotero 10's plural getter without touching the removed singular getter", function () {
    const selected = collection("COLLECTION");
    let singularGetterCalled = false;

    assert.deepEqual(
      getSelectedCollections({
        getSelectedCollections: () => [selected],
        getSelectedCollection: () => {
          singularGetterCalled = true;
          throw new Error("removed in Zotero 10");
        },
      }),
      [selected],
    );
    assert.isFalse(singularGetterCalled);
  });

  it("returns every collection selected through Zotero 10's plural API", function () {
    const selected = [collection("A"), collection("B")];
    assert.deepEqual(
      getSelectedCollections({ getSelectedCollections: () => selected }),
      selected,
    );
  });

  it("accepts only all-collection menu row selections", function () {
    const first = collection("A");
    const second = collection("B");
    assert.deepEqual(
      getMenuContextCollections([
        { isCollection: () => true, ref: first },
        { isCollection: () => true, ref: second },
      ]),
      [first, second],
    );
    assert.deepEqual(
      getMenuContextCollections([
        { isCollection: () => true, ref: first },
        { isCollection: () => false, ref: second },
      ]),
      [],
    );
  });

  it("falls back to the singular getter on older Zotero versions", function () {
    const selected = collection("COLLECTION");
    assert.deepEqual(
      getSelectedCollections({ getSelectedCollection: () => selected }),
      [selected],
    );
  });
});

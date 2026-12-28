import { assert } from "chai";
import { showOpenAlexPreferenceStatus } from "../src/modules/preferenceOpenAlexPresentation";

function preferenceDocument(): Document {
  return new DOMParser().parseFromString(
    `
      <span id="zoterocraft-openalex-status-value"></span>
      <span id="zoterocraft-openalex-credits-label" hidden></span>
      <span id="zoterocraft-openalex-credits-value" hidden></span>
      <span id="zoterocraft-openalex-last-checked-label" hidden></span>
      <span id="zoterocraft-openalex-last-checked-value" hidden></span>
      <span id="zoterocraft-openalex-next-retry-label" hidden></span>
      <span id="zoterocraft-openalex-next-retry-value" hidden></span>
    `,
    "text/html",
  );
}

function node(doc: Document, id: string): HTMLElement {
  return doc.querySelector<HTMLElement>(`#${id}`)!;
}

describe("OpenAlex preference presentation", function () {
  it("shows connection details as independent rows", function () {
    const doc = preferenceDocument();

    showOpenAlexPreferenceStatus(doc, {
      connection: "Connected",
      credits: "25 of 100 remaining",
      lastChecked: "9/4/2026, 10:03:05 AM",
    });

    assert.equal(
      node(doc, "zoterocraft-openalex-status-value").textContent,
      "Connected",
    );
    assert.isFalse(node(doc, "zoterocraft-openalex-credits-label").hidden);
    assert.equal(
      node(doc, "zoterocraft-openalex-credits-value").textContent,
      "25 of 100 remaining",
    );
    assert.isFalse(node(doc, "zoterocraft-openalex-last-checked-value").hidden);
    assert.isTrue(node(doc, "zoterocraft-openalex-next-retry-value").hidden);
  });

  it("removes stale optional details when the state changes", function () {
    const doc = preferenceDocument();
    showOpenAlexPreferenceStatus(doc, {
      connection: "Connected",
      credits: "25 of 100 remaining",
      lastChecked: "Earlier",
      nextRetry: "Later",
    });

    showOpenAlexPreferenceStatus(doc, { connection: "Checking" });

    for (const name of ["credits", "last-checked", "next-retry"]) {
      assert.isTrue(node(doc, `zoterocraft-openalex-${name}-label`).hidden);
      assert.isTrue(node(doc, `zoterocraft-openalex-${name}-value`).hidden);
      assert.equal(
        node(doc, `zoterocraft-openalex-${name}-value`).textContent,
        "",
      );
    }
  });
});

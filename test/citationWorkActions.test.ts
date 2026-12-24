import { assert } from "chai";
import {
  citationImportErrorMessage,
  citationImportResultMessage,
} from "../src/modules/citationWorkActions";

describe("Citation work actions", function () {
  it("preserves messages from Zotero cross-compartment errors", function () {
    assert.equal(
      citationImportErrorMessage({ message: "Detailed Zotero failure" }),
      "Detailed Zotero failure",
    );
  });

  it("keeps metadata and PDF outcomes distinct", function () {
    const item = {} as Zotero.Item;
    const base = { item, collectionStatus: "not-requested" as const };
    assert.equal(
      citationImportResultMessage({
        ...base,
        status: "added",
        pdfStatus: "available",
      }),
      "add-to-zotero-added-with-pdf",
    );
    assert.equal(
      citationImportResultMessage({
        ...base,
        status: "added",
        pdfStatus: "not-found",
      }),
      "add-to-zotero-added-no-pdf",
    );
    assert.equal(
      citationImportResultMessage({
        ...base,
        status: "added",
        pdfStatus: "failed",
      }),
      "add-to-zotero-added-pdf-failed",
    );
    assert.equal(
      citationImportResultMessage({
        ...base,
        status: "existing",
        pdfStatus: "not-checked",
      }),
      "add-to-zotero-existing",
    );
  });
});

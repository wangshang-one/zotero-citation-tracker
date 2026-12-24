import { assert } from "chai";
import {
  runAsyncUiAction,
  uiActionErrorMessage,
  windowUiActionErrorReporter,
} from "../src/modules/asyncUiAction";

describe("Async UI actions", function () {
  it("preserves a useful error message", function () {
    assert.equal(
      uiActionErrorMessage(new Error("Import failed")),
      "Import failed",
    );
  });

  it("reports rejected actions without leaking the rejection", async function () {
    const failure = new Error("Action failed");
    const reported: unknown[] = [];

    await runAsyncUiAction(
      async () => {
        throw failure;
      },
      (error) => reported.push(error),
    );

    assert.deepEqual(reported, [failure]);
  });

  it("does not report successful actions", async function () {
    const reported: unknown[] = [];

    await runAsyncUiAction(
      async () => undefined,
      (error) => reported.push(error),
    );

    assert.isEmpty(reported);
  });

  it("records a failure without prompting when its window is gone", function () {
    const logged: unknown[] = [];
    const originalLogError = Zotero.logError;
    Zotero.logError = ((error: unknown) => {
      logged.push(error);
    }) as typeof Zotero.logError;
    try {
      const failure = new Error("settings failed");
      // A missing window and a closed window must both stay silent rather
      // than fall back to interrupting the Zotero main window.
      windowUiActionErrorReporter(undefined)(failure);
      windowUiActionErrorReporter({ closed: true } as unknown as Window)(
        failure,
      );

      assert.deepEqual(logged, [failure, failure]);
    } finally {
      Zotero.logError = originalLogError;
    }
  });
});

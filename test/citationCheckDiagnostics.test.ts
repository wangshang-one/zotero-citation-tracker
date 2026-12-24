import { assert } from "chai";
import {
  getCitationCheckDiagnostic,
  recordCitationCheckAttempt,
  recordCitationCheckCompletion,
  recordCitationCheckError,
} from "../src/modules/citationCheckDiagnostics";
import { OpenAlexRequestCancelledError } from "../src/modules/openalex";
import { clearPref, getPref, setPref } from "../src/utils/prefs";

describe("citation check diagnostics", function () {
  let previous: string | undefined;
  const target = { libraryID: 1, key: "ITEM0001" };

  beforeEach(function () {
    previous = getPref("citationCheckDiagnostics") || undefined;
    clearPref("citationCheckDiagnostics");
  });

  afterEach(function () {
    if (previous === undefined) clearPref("citationCheckDiagnostics");
    else setPref("citationCheckDiagnostics", previous);
  });

  it("keeps running state in memory and removes it after success", function () {
    recordCitationCheckAttempt(target, "2026-08-31T00:00:00.000Z");
    assert.deepInclude(getCitationCheckDiagnostic(target)!, {
      lastAttemptedAt: "2026-08-31T00:00:00.000Z",
      lastStatus: "running",
    });
    assert.notInclude(getPref("citationCheckDiagnostics") || "", "running");

    recordCitationCheckCompletion(
      target,
      "success",
      undefined,
      "2026-08-31T00:01:00.000Z",
    );

    assert.isUndefined(getCitationCheckDiagnostic(target));
    assert.equal(getPref("citationCheckDiagnostics") || "", "");
  });

  it("classifies failures and cancellations separately", function () {
    recordCitationCheckAttempt(target, "2026-08-31T01:00:00.000Z");
    recordCitationCheckError(
      target,
      Object.assign(new Error("offline"), { status: 0 }),
      "2026-08-31T01:01:00.000Z",
    );
    assert.deepInclude(getCitationCheckDiagnostic(target)!, {
      lastStatus: "failed",
      lastFailureAt: "2026-08-31T01:01:00.000Z",
      lastErrorKind: "network",
      lastErrorStatus: 0,
    });

    recordCitationCheckAttempt(target, "2026-08-31T02:00:00.000Z");
    recordCitationCheckError(
      target,
      new OpenAlexRequestCancelledError(),
      "2026-08-31T02:01:00.000Z",
    );
    assert.isUndefined(getCitationCheckDiagnostic(target));

    recordCitationCheckAttempt(target, "2026-08-31T03:00:00.000Z");
    recordCitationCheckCompletion(
      target,
      "success",
      undefined,
      "2026-08-31T03:01:00.000Z",
    );
    assert.isUndefined(getCitationCheckDiagnostic(target));
  });
});

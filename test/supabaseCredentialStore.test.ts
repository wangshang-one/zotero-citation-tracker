import { assert } from "chai";
import { initializeSupabaseLoginInfo } from "../src/modules/supabaseCredentialStore";

describe("Supabase credential storage", function () {
  it("creates an HTTP-auth login without a form action origin", function () {
    let parameters: unknown[] | undefined;
    const login = {
      init: (...values: unknown[]) => {
        parameters = values;
      },
    } as unknown as Pick<nsILoginInfo, "init">;

    initializeSupabaseLoginInfo(
      login,
      "https://example.supabase.co",
      "person@example.com",
      "refresh-token",
    );

    assert.deepEqual(parameters, [
      "https://example.supabase.co",
      null,
      "Citation Tracker Supabase refresh token",
      "person@example.com",
      "refresh-token",
      "",
      "",
    ]);
  });
});

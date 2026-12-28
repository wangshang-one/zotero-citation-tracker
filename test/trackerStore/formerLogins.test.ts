/**
 * When a start takes the logins over that have their former realms
 * (doc/design/NEW_NAMES_DESIGN.md, "On the computer"): after the folders have their names
 * and before the store is opened, and not at all when the folders stop the start. What
 * becomes of each login is in formerNames.test.ts.
 *
 * The start is that of production but for its places, its windows and the synchronization;
 * the login manager is Zotero's own. The sites, accounts and passwords are invented.
 */
import { assert } from "chai";
import { FORMER } from "../../src/modules/formerNames";
import {
  productionRuntimeEnvironment,
  startTrackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import { openStore } from "../trackerStoreFixtures";
import {
  addStore,
  answerPrompts,
  endAll,
  FOLDERS,
  lookAt,
  place,
  RUNNING,
  Start,
  underFormer,
  type Options,
  type Place,
} from "./firstStartFixtures";

const NO_FORM = null as unknown as string;
const SITE = "https://start.example.invalid";
const REALMS = {
  [FORMER.openAlexRealm]: "Zotero Craft OpenAlex API key",
  [FORMER.supabaseRealm]: "Zotero Craft Supabase refresh token",
};
const manager = (): nsILoginManager =>
  Cc["@mozilla.org/login-manager;1"].getService(Ci.nsILoginManager);
const found = (): nsILoginInfo[] => manager().findLogins(SITE, NO_FORM, "");
const realms = (): string[] => found().map(({ httpRealm }) => httpRealm!);
const removeAll = (): void => {
  for (const login of found()) manager().removeLogin(login);
};

/** Every path in an environment. */
const pathsIn = (value: unknown): string[] =>
  typeof value === "string"
    ? /^([A-Za-z]:\\|\/)/.test(value)
      ? [value]
      : []
    : value && typeof value === "object"
      ? Object.values(value).flatMap(pathsIn)
      : [];

/**
 * The start of production with the places and windows of the test. The places of production
 * are the user's own, the id of this computer among them, so nothing starts with one left.
 */
function beginAsInProduction(at: Place, options: Options = {}): Start {
  const production = productionRuntimeEnvironment().environment;
  const start = new Start(at, options);
  const environment = {
    ...production,
    ...start.environment,
    firstStart: { ...production.firstStart, ...start.environment.firstStart },
  };
  for (const path of pathsIn(environment))
    assert.isTrue(path.startsWith(at.root), `${path} is a place of the test`);
  start.result = startTrackerRuntime(environment);
  return start;
}

describe("the logins of before 0.26.0 at a start", function () {
  this.timeout(60_000);

  beforeEach(async function () {
    answerPrompts();
    removeAll();
    for (const [realm, user] of [
      [FORMER.openAlexRealm, "OpenAlex"],
      [FORMER.supabaseRealm, "one@example.invalid"],
    ]) {
      const login = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(
        Ci.nsILoginInfo,
      );
      login.init(SITE, NO_FORM, realm, user, "invented", "", "");
      await manager().addLoginAsync(login);
    }
  });

  afterEach(async function () {
    removeAll();
    await endAll.call(this);
  });

  it("have their new realms before the store is opened, and the former ones until the folders are settled", async function () {
    const at = await place(undefined, "renamed");
    await addStore(underFormer(at, FOLDERS));
    const seen: [step: string, realms: string[], former: string][] = [];
    const start = beginAsInProduction(at, {
      onStep: async (step) => {
        seen.push([
          step,
          realms().sort(),
          (await lookAt(at.former!.store)) === "there" ? "former" : "now",
        ]);
      },
    });
    assert.deepEqual(await start.outcome(), RUNNING);

    const former = Object.keys(REALMS).sort();
    const now = Object.values(REALMS).sort();
    for (const [step, present, folder] of seen)
      if (folder === "former")
        assert.deepEqual(present, former, `${step}: the folders come first`);
    const opened = seen.find(([step]) => step === "before-open");
    assert.deepEqual(opened, ["before-open", now, "now"]);
    assert.deepEqual(realms().sort(), now);
  });

  it("stay as they are when the folders stop the start", async function () {
    const at = await place(undefined, "renamed");
    await addStore(underFormer(at, FOLDERS));
    await addStore(at);
    const start = beginAsInProduction(at);
    assert.equal((await start.result).kind, "inert");
    assert.notInclude(start.steps, "before-open");
    assert.deepEqual(realms().sort(), Object.keys(REALMS).sort());
    // Neither store was taken: both can still be opened.
    for (const store of [at.store, underFormer(at, FOLDERS).store])
      await (await openStore(store, { expectExisting: true })).close();
  });
});

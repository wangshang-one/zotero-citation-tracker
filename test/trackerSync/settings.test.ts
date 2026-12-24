/**
 * C6.3 to C6.5 and C6.10: the user's acts on the settings page, with the real client,
 * store and server. What counts is what the accounts hold afterwards: linking merges
 * the data of this computer into one for good.
 */
import { assert } from "chai";
import {
  startAutomaticCitationChecks,
  stopAutomaticCitationChecks,
} from "../../src/modules/automaticCheck";
import { invalidateEffectiveMonitoringIndex } from "../../src/modules/effectiveMonitoring";
import {
  startMonitoringProjection,
  stopMonitoringProjection,
} from "../../src/modules/monitoringProjection";
import { clearOpenAlexRequestAdmission } from "../../src/modules/openalex";
import {
  clearOpenAlexCredentialCache,
  initializeOpenAlexCredential,
} from "../../src/modules/openAlexCredentialStore";
import { trackerRuntime } from "../../src/modules/trackerStore/runtime";
import { OVER, refusal, watchForSecrets } from "../settingsPage";
import {
  fakeItem,
  fakeLibrary,
  initialState,
  settledValue,
} from "../trackerStore/fixtures";
import { doi, paper, seed } from "./checksFixtures";
import { Computer, foreign } from "./fixtures";
import { arrived, MINUTES, own, SECOND } from "./scheduleFixtures";
import { Installed, PASSWORD, X, Y } from "./settingsFixtures";

const HOUR = 60 * MINUTES;

describe("the settings page on the real client and server", function () {
  this.timeout(180_000);

  let here: Installed;

  afterEach(function () {
    return here.leave();
  });

  // C6.4. Faults: a cut that the page does not tell of, or that leaves no button; an act
  // that cannot be repeated; rows that a second try sends twice or forgets.
  for (const [step, when] of [
    ["sign-in", "before"],
    ["join", "before"],
    ["join", "after"],
    ["push", "before"],
    ["push", "after"],
    ["pull", "before"],
    ["pull", "after"],
  ] as const)
    it(`goes on after the first link was cut at: ${step}, ${when} the server's work`, async function () {
      here = await Installed.create({ state: initialState() });
      const { account, clock, prefs } = here;
      await account.push(foreign(1));
      await here.start();
      await here.monitor(1);
      const page = await here.open();
      here.fill(X);
      if (step === "sign-in") here.auth = "offline";
      else here.cut = { name: step, when };
      await here.click("action");
      if (here.cut) assert.include(here.requests, step, "it was asked");

      if (step === "sign-in" || step === "join") {
        assert.isNull(await here.linked());
        page.assertRefused("no-answer", "link");
        // "automatic" comes directly before the link, and sends nothing without one.
        assert.equal(
          prefs.get("syncMode"),
          step === "join" ? "automatic" : "manual",
        );
        assert.equal(
          page.action,
          step === "join" ? "link" : "sign-in-and-link",
        );
        assert.equal(page.password, step === "join" ? "" : PASSWORD);
        await clock.pass(HOUR);
        assert.isNull(await here.linked(), "nothing links by itself");
        assert.isEmpty(await arrived(account));
        here.auth = here.cut = undefined;
        await here.click("action");
      } else {
        assert.deepEqual(await here.linked(), account.linked);
        page.assertLine({ id: "store-sync-no-answer" });
        here.cut = undefined;
        if (step === "push") await here.click("now");
        else await clock.pass(MINUTES);
      }
      here.assertWell();
      assert.equal(prefs.get("syncMode"), "automatic");
      await here.assertEqual(account, step);
      const rows = await account.records();
      assert.includeMembers(
        rows.papers!.map(({ path }) => path),
        [own(1), ...foreign(1).papers!.map(({ path }) => path)],
      );
    });

  // C6.4. Fault: a computer that is linked and stays on "manual", because Zotero ended
  // before the first cycle did.
  it("goes on by itself after Zotero ended in the middle of the first link", async function () {
    here = await Installed.create({ state: initialState() });
    const { account, clock } = here;
    await account.push(foreign(1));
    await here.start();
    await here.monitor(1);
    await here.open();
    here.fill(X);
    here.cut = { name: "push", when: "never" };
    const held = new Promise<void>((resolve) => (here.onHeld = resolve));
    here.page!.click("action");
    await held;
    await here.kill();
    assert.isEmpty(await arrived(account));
    here.requests = [];
    await clock.pass(10 * SECOND);
    await here.assertEqual(account, "after the next start");
    assert.include(await arrived(account), own(1));
    await here.open();
    here.assertWell();
  });

  // C6.3. Faults: the data of one user in the account of another, by a sign-in, by the
  // schedule or in spite of a "no"; a first account that loses rows to the change.
  for (const mode of ["manual", "automatic"] as const)
    it(`keeps two accounts apart on ${mode} until the user links the other one`, async function () {
      here = await Installed.create({ state: initialState() });
      const { account, other, clock, prefs } = here;
      await other.push(foreign(2));
      await here.start();
      await here.link();
      const page = here.page!;
      page.chooseMode(mode);
      await clock.settle();
      const link = await here.linked();
      const [first, second] = [await account.digest(), await other.digest()];
      await here.click("signOut");
      here.requests = [];
      await here.monitor(1);
      await clock.pass(HOUR);
      assert.isEmpty(here.requests, "signed out");

      const untouched = async (what: string) => {
        await clock.pass(HOUR);
        assert.isEmpty(here.requests, what);
        assert.deepEqual(await here.linked(), link, what);
        assert.deepEqual(await account.digest(), first, what);
        assert.deepEqual(await other.digest(), second, what);
        page.assertLine(
          {
            id: "store-sync-other-user",
            args: { email: Y, linked: X },
          },
          what,
        );
        assert.equal(page.action, "link-other", what);
      };
      assert.equal(page.action, "sign-in");
      here.fill(Y);
      await here.click("action");
      assert.equal(page.fields.email, Y);
      assert.isTrue(page.locked, "what stands there is who is signed in");
      await untouched("another user signed in");
      await here.click("action");
      assert.lengthOf(here.questions, 1);
      await untouched("after a no");

      here.answer = true;
      await here.click("action");
      here.assertWell();
      assert.deepEqual(await here.linked(), other.linked);
      assert.equal(prefs.get("syncMode"), mode, "the user's choice stays");
      await here.assertEqual(other, "after a yes");
      assert.deepEqual(await arrived(other), [own(1)]);
      assert.deepEqual(await account.digest(), first, "the first account");
    });

  // C6.1. Fault: "up to date" on manual, where nothing has looked since the last cycle. A
  // user who puts this computer away on that word leaves the only copy of a change behind.
  it("does not deny on manual that a change waits here", async function () {
    here = await Installed.create();
    const { account, clock } = here;
    await here.start();
    await here.link();
    here.page!.chooseMode("manual");
    await here.click("now");
    assert.isEmpty(await here.store.outbox(1000), "all is sent");
    here.requests = [];

    await here.monitor(1);
    await clock.pass(HOUR);
    assert.lengthOf(await here.store.outbox(1000), 1, "the change waits");
    here.assertWell();
    await here.open();
    here.assertWell();
    assert.isEmpty(here.requests);

    // The line has the time of this cycle, an hour later.
    await here.click("now");
    here.assertWell();
    assert.deepEqual(await arrived(account), [own(1)]);

    // On automatic the same line is true again.
    here.page!.chooseMode("automatic");
    await here.monitor(2);
    await clock.pass(MINUTES);
    here.assertWell();
    assert.sameMembers(await arrived(account), [own(1), own(2)]);
  });

  /** A linked computer with one change that has not been sent. */
  const waiting = async () => {
    here = await Installed.create();
    await here.start();
    await here.link();
    here.auth = "offline";
    // The server takes no request with this token, so that the client renews the session.
    here.claims = { exp: 1_700_000_000 };
    await here.monitor(1);
  };
  const assertWaits = async () => {
    assert.isEmpty(await arrived(here.account));
    assert.lengthOf(await here.store.outbox(1000), 1, "the change waits");
    assert.deepEqual(await here.linked(), here.account.linked);
  };

  // C6.5. Faults: a session that is over, told as a failure that passes, so that the user
  // waits for ever; changes or the link that go with it; the password in a preference or
  // the log.
  for (const code of OVER)
    for (const moment of ["the page opens", "a cycle runs"] as const)
      it(`asks to sign in again when the project refuses the session as ${moment}: ${code}, and loses nothing`, async function () {
        const watch = watchForSecrets();
        try {
          await waiting();
          const { account, clock, prefs } = here;
          if (moment === "a cycle runs") {
            here.auth = undefined;
            await here.restart();
            const page = await here.open();
            assert.isNull(page.action, "the session was restored");
            here.auth = refusal(code);
            await clock.pass(20 * SECOND);
          } else {
            here.auth = refusal(code);
            await here.restart();
            await here.open();
          }
          const page = here.page!;
          page.assertLine({ id: "store-sync-sign-in-again" });
          assert.equal(page.action, "sign-in");
          assert.isEmpty([...here.saved], "it is of no use any more");
          await assertWaits();

          here.auth = undefined;
          here.claims = {};
          here.fill(X);
          await here.click("action");
          assert.equal(page.password, "");
          here.assertWell();
          assert.equal(prefs.get("syncMode"), "automatic");
          await here.assertEqual(account, code);
          assert.deepEqual(await arrived(account), [own(1)]);
          assert.isEmpty(watch.holds(PASSWORD));
        } finally {
          watch.end();
        }
      });

  // C6.5. Fault: a user who must sign in again after a failure that passes by itself.
  for (const status of [409, 429, 503])
    it(`keeps the session when the project answers ${status}`, async function () {
      await waiting();
      here.auth = { status, body: { code: status, msg: "Later" } };
      await here.restart();
      const page = await here.open();
      page.assertLine({ id: "store-sync-sign-in-again-unreachable" });
      assert.lengthOf([...here.saved], 1);
      await assertWaits();
      here.auth = undefined;
      here.claims = {};
      await here.click("now");
      here.assertWell();
      await here.assertEqual(here.account, `after ${status}`);
      assert.deepEqual(await arrived(here.account), [own(1)]);
    });

  // C6.5. Fault: "the project could not be reached; Synchronize Now tries again" for good,
  // although the project has answered and no session is left.
  it("changes the line when a cycle meets the refused session after an opening offline", async function () {
    await waiting();
    await here.restart();
    const page = await here.open();
    page.assertLine({ id: "store-sync-sign-in-again-unreachable" });
    here.auth = refusal("session_expired");
    await here.click("now");
    page.assertLine({ id: "store-sync-sign-in-again" });
    assert.equal(page.button("now"), "disabled");
    await assertWaits();
  });

  // C6.5. Faults: a typing error told as a fault of the project, or as "not linked"; one
  // that unlinks the computer or that makes the user type everything again.
  it("signs in after a mistyped password on a linked computer", async function () {
    await waiting();
    await here.open();
    here.auth = undefined;
    here.claims = {};
    await here.click("signOut");
    here.fill(X, "mistyped");
    await here.click("action");
    const page = here.page!;
    page.assertRefused("sign-in", "no link");
    assert.equal(page.password, "mistyped");
    assert.equal(page.action, "sign-in");
    await assertWaits();
    here.fill(X);
    await here.click("action");
    here.assertWell();
    await here.assertEqual(here.account, "after the right one");
  });

  // C6.5. Faults: a fresh project whose user is not told to run the SQL; a request with an
  // empty password, which the service counts as an attempt.
  it("leads the user of a fresh project from an empty password to the link", async function () {
    here = await Installed.create({ state: initialState(), joined: false });
    here.setUp = false;
    await here.start();
    const page = await here.open();
    here.fill(X, "");
    await here.click("action");
    page.assertRefused("sign-in", "link");
    assert.equal(here.asked, 0);
    here.fill(X);
    await here.click("action");
    page.assertRefused("no-functions", "link");
    assert.equal(page.button("copySql"), "shown");
    assert.isNull(await here.linked());
    here.setUp = true;
    await here.click("action");
    here.assertWell();
    assert.deepEqual(await here.linked(), await here.linkOf(here.account));
    await here.assertEqual(here.account, "after the SQL");
  });

  // C6.10, C6.2. Fault: an updated computer that sends before its user has decided, also
  // one whose old synchronization was automatic and whose session is still there.
  it("sends nothing to the project while the store is not linked", async function () {
    here = await Installed.create({ state: initialState() });
    const { account, clock, prefs } = here;
    const before = await account.digest();
    here.signedInBefore(X);
    prefs.set("syncMode", "automatic");
    await here.start();
    await here.monitor(1);
    await clock.pass(HOUR);
    const page = await here.open();
    assert.equal(page.action, "link", "the saved session is there");
    page.assertLine({ id: "store-sync-signed-in", args: { email: X } });
    assert.equal(page.fields.email, X);
    assert.isTrue(page.locked);
    await clock.pass(HOUR);
    page.chooseMode("manual");
    await here.monitor(2);
    page.chooseMode("automatic");
    await clock.pass(HOUR);
    assert.isEmpty(here.requests);
    assert.isNull(await here.linked());
    assert.deepEqual(await account.digest(), before);
  });

  // C6.10. Fault: a second computer that asks OpenAlex for every list again, or that
  // shows papers without their citations.
  it("completes the second computer of a fresh project without asking OpenAlex for the lists", async function () {
    here = await Installed.create({ joined: false });
    const { account, clock } = here;
    const first = await Computer.create("the first computer", account);
    first.files.time = clock.now() - HOUR;
    for (const n of [0, 1]) {
      await first.monitor(paper(n));
      await first.check(paper(n), ["W1", "W2"], { seed: seed(n) });
      await first.check(paper(n), ["W1", "W2", "W3"], { seed: seed(n) });
    }
    await first.link();

    const { request } = Zotero.HTTP;
    const { get, set, clear } = Zotero.Prefs;
    const library = fakeLibrary();
    // Its papers only: the settings are the real ones.
    Object.assign(Zotero.Prefs, { get, set, clear });
    const asked: string[] = [];
    try {
      here.prefs.set("checkMode", "automatic");
      for (const n of [0, 1, 2]) {
        const key = paper(n).split("/").at(-1)!;
        const item = { libraryID: 1, key, title: "P", doi: doi(n) };
        library.items.push(Object.assign(fakeItem(item), { id: 1000 + n }));
      }
      Zotero.HTTP.request = (async (...values: Parameters<typeof request>) => {
        if (!String(values[1]).startsWith("https://api.openalex.org/"))
          return request.apply(Zotero.HTTP, values);
        asked.push(String(values[1]));
        throw new Error("Nobody may ask");
      }) as typeof request;
      const nothing = async () => {};
      await initializeOpenAlexCredential(
        { load: async () => "test-only", save: nothing, remove: nothing },
        "",
      );
      clearOpenAlexRequestAdmission();
      await here.start();
      await here.link();
      invalidateEffectiveMonitoringIndex();
      startMonitoringProjection();
      startAutomaticCitationChecks();
      await clock.pass(HOUR);
      assert.isEmpty(asked);
      await here.assertEqual(account, "the second computer");
      const { projection } = trackerRuntime()!;
      for (const n of [0, 1]) {
        const list = await here.store.citations(paper(n));
        assert.sameMembers(
          list.map(({ work }) => work),
          await first.list(paper(n)),
        );
        assert.deepInclude(
          settledValue(projection.summary(paper(n))) as object,
          { monitored: true, unreadCount: 1 },
        );
      }
      // The checks do run: they ask for a paper that nobody has checked, and only it.
      await trackerRuntime()!.write({
        papers: [{ path: paper(2), monitored: true }],
      });
      await clock.pass(HOUR);
      assert.isNotEmpty(asked);
      for (const url of asked)
        assert.include(decodeURIComponent(url), doi(2), "another paper");
    } finally {
      stopMonitoringProjection();
      const stopping = stopAutomaticCitationChecks();
      await clock.pass(SECOND);
      await stopping;
      clearOpenAlexCredentialCache();
      clearOpenAlexRequestAdmission();
      library.restore();
      Zotero.HTTP.request = request;
    }
  });
});

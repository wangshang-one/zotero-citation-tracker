/**
 * What the settings show for each state of the synchronization (settingsContract.ts), in
 * both languages of the build. The order of the rows is the point: a state in which two
 * apply must show the one that the user can do something about.
 */
import { assert } from "chai";
import { config } from "../package.json";
import type {
  SyncSettingsFailure,
  SyncSettingsMessage,
  SyncSettingsState,
  SyncSettingsView,
} from "../src/modules/trackerStore/settingsContract";
import type {
  SyncProblem,
  SyncStatus,
} from "../src/modules/trackerStore/syncContract";
import type { RailSyncState } from "../src/modules/centerRail";
import { railSyncState } from "../src/modules/trackerStore/railSyncState";
import { syncSettingsView } from "../src/modules/trackerStore/syncSettings";

const X = { id: "x", email: "x@example.com" };
const Y = { id: "y", email: "y@example.com" };
const LINKED = { id: X.id, documentId: "d" };
const TIME = Date.parse("2026-12-01T08:00:00.000Z");
const PAPER = "users/7/items/AAAA1111";

/** Linked, the right user is signed in, automatic, and all is well. */
const status: SyncStatus = {
  linked: true,
  running: false,
  problem: null,
  differs: false,
  conflicts: [],
  pending: false,
  lastSuccess: TIME,
  ended: 1,
};
type Change = Partial<Omit<SyncSettingsState, "status">> & {
  status?: Partial<SyncStatus>;
};
const state = (change: Change = {}): SyncSettingsState => ({
  client: true,
  linked: LINKED,
  signedIn: X,
  session: "ready",
  automatic: true,
  linkedEmail: X.email,
  acting: false,
  failure: null,
  failedLink: false,
  ...change,
  status: { ...status, ...change.status },
});
const problem = (name: SyncProblem, change: Change = {}): Change => ({
  ...change,
  status: { problem: name, ...change.status },
});

type Buttons = Pick<
  SyncSettingsView,
  "syncNow" | "again" | "copySql" | "signOut"
>;
type Expected = [
  name: string,
  change: Change,
  message: SyncSettingsMessage,
  action: SyncSettingsView["action"],
  /** What the design says about the buttons in this state. */
  buttons?: Partial<Buttons>,
];

const unlinked = { linked: null, status: { linked: false, lastSuccess: null } };
const nobody = { signedIn: null };
const stopped = { id: "store-sync-stopped" } as const;
const working = { id: "store-sync-working" } as const;
const other = {
  id: "store-sync-other-user",
  args: { email: Y.email, linked: X.email },
} as const;
const args = {
  time: new Date(TIME).toLocaleString(Zotero.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }),
};
const upToDate = { id: "store-sync-up-to-date", args } as const;
const manual = { id: "store-sync-manual", args } as const;
const manualNotYet = { id: "store-sync-manual-not-yet" } as const;

/** One state for each row of the table, in its order. */
const ROWS: Expected[] = [
  ["no client", { client: false }, stopped, null],
  ["the store failed", problem("store"), stopped, null],
  ["account() failed", { linked: "failed" }, stopped, null],
  ["an act", { acting: true }, working, null],
  ["restoring", { session: "restoring", ...nobody }, working, null],
  ["account() has not answered", { linked: "unknown" }, working, null],
  [
    "not linked, nobody signed in",
    { ...unlinked, ...nobody },
    { id: "store-sync-not-linked" },
    "sign-in-and-link",
    { syncNow: "hidden", again: "hidden", copySql: "shown" },
  ],
  [
    "not linked, the project was not reached",
    { ...unlinked, ...nobody, session: "unreachable" },
    { id: "store-sync-not-linked-unreachable" },
    "sign-in-and-link",
    { syncNow: "hidden", copySql: "shown" },
  ],
  [
    "not linked, signed in",
    unlinked,
    { id: "store-sync-signed-in", args: { email: X.email } },
    "link",
    { syncNow: "hidden", again: "hidden", copySql: "shown", signOut: "shown" },
  ],
  [
    "linked, nobody signed in",
    nobody,
    { id: "store-sync-sign-in-again" },
    "sign-in",
    { syncNow: "disabled", again: "hidden", copySql: "hidden" },
  ],
  [
    "linked, the project was not reached",
    { ...nobody, session: "unreachable" },
    { id: "store-sync-sign-in-again-unreachable" },
    "sign-in",
    { syncNow: "shown", again: "hidden" },
  ],
  [
    "another user",
    { signedIn: Y },
    other,
    "link-other",
    { syncNow: "disabled", again: "hidden", signOut: "shown" },
  ],
  [
    "another user, the linked one not known",
    { signedIn: Y, linkedEmail: "" },
    { id: "store-sync-other-user-unknown", args: { email: Y.email } },
    "link-other",
  ],
  [
    "another user with the same e-mail, in another project",
    { signedIn: { ...Y, email: X.email } },
    { id: "store-sync-other-user-unknown", args: { email: X.email } },
    "link-other",
  ],
  [
    "the session of the right user is refused",
    problem("signed-out"),
    { id: "store-sync-session-refused" },
    null,
    { signOut: "shown" },
  ],
  [
    "the cycle after a sign-in has not run",
    problem("other-account"),
    { id: "store-sync-session-refused" },
    null,
    { signOut: "shown" },
  ],
  [
    "another document",
    problem("other-document"),
    { id: "store-sync-other-document" },
    null,
    { again: "shown" },
  ],
  [
    "no functions",
    problem("no-functions"),
    { id: "store-sync-no-functions" },
    null,
    { copySql: "shown", syncNow: "shown" },
  ],
  [
    "the server refuses the input",
    problem("refused-input"),
    { id: "store-sync-refused" },
    null,
  ],
  [
    "the store refuses a page",
    problem("refused-page"),
    { id: "store-sync-refused" },
    null,
  ],
  ["offline", problem("offline"), { id: "store-sync-no-answer" }, null],
  ["server", problem("server"), { id: "store-sync-no-answer" }, null],
  [
    "offline on manual",
    problem("offline", { automatic: false }),
    { id: "store-sync-no-answer-manual" },
    null,
    { syncNow: "shown" },
  ],
  [
    "the two sides differ",
    { status: { differs: true } },
    { id: "store-sync-differs" },
    null,
    { again: "shown" },
  ],
  [
    "papers in conflict",
    { status: { conflicts: [PAPER] } },
    { id: "store-sync-conflicts-stand" },
    null,
    { again: "shown" },
  ],
  [
    "a cycle runs",
    { status: { running: true } },
    { id: "store-sync-running" },
    null,
  ],
  [
    "manual",
    { automatic: false },
    manual,
    null,
    { syncNow: "shown", again: "hidden", copySql: "hidden", signOut: "shown" },
  ],
  [
    "manual, not synchronized since the start",
    { automatic: false, status: { lastSuccess: null } },
    manualNotYet,
    null,
    { syncNow: "shown" },
  ],
  [
    "not synchronized since the start",
    { status: { lastSuccess: null } },
    { id: "store-sync-not-yet" },
    null,
    { syncNow: "shown" },
  ],
  [
    "all is well",
    {},
    upToDate,
    null,
    { syncNow: "shown", again: "hidden", copySql: "hidden", signOut: "shown" },
  ],
];

/** States in which more than one row applies, with the message of the first. */
const TWICE: Expected[] = [
  [
    "the store failed, acting",
    problem("store", { acting: true }),
    stopped,
    null,
  ],
  [
    "the store failed, not linked",
    { ...unlinked, ...problem("store") },
    stopped,
    null,
  ],
  [
    "account() has not answered, nobody signed in",
    { linked: "unknown", ...nobody },
    working,
    null,
  ],
  [
    "not linked after a refused link",
    { linked: null, status: { linked: false, problem: "no-functions" } },
    { id: "store-sync-signed-in", args: { email: X.email } },
    "link",
    { copySql: "shown" },
  ],
  [
    "nobody signed in, changes wait on manual",
    { ...nobody, automatic: false, status: { pending: true } },
    { id: "store-sync-sign-in-again" },
    "sign-in",
  ],
  [
    "nobody signed in after a cycle without a session",
    problem("signed-out", nobody),
    { id: "store-sync-sign-in-again" },
    "sign-in",
  ],
  [
    "another user, offline",
    problem("offline", { signedIn: Y }),
    other,
    "link-other",
  ],
  [
    "another user, another document",
    problem("other-document", { signedIn: Y }),
    other,
    "link-other",
    { again: "hidden" },
  ],
  [
    "the cycle after the sign-in runs",
    problem("signed-out", { status: { running: true } }),
    { id: "store-sync-running" },
    null,
  ],
  [
    "a retry runs while a problem stands",
    problem("no-functions", { status: { running: true } }),
    { id: "store-sync-running" },
    null,
    { copySql: "shown" },
  ],
  [
    "a retry runs without an answer before",
    problem("offline", { status: { running: true, pending: true } }),
    { id: "store-sync-running" },
    null,
  ],
  [
    "the sides differ and a cycle runs",
    { status: { differs: true, running: true } },
    { id: "store-sync-running" },
    null,
    { again: "shown" },
  ],
  [
    "papers in conflict and a cycle runs",
    { status: { conflicts: [PAPER], running: true } },
    { id: "store-sync-running" },
    null,
    { again: "shown" },
  ],
  // The rail asks for the user in each of these, so no line may say "do nothing".
  [
    "papers in conflict, offline",
    problem("offline", { status: { conflicts: [PAPER] } }),
    { id: "store-sync-conflicts-stand" },
    null,
  ],
  [
    "papers in conflict on manual",
    { automatic: false, status: { conflicts: [PAPER] } },
    { id: "store-sync-conflicts-stand" },
    null,
    { syncNow: "shown", again: "shown" },
  ],
  [
    "papers in conflict, not synchronized since the start",
    { status: { conflicts: [PAPER], lastSuccess: null } },
    { id: "store-sync-conflicts-stand" },
    null,
  ],
  [
    "papers in conflict, the session is refused",
    problem("signed-out", { status: { conflicts: [PAPER] } }),
    { id: "store-sync-session-refused" },
    null,
  ],
  ["changes wait on automatic", { status: { pending: true } }, upToDate, null],
  // What the last cycle saw in the outbox says nothing of now.
  [
    "manual, changes waited",
    { automatic: false, status: { pending: true } },
    manual,
    null,
  ],
  [
    "manual, changes waited, not synchronized since the start",
    { automatic: false, status: { pending: true, lastSuccess: null } },
    manualNotYet,
    null,
  ],
  [
    "manual, the two sides differ",
    { automatic: false, status: { differs: true } },
    { id: "store-sync-differs" },
    null,
    { again: "shown" },
  ],
  [
    "manual, a cycle runs",
    { automatic: false, status: { running: true } },
    { id: "store-sync-running" },
    null,
  ],
  [
    "manual, a problem",
    problem("no-functions", { automatic: false }),
    { id: "store-sync-no-functions" },
    null,
    { copySql: "shown" },
  ],
];

/** What the rail says beside each line. The lines of an act, of a cycle that runs and of the
 * start stand for a moment that the rail does not know, or shows by its arrows. */
const RAIL: Partial<Record<SyncSettingsMessage["id"], RailSyncState>> = {
  "store-sync-up-to-date": "synced",
  "store-sync-stopped": "attention",
  "store-sync-sign-in-again": "attention",
  "store-sync-sign-in-again-unreachable": "attention",
  "store-sync-session-refused": "attention",
  "store-sync-other-user": "attention",
  "store-sync-other-user-unknown": "attention",
  "store-sync-other-document": "attention",
  "store-sync-no-functions": "attention",
  "store-sync-refused": "attention",
  "store-sync-differs": "attention",
  "store-sync-conflicts-stand": "attention",
  "store-sync-no-answer-manual": "attention",
  "store-sync-no-answer": "unsynced",
  "store-sync-not-yet": "unsynced",
  "store-sync-not-linked": "off",
  "store-sync-not-linked-unreachable": "off",
  "store-sync-signed-in": "off",
  "store-sync-manual": "manual",
  "store-sync-manual-not-yet": "manual",
};

const FAILURES: SyncSettingsFailure[] = [
  "settings-locked",
  "sign-in",
  "address",
  "no-functions",
  "no-answer",
  "other",
];

const BUTTONS = ["syncNow", "again", "copySql", "signOut"] as const;

describe("the settings of the synchronization: what each state shows", function () {
  // Faults: a wrong row, or a state without a way on.
  for (const [name, change, message, action, buttons] of [...ROWS, ...TWICE]) {
    const { id } = message;
    it(`${name}: ${id}`, function () {
      const view = syncSettingsView(state(change));
      assert.deepEqual(
        { ...view.message, args: view.message.args ?? {} },
        { ...message, args: message.args ?? {} },
      );
      assert.equal(view.action, action);
      assert.deepInclude(view, buttons ?? {});
    });
  }

  // Fault: the rail says that all is well, or that nothing is to do, beside a line that
  // asks for the user, or the other way.
  it("stands beside the state of the rail that means the same, for every line", function () {
    const seen = new Set<string>();
    for (const [name, change, { id }] of [...ROWS, ...TWICE]) {
      const { client, linked, signedIn, automatic, status } = state(change);
      if (id === "store-sync-running" || id === "store-sync-working") continue;
      // The rail has this from the client alone, as a problem.
      if (linked === "failed") continue;
      seen.add(id);
      const said = railSyncState(
        client
          ? {
              ...status,
              // The client tells of another user than the linked one.
              ...(signedIn === Y || signedIn?.id === Y.id
                ? { problem: "other-account" as const }
                : {}),
            }
          : undefined,
        signedIn,
        !signedIn,
        automatic,
      );
      assert.equal(said, RAIL[id], `${name}: ${id}`);
    }
    assert.sameMembers([...seen], Object.keys(RAIL), "every line was asked");
    // The client has not looked at the store yet, and the settings say Working.
    assert.equal(
      railSyncState({ ...state({}).status!, linked: null }, null, false, true),
      "unsynced",
      "before the store has answered",
    );
  });

  // Faults: a second act on top of the first; a button offered before it is known who
  // is signed in, or to whom the store is linked.
  it("offers no button during an act, the restoring, or before the store has answered", function () {
    for (const [name, change] of [...ROWS, ...TWICE])
      for (const wait of [
        { acting: true },
        { session: "restoring" },
        { linked: "unknown" },
      ] satisfies Change[]) {
        const view = syncSettingsView(state({ ...change, ...wait }));
        assert.isNull(view.action, name);
        for (const button of BUTTONS)
          assert.notEqual(view[button], "shown", `${name}: ${button}`);
      }
  });

  // Faults: Synchronize Everything Again for a user whose account it is not; conflicts
  // that hide behind another message, or that are taken for a problem.
  it("lists the papers with another work whatever the message is, and offers to begin again to the linked user", function () {
    const conflicts = { status: { conflicts: [PAPER] } };
    const well = syncSettingsView(state(conflicts));
    // The rail says Needs Attention then, so the first line may not say Up to date.
    assert.deepEqual(well.message, { id: "store-sync-conflicts-stand" });
    assert.equal(well.again, "shown");
    for (const [who, again] of [
      [{ signedIn: Y }, "hidden"],
      [nobody, "hidden"],
      [{ automatic: false }, "shown"],
    ] as const) {
      const view = syncSettingsView(state({ ...conflicts, ...who }));
      assert.deepEqual([...view.conflicts], [PAPER]);
      assert.equal(view.again, again);
    }
  });

  // Faults: a refused act that takes the way on away with it; one that hides that the
  // store has stopped; "the link was not made" after an act that was not to link, as a
  // copy or Sign Out beside a button that links.
  it("puts the reason of a refused act in place of the message and leaves the buttons", function () {
    for (const [name, change] of [...ROWS, ...TWICE])
      for (const [failure, failedLink] of FAILURES.flatMap(
        (one) =>
          [
            [one, true],
            [one, false],
          ] as const,
      )) {
        const view = syncSettingsView(
          state({ ...change, failure, failedLink }),
        );
        const before = syncSettingsView(state({ ...change, failedLink }));
        assert.isFalse(before.notLinked, name);
        assert.isFalse(before.fieldsLocked, name);
        if (before.message.id === stopped.id) {
          assert.deepEqual(view, before, name);
          continue;
        }
        // An act that has begun leaves no reason of the one before.
        if (before.message.id === working.id) continue;
        assert.deepEqual(view, {
          ...before,
          message: { id: `store-sync-failure-${failure}` },
          fieldsLocked:
            state(change).signedIn !== null &&
            ["sign-in", "address", "no-answer"].includes(failure),
          notLinked: failedLink,
          ...(failure === "no-functions" && { copySql: "shown" }),
        });
      }
  });

  /** The messages of the build in one language. */
  async function bundle(locale: string) {
    const { FluentBundle, FluentResource } =
      Zotero.getMainWindow() as unknown as {
        FluentBundle: new (locale: string) => {
          addResource(resource: unknown): void;
          getMessage(id: string): { value: unknown } | null;
          formatPattern(
            pattern: unknown,
            args: object,
            errors: Error[],
          ): string;
        };
        FluentResource: new (text: string) => unknown;
      };
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile) as nsIFile;
    const messages = new FluentBundle(locale);
    for (const part of ["addon", "preferences"])
      messages.addResource(
        new FluentResource(
          await IOUtils.readUTF8(
            PathUtils.join(
              profile.parent!.parent!.path,
              ...["build", "addon", "locale", locale],
              `${config.addonRef}-${part}.ftl`,
            ),
          ),
        ),
      );
    return messages;
  }

  // Faults: a message that only one language has, that names an argument the view does
  // not give, or that leaves out one the user needs.
  it("has each message in English and Chinese with the same arguments", async function () {
    // Of the page itself: beside its buttons, and after the reason of a refused link.
    const seen = new Map<string, Record<string, string>>([
      ["store-sync-merge", { button: "Start" }],
      ["store-sync-merge-automatic", { button: "Start" }],
      ["store-sync-failure-fields-locked", {}],
      ["store-sync-failure-not-linked", {}],
      ["store-sync-warning-previous-login-left", {}],
      ["store-sync-copy-sql-note", {}],
      ["store-sync-copy-sql-copied", {}],
      // Of a store that could not be opened (trackerStore/runtime.ts).
      ["tracker-store-stopped-newer", {}],
      ["tracker-store-stopped-in-use", {}],
      ["tracker-store-stopped-no-access", { folder: "D:\\data" }],
      ["tracker-store-stopped-disk-full", {}],
      ["tracker-store-stopped-unreadable", { folder: "D:\\data" }],
      ["tracker-store-stopped-failed", {}],
    ]);
    for (const message of [
      ...FAILURES.map(
        (failure) => syncSettingsView(state({ failure })).message,
      ),
      ...[...ROWS, ...TWICE].map(
        ([, change]) => syncSettingsView(state(change)).message,
      ),
    ])
      seen.set(message.id, message.args ?? {});
    const texts: Record<string, string[]> = {};
    for (const locale of ["en-US", "zh-CN"]) {
      const messages = await bundle(locale);
      texts[locale] = [];
      for (const [id, args] of seen) {
        const message = messages.getMessage(`${config.addonRef}-${id}`);
        assert.exists(message?.value, `${locale}: ${id}`);
        const errors: Error[] = [];
        const text = messages.formatPattern(message!.value, args, errors);
        assert.isEmpty(errors, `${locale}: ${id}`);
        for (const value of Object.values(args))
          assert.include(text, value, `${locale}: ${id}`);
        texts[locale].push(text);
      }
      // Two states with one text are two states that the user cannot tell apart.
      assert.lengthOf(new Set(texts[locale]), seen.size, locale);
    }
    texts["en-US"].forEach((text, n) =>
      assert.notEqual(text, texts["zh-CN"][n]),
    );
  });
});

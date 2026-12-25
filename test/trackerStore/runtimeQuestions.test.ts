/**
 * Each question of the plugin in the window that Zotero itself opens for it. The other
 * tests answer them through `prompts.ts`, which opens none and cannot show that the user
 * gets the buttons. What a question looks like inside `askUser` is not fixed here: only
 * what the user sees and what the caller gets.
 */
import { assert } from "chai";
import { askUser } from "../../src/modules/trackerStore/question";
import type { StoreOpening } from "../../src/modules/trackerStore/contract";
import { LegacyStateError } from "../../src/modules/trackerStore/legacyImportContract";
import { productionRuntimeEnvironment } from "../../src/modules/trackerStore/runtime";
import type { RuntimeEnvironment } from "../../src/modules/trackerStore/runtimeContract";
import type { ImportQuestion } from "../../src/modules/trackerStore/settingsContract";
import { productionSyncNotice } from "../../src/modules/trackerStore/syncNotice";
import { getString } from "../../src/utils/locale";
import { pluginInstance } from "../pluginInstance";

const DIALOG = "chrome://global/content/commonDialog.xhtml";
/** The longest time that a window may stay, in milliseconds. */
const LIMIT = 5_000;

/** Three ways to choose no button. */
const NO_BUTTON = ["Enter", "Escape", "the window's own close button"] as const;
/** What the user does with one window: the label of a button, or one of the ways. */
type Act = { press: string } | { way: (typeof NO_BUTTON)[number] };

interface Met {
  since: number;
  /** Zotero has said that the question stands in the window. */
  ready: boolean;
  answered: boolean;
}

/** The user in front of the windows. `confirmEx` waits until its window is closed, so
 * the acts are named before, one for each window. Every window is closed in the end. */
class User {
  /** The labels that each window shows. */
  readonly saw: string[][] = [];
  /** The text that each window shows. */
  readonly read: string[] = [];
  readonly problems: string[] = [];
  private readonly met = new Map<Window, Met>();
  // A window's own timers can rest while another window waits for an answer.
  private readonly timer = Cc["@mozilla.org/timer;1"].createInstance(
    Ci.nsITimer,
  );
  private readonly observer = {
    observe: (subject: unknown, topic: string) => {
      const window = subject as Window;
      const met = this.met.get(window);
      if (topic === "domwindowopened")
        this.met.set(window, {
          since: Date.now(),
          ready: false,
          answered: false,
        });
      else if (met) met.ready = true;
    },
  } as unknown as nsIObserver;

  constructor(private readonly acts: Act[]) {
    for (const topic of ["domwindowopened", "common-dialog-loaded"])
      Services.obs.addObserver(this.observer, topic);
    this.timer.initWithCallback(
      { notify: () => this.look() } as unknown as nsITimerCallback,
      20,
      Ci.nsITimer.TYPE_REPEATING_SLACK!,
    );
  }

  end(): void {
    this.timer.cancel();
    for (const topic of ["domwindowopened", "common-dialog-loaded"])
      Services.obs.removeObserver(this.observer, topic);
    for (const window of this.questions()) window.close();
  }

  private questions(): Window[] {
    return [...this.met.keys()].filter((window) => {
      const gone = Cu.isDeadWrapper(window) || window.closed;
      if (gone) this.met.delete(window);
      return !gone && window.location.href === DIALOG;
    });
  }

  private look(): void {
    for (const window of this.questions()) {
      const met = this.met.get(window)!;
      const late = Date.now() - met.since > LIMIT;
      const complete = window.document.readyState === "complete";
      if (!met.answered && (late || (met.ready && complete))) {
        met.answered = true;
        this.saw.push(shownButtons(window).map(labelOf));
        this.read.push(shownText(window));
        if (!met.ready) this.problems.push("Zotero did not finish the window");
        else this.act(window, this.acts.shift());
      }
      if (late && !window.closed) {
        if (met.ready) this.problems.push("the answer did not end the window");
        window.close();
      }
    }
  }

  private act(window: Window, act: Act | undefined): void {
    const { Event, KeyboardEvent } = window as Window & typeof globalThis;
    if (!act) {
      this.problems.push("a question too many");
      window.close();
    } else if ("press" in act) {
      const button = shownButtons(window).find(
        (one) => labelOf(one) === act.press,
      );
      if (button) button.click();
      else {
        this.problems.push(`no button "${act.press}"`);
        window.close();
      }
    } else if (act.way === "the window's own close button") {
      // What the window gets from the system; it closes unless somebody prevents it.
      const close = new Event("close", { cancelable: true });
      if (window.dispatchEvent(close)) window.close();
    } else
      window.document.documentElement!.dispatchEvent(
        new KeyboardEvent("keypress", {
          key: act.way,
          keyCode: act.way === "Enter" ? 13 : 27,
          bubbles: true,
          cancelable: true,
        }),
      );
  }
}

/** The buttons that have a place on the screen. */
function shownButtons(window: Window): HTMLElement[] {
  const dialog = window.document.getElementById("commonDialog") as unknown as {
    getButton(type: string): HTMLElement;
  };
  return ["accept", "cancel", "extra1", "extra2", "disclosure"]
    .map((type) => dialog.getButton(type))
    .filter((button) => button.getClientRects().length > 0);
}

/** The text of the question, if it has a place on the screen. */
function shownText(window: Window): string {
  const body = window.document.getElementById("infoBody")!;
  return body.getClientRects().length ? (body.textContent ?? "") : "";
}

const labelOf = (button: Element) => button.getAttribute("label") ?? "";

interface Question {
  ask(): unknown;
  /** The labels of each window; a second one follows the last answer that needs it. */
  windows: string[][];
  /** A sentence of the question in each window. */
  texts: string[];
  /** The buttons one after the other, and what the caller gets for them. */
  answers: [pressed: string[], gets: unknown][];
  /** What the caller gets for Cancel, whichever window it is in. */
  cancel: unknown;
}

describe("the questions of the plugin in Zotero's own window", function () {
  this.timeout(120_000);
  const globals = globalThis as unknown as Record<string, unknown>;
  let before: unknown;
  let environment: RuntimeEnvironment;
  let dispose: () => void;

  beforeEach(function () {
    before = globals.addon;
    globals.addon = pluginInstance();
    ({ environment, dispose } = productionRuntimeEnvironment());
  });

  afterEach(function () {
    dispose();
    globals.addon = before;
  });

  const cancel = () => getString("action-cancel");

  const recovery = (restorable: boolean): Question => {
    const restore = getString("tracker-store-choice-restore");
    const empty = getString("tracker-store-choice-empty");
    const opening = {
      kind: "choice",
      problem: "damaged",
      ...(restorable && {
        restorable: {
          date: "2026-01-02T03:04:05.000Z",
          papers: 2,
          changes: 1,
          account: null,
          complete: true,
        },
      }),
    } as Extract<StoreOpening, { kind: "choice" }>;
    return {
      ask: () => environment.choose(opening),
      windows: [[...(restorable ? [restore] : []), cancel(), empty]],
      texts: [getString("tracker-store-choice-empty-warning")],
      answers: [
        ...(restorable ? [[[restore], "restore"] as [string[], string]] : []),
        [[cancel()], "cancel"],
        [[empty], "empty"],
      ],
      cancel: "cancel",
    };
  };

  const importing = (
    question: ImportQuestion,
    { again }: { again: boolean },
  ): Question => {
    const retry = getString("tracker-store-import-retry");
    const without = getString("tracker-store-import-without");
    return {
      ask: () => environment.chooseImport!(question),
      windows: [
        [...(again ? [retry] : []), cancel(), without],
        [without, cancel()],
      ],
      texts: [
        getString(
          again
            ? "tracker-store-import-question"
            : "tracker-store-import-question-no-retry",
        ),
        getString("tracker-store-import-confirm"),
      ],
      answers: [
        ...(again ? [[[retry], "retry"] as [string[], string]] : []),
        [[cancel()], "cancel"],
        [[without, without], "without"],
        [[without, cancel()], "cancel"],
      ],
      cancel: "cancel",
    };
  };

  /** Every form: three answers, two of them, and two without a first one. */
  const QUESTIONS: [name: string, question: () => Question][] = [
    [
      "a damaged store that can be restored",
      () => recovery(true), // three
    ],
    [
      "a damaged store that cannot be restored",
      () => recovery(false), // two without a first one
    ],
    [
      "an import that failed, and its second question",
      () => {
        const error = new Error("The file is damaged");
        return importing({ kind: "unreadable", error }, { again: true });
      }, // three, then two
    ],
    [
      "an import that only the old version can end, and its second question",
      () => {
        const reason = "recovery-pending";
        const error = new LegacyStateError(reason, "Refused");
        return importing({ kind: "refused", reason, error }, { again: false });
      }, // two without a first one, then two
    ],
    [
      "the notice after the update",
      () => {
        const later = getString("tracker-sync-notice-later");
        const settings = getString("tracker-sync-notice-settings");
        const never = getString("tracker-sync-notice-never");
        const notice = productionSyncNotice(
          async () => null,
          () => {},
        );
        return {
          ask: () => notice.ask(),
          windows: [[settings, later, never]],
          texts: [getString("tracker-sync-notice")],
          answers: [
            [[settings], "settings"],
            [[later], "later"],
            [[never], "never"],
          ],
          cancel: "later",
        };
      }, // three
    ],
    [
      // The page keeps its function to itself, and a page of a test has no window that
      // Zotero could open another one for: the question as the page asks it.
      "the link of another account",
      () => {
        const link = getString("store-sync-link-other-confirm");
        const window = Zotero.getMainWindow();
        return {
          ask: () => askUser("Link?", [link, cancel()], window) === 0,
          windows: [[link, cancel()]],
          texts: ["Link?"],
          answers: [
            [[link], true],
            [[cancel()], false],
          ],
          cancel: false,
        };
      }, // two
    ],
  ];

  /** Asks, answers so, and says what the caller got. */
  async function answered(
    { ask, windows, texts }: Question,
    acts: Act[],
  ): Promise<unknown> {
    const what = acts
      .map((act) => ("press" in act ? `"${act.press}"` : act.way))
      .join(", then ");
    const user = new User([...acts]);
    try {
      const got = await ask();
      const sorted = (all: string[][]) => all.map((one) => [...one].sort());
      assert.deepEqual(
        sorted(user.saw),
        sorted(windows.slice(0, acts.length)),
        `the buttons that the user sees, for ${what}`,
      );
      assert.isTrue(
        user.read.every((text, n) => text.includes(texts[n])),
        `the question itself, for ${what}: ${JSON.stringify(user.read)}`,
      );
      assert.isEmpty(user.problems, what);
      return got;
    } finally {
      user.end();
    }
  }

  for (const [name, question] of QUESTIONS) {
    // Faults: a window without its buttons, or with a button that is not offered; a
    // button whose answer is that of another one.
    it(`${name}: shows the offered buttons, and each gives its answer`, async function () {
      const asked = question();
      for (const [pressed, gets] of asked.answers) {
        const acts = pressed.map((press) => ({ press }));
        assert.equal(
          await answered(asked, acts),
          gets,
          pressed.join(", then "),
        );
      }
    });

    // Fault: a key, or a window that is closed, that gives something up for good.
    it(`${name}: Enter, Escape and closing the window mean Cancel`, async function () {
      const asked = question();
      for (const n of asked.windows.keys()) {
        const longer = asked.answers.find(([pressed]) => pressed.length > n)!;
        const first = longer[0].slice(0, n).map((press) => ({ press }));
        for (const way of NO_BUTTON)
          assert.equal(
            await answered(asked, [...first, { way }]),
            asked.cancel,
            `${way} in window ${n + 1}`,
          );
      }
    });
  }
});

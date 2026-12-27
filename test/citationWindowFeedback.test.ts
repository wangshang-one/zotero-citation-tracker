import { assert } from "chai";
import {
  reportCitationWindowError,
  reportCitationWindowNotice,
} from "../src/modules/citationWindowFeedback";
import {
  PANE_FOOTER_MESSAGE_LIMIT,
  PaneFooter,
} from "../src/modules/paneFooter";
import { getString } from "../src/utils/locale";
import { pluginInstance } from "./pluginInstance";

/**
 * Feedback is only written to a document backed by a live view. A detached
 * document has no `defaultView`, and the native document object cannot be
 * redefined from the plugin sandbox, so the fixture delegates real DOM work to
 * a detached document and supplies the view separately. The fixture mounts a
 * pane with a footer and one card, the way every plugin window does.
 */
function fixture(closed = false) {
  const real =
    Zotero.getMainWindow().document.implementation.createHTMLDocument(
      "feedback fixture",
    );
  const document = {
    get defaultView() {
      return { closed };
    },
    get documentElement() {
      return real.documentElement;
    },
    getElementById: (id: string) => real.getElementById(id),
    querySelector: (selector: string) => real.querySelector(selector),
    createElementNS: (namespace: string, tag: string) =>
      real.createElementNS(namespace, tag),
  } as unknown as Document;
  const pane = real.createElement("section");
  pane.setAttribute("data-feedback-scope", "detail");
  real.documentElement!.append(pane);
  const card = real.createElement("article");
  card.className = "cc-card";
  const title = real.createElement("h3");
  title.textContent = "A citing work";
  const cardAction = real.createElement("button");
  card.append(title, cardAction);
  pane.append(card);
  const footer = new PaneFooter(document, { scope: pane });
  pane.append(footer.element);
  return { document, footer, card, cardAction };
}

function messages(footer: PaneFooter): HTMLElement[] {
  return [...footer.element.querySelectorAll<HTMLElement>(".cc-pane-message")];
}

function textOf(row: HTMLElement): string {
  return row.querySelector("span")?.textContent ?? "";
}

describe("citation window feedback channels", function () {
  // The dismiss and Show labels are localized, and `getString` reads the
  // plugin instance through the sandbox global, which the runner lacks.
  const globals = globalThis as typeof globalThis & { addon?: unknown };
  let previousAddon: unknown;
  let logged: unknown[];
  let originalLogError: typeof Zotero.logError;

  before(function () {
    previousAddon = globals.addon;
    globals.addon = pluginInstance();
  });

  after(function () {
    if (previousAddon === undefined) delete globals.addon;
    else globals.addon = previousAddon;
  });

  beforeEach(function () {
    logged = [];
    originalLogError = Zotero.logError;
    Zotero.logError = ((error: unknown) => {
      logged.push(error);
    }) as typeof Zotero.logError;
  });

  afterEach(function () {
    Zotero.logError = originalLogError;
  });

  it("records an actual fault in the error console and shows it in the pane footer", function () {
    const { document, footer } = fixture();
    reportCitationWindowError(document, new Error("transport failed"));

    assert.lengthOf(logged, 1);
    const rows = messages(footer);
    assert.lengthOf(rows, 1);
    assert.include(textOf(rows[0]), "transport failed");
    assert.equal(rows[0].getAttribute("role"), "alert");
    assert.isFalse(footer.element.hidden, "the footer shows while it has rows");
  });

  it("never records an expected state in the error console", function () {
    const { document, footer } = fixture();
    reportCitationWindowNotice(document, "This destination is unavailable.");

    assert.deepEqual(logged, []);
    const rows = messages(footer);
    assert.equal(textOf(rows[0]), "This destination is unavailable.");
    assert.equal(rows[0].getAttribute("role"), "status");
  });

  it("keeps the newest messages up to the footer's cap, oldest dropped first", function () {
    const { document, footer } = fixture();
    for (let index = 1; index <= PANE_FOOTER_MESSAGE_LIMIT + 1; index++)
      reportCitationWindowNotice(document, `message ${index}`);

    assert.deepEqual(
      messages(footer).map(textOf),
      Array.from(
        { length: PANE_FOOTER_MESSAGE_LIMIT },
        (_, index) => `message ${index + 2}`,
      ),
    );
    assert.lengthOf(
      messages(footer)[0].querySelectorAll("button"),
      1,
      "one dismiss control per plain message",
    );
  });

  it("changes a hidden filter only through its explicit notice action", function () {
    const { document, footer } = fixture();
    let changes = 0;
    reportCitationWindowNotice(document, "Hidden by Unread", {
      label: "Show All",
      run: () => {
        changes++;
      },
    });
    assert.equal(changes, 0);
    const [action] = messages(footer)[0].querySelectorAll("button");
    assert.equal(action.textContent, "Show All");
    action.click();
    assert.equal(changes, 1);
    assert.lengthOf(messages(footer), 0, "the acted-on message is removed");
    assert.isTrue(footer.element.hidden, "an empty footer hides");
  });

  it("names a card's work and offers to show the card when the anchor sits in it", function () {
    const { document, footer, cardAction } = fixture();
    // A page that the work does not have, greyed before it.
    const greyed = cardAction.cloneNode() as HTMLButtonElement;
    greyed.disabled = true;
    cardAction.before(greyed);
    let focused = 0;
    cardAction.focus = () => void focused++;
    reportCitationWindowError(
      { document, anchor: cardAction },
      new Error("import failed"),
    );

    const [row] = messages(footer);
    assert.equal(textOf(row), "A citing work — import failed");
    const [show] = row.querySelectorAll("button");
    assert.equal(show.textContent, getString("center-message-show"));
    show.click();
    assert.lengthOf(messages(footer), 0);
    assert.equal(focused, 1, "the first button that can be used");
  });

  // Fault: the focus stays in the footer, whose message goes.
  it("shows the card itself where all of its buttons are greyed", function () {
    const { document, footer, card, cardAction } = fixture();
    (cardAction as HTMLButtonElement).disabled = true;
    assert.equal(card.tabIndex, -1);
    assert.isFalse(card.hasAttribute("tabindex"));
    let focused = 0;
    card.focus = () => void focused++;
    reportCitationWindowNotice({ document, anchor: cardAction }, "greyed");
    messages(footer)[0].querySelector("button")!.click();
    assert.equal(focused, 1);
    assert.equal(card.getAttribute("tabindex"), "-1", "it can take the focus");
  });

  it("writes nothing to a closed view or a document without a footer", function () {
    const closed = fixture(true);
    reportCitationWindowNotice(closed.document, "late");
    assert.lengthOf(messages(closed.footer), 0);

    const bare =
      Zotero.getMainWindow().document.implementation.createHTMLDocument("bare");
    const document = {
      get defaultView() {
        return { closed: false };
      },
      get documentElement() {
        return bare.documentElement;
      },
      querySelector: (selector: string) => bare.querySelector(selector),
    } as unknown as Document;
    reportCitationWindowError(document, new Error("no footer"));
    assert.lengthOf(logged, 1, "the fault is still in the error console");
    assert.lengthOf(bare.documentElement!.children, 2, "nothing was added");
  });
});

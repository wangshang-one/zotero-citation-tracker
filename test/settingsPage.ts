/**
 * The settings page for a test: the page's own XHTML in the main window, where Zotero's
 * controls work, and a window of its own that only the test closes. No window opens and
 * no question reaches the screen. The texts are those of the plugin beside the test.
 * And what else such a test needs around the page: the preferences, a watch for secrets,
 * and the service that gives a session.
 */
import { assert } from "chai";
import { config } from "../package.json";
import type { FluentMessageId } from "../typings/i10n";
import type {
  SyncSettingsFailure,
  SyncSettingsMessage,
} from "../src/modules/trackerStore/settingsContract";
import { getString, joinSentences } from "../src/utils/locale";
import { pluginInstance } from "./pluginInstance";

/** The text of a message, as the page shows it. */
export const textOf = ({ id, args }: SyncSettingsMessage): string =>
  getString(id as FluentMessageId, { args });

const FIELDS = {
  url: "supabase-project-url",
  key: "supabase-publishable-key",
  email: "supabase-email",
  password: "supabase-password",
} as const;
type Fields = Record<keyof typeof FIELDS, string>;

const NAMES = {
  action: "store-sync-action",
  now: "store-sync-now",
  again: "store-sync-again",
  copySql: "store-sync-copy-sql",
  signOut: "supabase-sign-out",
} as const;
export type Button = keyof typeof NAMES;

/** The page and its window for the code that registers itself on it. */
export class SettingsPage {
  private readonly events: EventTarget;
  private readonly undo: (() => void)[] = [];
  private closed = false;

  private constructor(private readonly host: Element) {
    this.events = new (
      host.ownerDocument!.defaultView as Window & typeof globalThis
    ).EventTarget();
  }

  static async open(register: (window: Window) => void): Promise<SettingsPage> {
    const main = Zotero.getMainWindow() as unknown as Window & {
      MozXULElement: { parseXULToFragment(text: string): DocumentFragment };
    };
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile) as nsIFile;
    const text = await IOUtils.readUTF8(
      PathUtils.join(
        profile.parent!.parent!.path,
        ...["build", "addon", "content", "preferences.xhtml"],
      ),
    );
    const host = main.document.createXULElement("vbox") as unknown as Element;
    const page = new SettingsPage(host);
    page.withPlugin();
    const fragment = main.MozXULElement.parseXULToFragment(text);
    // It would register the plugin's own controller, and style Zotero's window.
    for (const own of fragment.querySelectorAll("[onload]"))
      own.removeAttribute("onload");
    for (const style of fragment.querySelectorAll("style, linkset"))
      style.remove();
    host.append(fragment);
    main.document.documentElement!.append(host);
    try {
      register(page.window);
    } catch (error) {
      page.close();
      throw error;
    }
    return page;
  }

  /** `getString` of the test's bundle reads the messages of the plugin. */
  private withPlugin(): void {
    const globals = globalThis as unknown as Record<string, unknown>;
    const { addon, ztoolkit } = globals;
    const instance = pluginInstance()!;
    Object.assign(globals, {
      addon: instance,
      ztoolkit: instance.data.ztoolkit,
    });
    this.undo.push(() => Object.assign(globals, { addon, ztoolkit }));
  }

  /** Zotero's window, except that it ends when the test says so. */
  private get window(): Window {
    const { events } = this;
    const own: Record<PropertyKey, unknown> = {
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
    };
    return new Proxy(this.host.ownerDocument!.defaultView as Window, {
      get: (target, name) => {
        if (name === "closed") return this.closed;
        if (name in own) return own[name];
        const value: unknown = Reflect.get(target, name, target);
        // Its methods want the window itself; its classes stay as they are.
        return typeof value === "function" && !value.prototype
          ? value.bind(target)
          : value;
      },
    });
  }

  /** The user closes the settings. What the page has begun goes on. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    const { Event } = this.host.ownerDocument!.defaultView as Window &
      typeof globalThis;
    this.events.dispatchEvent(new Event("unload"));
    this.host.remove();
  }

  /** The user comes back to the page from another one of the settings: what Zotero's
   * preferences.js sends to the element of the page, and to nothing around it. */
  showAgain(): void {
    const { Event } = this.host.ownerDocument!.defaultView as Window &
      typeof globalThis;
    this.host
      .querySelector(`.${config.addonRef}-preferences`)!
      .dispatchEvent(new Event("showing"));
  }

  /** At the end of a case, when nothing of the page is under way any more. */
  leave(): void {
    this.close();
    for (const undo of this.undo.splice(0).reverse()) undo();
  }

  has(name: string): boolean {
    return !!this.host.querySelector(`#${config.addonRef}-${name}`);
  }

  element<T extends Element = HTMLElement>(name: string): T {
    const element = this.host.querySelector<T>(`#${config.addonRef}-${name}`);
    if (!element) throw new Error(`The page has no ${name}`);
    return element;
  }

  /** Neither it nor anything around it is hidden. */
  visible(name: string): boolean {
    for (
      let one: Element | null = this.element(name);
      one && one !== this.host;
      one = one.parentElement
    )
      if ((one as HTMLElement).hidden || one.hasAttribute("hidden"))
        return false;
    return true;
  }

  get line(): string {
    assert.isTrue(this.visible("store-sync-status"), "the line is shown");
    return this.element("store-sync-status").textContent?.trim() ?? "";
  }

  assertLine(message: SyncSettingsMessage, what?: string): void {
    assert.equal(this.line, textOf(message), what);
  }

  /** The line gives this reason of a refused act; `link` when that act was to link. It
   * says how to change the fields only where the user has to and cannot. */
  assertRefused(
    reason: SyncSettingsFailure,
    act: "link" | "no link",
    what?: string,
  ): void {
    const asks = ["sign-in", "address", "no-answer"].includes(reason);
    const line = [textOf({ id: `store-sync-failure-${reason}` })];
    if (asks && this.locked)
      line.push(getString("store-sync-failure-fields-locked"));
    if (act === "link") line.push(getString("store-sync-failure-not-linked"));
    assert.equal(this.line, joinSentences(line), what);
  }

  /** The page says that the setup SQL is copied, beside what the SQL needs. */
  get copied(): boolean {
    if (!this.visible("store-sync-copy-sql-note")) return false;
    const text = this.element("store-sync-copy-sql-note").textContent ?? "";
    const says = (id: string) =>
      text.includes(getString(id as FluentMessageId));
    if (!says("store-sync-copy-sql-copied")) return false;
    assert.isTrue(says("store-sync-copy-sql-note"), "what the SQL needs");
    return true;
  }

  /** The sign beside the line, that of the rail. */
  get sign(): string | undefined {
    assert.isTrue(this.visible("store-sync-status"), "the line is shown");
    return this.element("store-sync-status").dataset.sync;
  }

  /** What linking means, as it stands beside the button; empty when it does not. */
  get merge(): string {
    if (!this.visible("store-sync-merge")) return "";
    return this.element("store-sync-merge").textContent?.trim() ?? "";
  }

  /** All that the page says. */
  get text(): string {
    return this.host.textContent ?? "";
  }

  button(name: Button): "hidden" | "shown" | "disabled" {
    if (!this.visible(NAMES[name])) return "hidden";
    const { disabled } = this.element<HTMLButtonElement>(NAMES[name]);
    return disabled ? "disabled" : "shown";
  }

  /** The names of the buttons that can be clicked. */
  get offered(): Button[] {
    return (Object.keys(NAMES) as Button[]).filter(
      (name) => this.button(name) === "shown",
    );
  }

  /** The main button by what it does: the contract gives each act a label. */
  get action(): string | null {
    if (this.button("action") !== "shown") return null;
    const label = this.element(NAMES.action).getAttribute("label");
    const acts = ["sign-in-and-link", "sign-in", "link", "link-other"];
    return (
      acts.find(
        (act) =>
          getString(`store-sync-action-${act}` as FluentMessageId, "label") ===
          label,
      ) ?? `the unknown label "${label}"`
    );
  }

  /** The user's click. It must be possible. */
  click(name: Button): void {
    assert.equal(this.button(name), "shown", `${name} can be clicked`);
    this.command(this.element(NAMES[name]));
  }

  private command(element: Element): void {
    const { Event } = this.host.ownerDocument!.defaultView as Window &
      typeof globalThis;
    element.dispatchEvent(new Event("command", { bubbles: true }));
  }

  /** The choice manual or automatic. */
  get mode(): string {
    return this.element<XULRadioGroupElement>("sync-mode").value;
  }

  chooseMode(mode: "manual" | "automatic"): void {
    assert.isTrue(this.visible("sync-mode"), "the choice is shown");
    const group = this.element<XULRadioGroupElement>("sync-mode");
    assert.isNotOk(group.disabled, "the choice is possible");
    group.value = mode;
    this.command(group);
  }

  fill(fields: Partial<Fields>): void {
    const { Event } = this.host.ownerDocument!.defaultView as Window &
      typeof globalThis;
    for (const [name, value] of Object.entries(fields)) {
      const id = FIELDS[name as keyof Fields];
      assert.isTrue(this.visible(id), `the field ${name} is shown`);
      const input = this.element<HTMLInputElement>(id);
      assert.isFalse(input.disabled, `the field ${name} can be changed`);
      input.value = value;
      for (const type of ["input", "change"])
        input.dispatchEvent(new Event(type, { bubbles: true }));
    }
  }

  /** The user can change none of the four fields, or each of them. */
  get locked(): boolean {
    const locked = Object.values(FIELDS).filter(
      (id) => this.element<HTMLInputElement>(id).disabled,
    );
    assert.include([0, 4], locked.length, `only these are locked: ${locked}`);
    return locked.length === 4;
  }

  /** The account that the fields name. */
  get fields(): Omit<Fields, "password"> {
    const value = (name: keyof Fields) =>
      this.element<HTMLInputElement>(FIELDS[name]).value;
    return { url: value("url"), key: value("key"), email: value("email") };
  }

  get password(): string {
    return this.element<HTMLInputElement>(FIELDS.password).value;
  }
}

/**
 * What Supabase's auth service says when it gives no token. Not recorded: read on
 * 2026-12-25 in the source of the service (supabase/auth, internal/tokens/service.go and
 * internal/api/token.go), because no project can be made to give each of them here.
 */
const REFUSALS = {
  refresh_token_not_found: "Invalid Refresh Token: Refresh Token Not Found",
  refresh_token_already_used: "Invalid Refresh Token: Already Used",
  session_expired: "Invalid Refresh Token: Session Expired",
  invalid_credentials: "Invalid login credentials",
};
export interface AuthAnswer {
  status: number;
  body: object;
}
export const refusal = (code: keyof typeof REFUSALS): AuthAnswer => ({
  status: 400,
  body: { code: 400, error_code: code, msg: REFUSALS[code] },
});
/** The three with which a saved session is over. */
export const OVER = [
  "refresh_token_not_found",
  "refresh_token_already_used",
  "session_expired",
] as const;

/** The auth service of a project on an address of this computer, so that the plugin gets
 * each answer from Zotero as it gets a real one. */
export class AuthService {
  private readonly server = Cc[
    "@mozilla.org/network/server-socket;1"
  ].createInstance(Ci.nsIServerSocket);

  /** `answer` gets what the plugin has sent. */
  constructor(
    answer: (sent: Record<string, string>) => AuthAnswer | Promise<AuthAnswer>,
  ) {
    this.server.init(-1, true, -1);
    this.server.asyncListen({
      onSocketAccepted: (_socket, transport) => {
        const input = transport.openInputStream(0, 0, 0).QueryInterface!(
          Ci.nsIAsyncInputStream,
        );
        const output = transport.openOutputStream(0, 0, 0);
        const reader = Cc[
          "@mozilla.org/scriptableinputstream;1"
        ].createInstance(Ci.nsIScriptableInputStream);
        reader.init(input);
        let text = "";
        const reply = async (sent: string) => {
          const { status, body } = await answer(
            JSON.parse(sent) as Record<string, string>,
          );
          const json = JSON.stringify(body);
          const whole =
            `HTTP/1.1 ${status} Answer\r\nContent-Type: application/json\r\n` +
            `Content-Length: ${json.length}\r\nConnection: close\r\n\r\n${json}`;
          output.write(whole, whole.length);
          output.close();
        };
        const more = () =>
          input.asyncWait(
            {
              onInputStreamReady: () => {
                try {
                  text += reader.read(input.available());
                } catch {
                  return; // The plugin has gone.
                }
                const [head, body = ""] = text.split("\r\n\r\n");
                const length = /content-length: *(\d+)/i.exec(head);
                // An answer before the end of the request resets the connection.
                if (length && body.length >= Number(length[1]))
                  void reply(body).catch((error: unknown) => {
                    Zotero.logError(error as Error);
                    output.close();
                  });
                else more();
              },
            },
            0,
            0,
            Services.tm.currentThread,
          );
        more();
      },
      onStopListening: () => undefined,
    });
  }

  /** Where a request to this address of the project goes. */
  address(url: string): string {
    const { pathname, search } = new URL(url);
    return `http://127.0.0.1:${this.server.port}${pathname}${search}`;
  }

  close(): void {
    this.server.close();
  }
}

/** Keeps the preferences of a case, and gives them back. */
export class KeptPrefs {
  private readonly before = new Map<string, unknown>();

  constructor(values: Record<string, string | boolean>) {
    for (const [name, value] of Object.entries(values)) this.set(name, value);
  }

  get = (name: string): unknown =>
    Zotero.Prefs.get(`${config.prefsPrefix}.${name}`, true);

  set(name: string, value: string | boolean): void {
    const key = `${config.prefsPrefix}.${name}`;
    if (!this.before.has(name))
      this.before.set(
        name,
        Services.prefs.prefHasUserValue(key) ? this.get(name) : undefined,
      );
    Zotero.Prefs.set(key, value, true);
  }

  restore(): void {
    for (const [name, value] of this.before) {
      const key = `${config.prefsPrefix}.${name}`;
      if (value === undefined) Zotero.Prefs.clear(key, true);
      else Zotero.Prefs.set(key, value as string, true);
    }
  }
}

/** A window opens in the size of the one closed last. A case that goes by the size of its
 * window forgets that of the case before. */
export const forgetWindowSize = (): void =>
  Zotero.Prefs.clear(`${config.prefsPrefix}.centerWindowLast`, true);

/** Everything written to the log and the console, and every preference, from now on:
 * where a password must not be. */
export function watchForSecrets(): {
  holds(secret: string): string[];
  /** The lines of the error console (`Zotero.logError`) from now on, without those of the
   * debug log: `holds` also finds these, the preferences, and what the console had
   * before. Each call gives the ones since the last. */
  errors(): string[];
  end(): void;
} {
  const written: string[] = [];
  let reported: string[] = [];
  const { debug, logError } = Zotero;
  const text = (value: unknown) =>
    value instanceof Error
      ? `${value.message} ${value.stack} ${JSON.stringify(value)}`
      : typeof value === "string"
        ? value
        : (JSON.stringify(value) ?? "");
  Zotero.debug = ((...values: Parameters<typeof debug>) => {
    written.push(values.map(text).join(" "));
    return Reflect.apply(debug, Zotero, values) as void;
  }) as typeof debug;
  Zotero.logError = ((...values: Parameters<typeof logError>) => {
    const line = values.map(text).join(" ");
    written.push(line);
    reported.push(line);
    return Reflect.apply(logError, Zotero, values) as void;
  }) as typeof logError;
  return {
    holds(secret) {
      const branch = Services.prefs.getBranch("");
      const prefs = branch
        .getChildList(config.prefsPrefix)
        .filter(
          (name) =>
            branch.getPrefType(name) === branch.PREF_STRING &&
            branch.getStringPref(name).includes(secret),
        );
      const messages = [
        ...written,
        ...Services.console.getMessageArray().map(({ message }) => message),
      ].filter((message) => message?.includes(secret));
      return [...prefs, ...messages];
    },
    errors() {
      const since = reported;
      reported = [];
      return since.flatMap((text) => text.split("\n"));
    },
    end() {
      Object.assign(Zotero, { debug, logError });
    },
  };
}

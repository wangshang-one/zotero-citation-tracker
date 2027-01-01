/**
 * The settings of the synchronization of the tracker store (trackerStore/settingsContract.ts):
 * the page around `syncSettingsView`. `preferenceScript.ts` loads it behind the build
 * switch.
 */
import { config } from "../../package.json";
import type { FluentMessageId } from "../../typings/i10n";
import { getString, joinSentences } from "../utils/locale";
import { getPref, setPref } from "../utils/prefs";
import { untilSettingsClose } from "./preferencePaneLife";
import { SavedLoginError } from "./loginStore";
import * as supabaseRuntime from "./supabaseRuntime";
import { SupabaseSyncError } from "./supabaseSyncTypes";
import type { ObjectPath, StoreAccount } from "./trackerStore/contract";
import { askUser } from "./trackerStore/question";
import { trackerRuntime, trackerSync } from "./trackerStore/runtime";
import type {
  SignedInUser,
  SyncSettingsAction,
  SyncSettingsButton,
  SyncSettingsFailure,
  SyncSettingsState,
  TrackerSyncControllerOptions,
} from "./trackerStore/settingsContract";
import type { SyncStatus } from "./trackerStore/syncContract";
import {
  messageSyncState,
  syncSettingsView,
} from "./trackerStore/syncSettings";

const NO_CLIENT: SyncStatus = {
  linked: null,
  running: false,
  problem: null,
  differs: false,
  conflicts: [],
  pending: false,
  lastSuccess: null,
  ended: 0,
};

const isRefusedSignIn = (error: unknown) =>
  error instanceof SupabaseSyncError &&
  (error.kind === "authentication" || error.kind === "authorization");

function failureOf(error: unknown): SyncSettingsFailure {
  if (error instanceof supabaseRuntime.HostedSyncSettingsLockedError)
    return "settings-locked";
  if (error instanceof SavedLoginError) return `login-${error.reason}`;
  const { databaseCode, kind, problem } = (error ?? {}) as Partial<
    SupabaseSyncError & { problem: unknown }
  >;
  if (databaseCode === "PGRST202" || databaseCode === "PGRST205")
    return "no-functions";
  if (isRefusedSignIn(error) || problem === "signed-out") return "sign-in";
  if (kind === "configuration") return "address";
  return kind === "network" || kind === "server" ? "no-answer" : "other";
}

/** The e-mail of the linked account, when the page has seen this user signed in. */
function emailOf(linked: StoreAccount): string {
  try {
    const user = JSON.parse(getPref("trackerSyncAccount")) as SignedInUser;
    return user.id === linked.id && typeof user.email === "string"
      ? user.email
      : "";
  } catch {
    return "";
  }
}

function titleOf(path: ObjectPath): string {
  const [library, key] = path.split("/items/");
  const { libraryID } = Zotero.URI.getPathLibrary(library) || {};
  const item =
    libraryID !== undefined && Zotero.Items.getByLibraryAndKey(libraryID, key);
  return (item && item.getDisplayTitle()) || path;
}

export function registerPreferenceTrackerSyncController(
  window: Window,
  options: TrackerSyncControllerOptions,
): void {
  const doc = window.document;
  const part = <T extends Element = HTMLElement>(name: string) =>
    doc.getElementById(`${config.addonRef}-${name}`) as unknown as T;
  if (!part("store-sync")) return;
  const button = (name: string) => part<XULButtonElement>(name);
  const fields = {
    url: part<HTMLInputElement>("supabase-project-url"),
    key: part<HTMLInputElement>("supabase-publishable-key"),
    email: part<HTMLInputElement>("supabase-email"),
    password: part<HTMLInputElement>("supabase-password"),
  };
  const mode = part<XULRadioGroupElement>("sync-mode");
  const tracker = options.sync();

  let status = tracker?.sync.status ?? NO_CLIENT;
  let linked: SyncSettingsState["linked"] = "unknown";
  let session: SyncSettingsState["session"] = "restoring";
  let acting = false;
  let failure: SyncSettingsFailure | null = null;
  let failedLink = false;
  /** The setup SQL is on the clipboard, and nothing has been done since. */
  let copied = false;
  let action: SyncSettingsAction | null = null;
  let closed = false;

  function fillFields(): void {
    fields.url.value = getPref("supabaseProjectUrl");
    fields.key.value = getPref("supabasePublishableKey");
    fields.email.value = getPref("supabaseEmail");
  }

  function currentState(): SyncSettingsState {
    // Always asked anew: a refused session ends without a word.
    const signedIn = options.session.hostedSyncUser();
    if (signedIn && session === "unreachable") session = "ready";
    let linkedEmail = "";
    if (linked && typeof linked === "object") {
      if (signedIn?.id === linked.id) {
        const { id, email } = signedIn;
        if (emailOf(linked) !== email)
          setPref("trackerSyncAccount", JSON.stringify({ id, email }));
      }
      linkedEmail = emailOf(linked);
    }
    return {
      client: tracker !== undefined,
      linked,
      signedIn,
      session,
      automatic: getPref("syncMode") === "automatic",
      status,
      linkedEmail,
      acting,
      failure,
      failedLink,
    };
  }

  function show(name: string, state: SyncSettingsButton): void {
    button(name).hidden = state === "hidden";
    button(name).disabled = state !== "shown";
  }

  function render(): void {
    if (closed) return;
    const state = currentState();
    const { signedIn } = state;
    if (signedIn) {
      fillFields();
      // Nobody could take it out of the locked field.
      fields.password.value = "";
    }
    const view = syncSettingsView(state);

    const locked = !!signedIn || acting || session === "restoring";
    for (const field of Object.values(fields)) field.disabled = locked;
    fields.password.placeholder = signedIn
      ? getString("pref-supabase-password-session-active")
      : "";
    mode.value = state.automatic ? "automatic" : "manual";

    const { id, args } = view.message;
    const line = [getString(id as FluentMessageId, { args })];
    if (view.fieldsLocked)
      line.push(getString("store-sync-failure-fields-locked"));
    if (view.notLinked) line.push(getString("store-sync-failure-not-linked"));
    if (options.session.hostedSyncPreviousLoginLeft())
      line.push(getString("store-sync-warning-previous-login-left"));
    const says = part("store-sync-status");
    says.textContent = joinSentences(line);
    const sync = messageSyncState(id);
    // The choice above says Manual already.
    if (sync && sync !== "manual") says.dataset.sync = sync;
    else delete says.dataset.sync;
    ({ action } = view);
    show("store-sync-action", action ? "shown" : "hidden");
    const label = action
      ? getString(`store-sync-action-${action}`, "label")
      : "";
    if (action) button("store-sync-action").setAttribute("label", label);
    const merge = part("store-sync-merge");
    merge.hidden = !view.merge;
    merge.textContent = view.merge
      ? getString(view.merge, { args: { button: label } })
      : "";
    show("store-sync-now", view.syncNow);
    show("store-sync-again", view.again);
    show("store-sync-copy-sql", view.copySql);
    const note = part("store-sync-copy-sql-note");
    note.hidden = view.copySql === "hidden";
    note.textContent = joinSentences([
      ...(copied ? [getString("store-sync-copy-sql-copied")] : []),
      getString("store-sync-copy-sql-note"),
    ]);
    show("supabase-sign-out", view.signOut);
    // Only then is there a library whose papers stay on this computer.
    part("store-sync-no-account").hidden = !!Zotero.Users.getCurrentUserID();

    const list = part("store-sync-conflicts");
    list.hidden = part("store-sync-conflicts-note").hidden =
      !view.conflicts.length;
    list.replaceChildren(
      ...view.conflicts.map((path) => {
        const paper = doc.createElementNS("http://www.w3.org/1999/xhtml", "li");
        paper.textContent = titleOf(path);
        return paper;
      }),
    );
  }

  let reading = 0;
  /** Asks the store whom it is linked to; the last question counts. */
  async function readAccount(): Promise<typeof linked> {
    const turn = ++reading;
    let answer: typeof linked;
    try {
      answer = await options.account();
    } catch (error) {
      Zotero.logError(error as Error);
      answer = "failed";
    }
    if (turn === reading) linked = answer;
    return answer;
  }

  /** One act of the user, which `links` the store or not. It goes on to its end without
   * the window. */
  async function act(run: () => Promise<void>, links = false): Promise<void> {
    if (closed || acting) return;
    acting = true;
    failure = null;
    copied = false;
    render();
    let refused: SyncSettingsFailure | null = null;
    try {
      await run();
    } catch (error) {
      Zotero.logError(error as Error);
      refused =
        run === signOut &&
        error instanceof SavedLoginError &&
        error.reason === "failed"
          ? "sign-out"
          : failureOf(error);
    }
    await readAccount();
    acting = false;
    failure = refused;
    failedLink = links;
    render();
  }

  async function signIn(): Promise<void> {
    const { url, key, email, password } = fields;
    if (!email.value.trim() || !password.value)
      throw new SupabaseSyncError(
        "authentication",
        "The e-mail address or the password is missing.",
      );
    await options.session.configureAndSignInHostedSync(
      url.value,
      key.value,
      email.value,
      password.value,
    );
  }

  async function link(): Promise<void> {
    const user = options.session.hostedSyncUser();
    try {
      await tracker!.sync.link();
    } catch (error) {
      const now = await readAccount();
      if (!user || !now || typeof now !== "object" || now.id !== user.id)
        throw error;
      // The link stands. The status tells what its first cycle met.
      Zotero.logError(error as Error);
    }
  }

  async function firstLink(): Promise<void> {
    // Before the link: a Zotero that ends right after it goes on by itself.
    setPref("syncMode", "automatic");
    await link();
  }

  const synchronize = () => tracker!.schedule.syncNow();

  function linkOther(): void {
    const { signedIn, linkedEmail } = currentState();
    if (!signedIn) return;
    const { email } = signedIn;
    const text =
      linkedEmail && linkedEmail !== email
        ? getString("store-sync-link-other", {
            args: { email, linked: linkedEmail },
          })
        : getString("store-sync-link-other-unknown", { args: { email } });
    if (options.confirm(text)) void act(link, true);
  }

  const acts: Record<SyncSettingsAction, () => void> = {
    "sign-in-and-link": () =>
      void act(async () => {
        await signIn();
        await firstLink();
      }, true),
    // The store is linked already, and a sign-in never links it.
    "sign-in": () =>
      void act(async () => {
        await signIn();
        await synchronize();
      }),
    link: () => void act(firstLink, true),
    "link-other": linkOther,
  };

  async function copySetup(): Promise<void> {
    try {
      options.copy(await options.setupSql());
      copied = true;
      // Any other reason names the steps that the user is following.
      if (failure === "other") failure = null;
    } catch (error) {
      Zotero.logError(error as Error);
      copied = false;
      failure = "other";
      failedLink = false;
    }
    render();
  }

  const signOut = () => {
    session = "ready";
    return options.session.signOutHostedSync();
  };
  const onClick = (name: string, listener: () => void) =>
    button(name).addEventListener("command", listener);
  onClick("store-sync-action", () => action && acts[action]());
  onClick("store-sync-now", () => void act(synchronize));
  onClick("store-sync-again", () => void act(link));
  onClick("store-sync-copy-sql", () => void copySetup());
  onClick("supabase-sign-out", () => void act(signOut));
  mode.addEventListener("command", () => {
    setPref("syncMode", mode.value === "automatic" ? "automatic" : "manual");
    render();
  });

  const onStatus = (next: SyncStatus) => {
    const before = status;
    status = next;
    if (next.ended !== before.ended) {
      if (!next.problem) failure = null;
      // The project has answered, and no session is left to be restored.
      if (next.problem === "signed-out" && session === "unreachable")
        session = "ready";
    }
    if (next.linked !== before.linked) void readAccount().then(render);
    render();
  };
  const endings = [
    tracker?.sync.subscribe(onStatus),
    options.session.subscribeHostedSyncSessionState(render),
  ];
  const observer = Zotero.Prefs.registerObserver(
    `${config.prefsPrefix}.syncMode`,
    render,
    true,
  );
  untilSettingsClose(window, () => {
    closed = true;
    for (const end of endings) end?.();
    Zotero.Prefs.unregisterObserver(observer);
  });

  async function restore(): Promise<void> {
    try {
      await tracker?.restoreSession();
      session = "ready";
    } catch (error) {
      Zotero.logError(error as Error);
      if (error instanceof SavedLoginError) {
        failure = error.writing ? "sign-out" : failureOf(error);
        session = "ready";
      } else session = isRefusedSignIn(error) ? "ready" : "unreachable";
    }
    render();
  }

  part("store-sync").hidden = false;
  // Zotero sends it to the element of the page alone, whenever the user comes to it.
  doc
    .querySelector(`.${config.addonRef}-preferences`)
    ?.addEventListener("showing", render);
  fillFields();
  render();
  void restore();
  void readAccount().then(render);
}

/** The page on the running plugin. */
export function registerTrackerSyncSettings(window: Window): void {
  registerPreferenceTrackerSyncController(window, {
    sync: trackerSync,
    account: async () => trackerRuntime()!.account(),
    session: supabaseRuntime,
    confirm: (text) =>
      askUser(
        text,
        [
          getString("store-sync-link-other-confirm"),
          getString("action-cancel"),
        ],
        window,
      ) === 0,
    setupSql: async () => {
      const file = await fetch(
        `chrome://${config.addonRef}/content/zotero_craft_sync.sql`,
      );
      return file.text();
    },
    copy: (text) => Zotero.Utilities.Internal.copyTextToClipboard(text),
  });
}

/**
 * What the settings of the synchronization show for a state (settingsContract.ts). The
 * order of the rows decides: where two apply, the first is the one that the user can do
 * something about.
 */
import type {
  SyncSettingsAction,
  SyncSettingsMessage,
  SyncSettingsState,
  SyncSettingsView,
} from "./settingsContract";

type Row = [message: SyncSettingsMessage, action?: SyncSettingsAction];

function row(state: SyncSettingsState): Row {
  const { linked, signedIn, linkedEmail, status } = state;
  if (!state.client || status.problem === "store" || linked === "failed")
    return [{ id: "store-sync-stopped" }];
  if (state.acting || state.session === "restoring" || linked === "unknown")
    return [{ id: "store-sync-working" }];
  const unreachable = state.session === "unreachable";
  if (!signedIn)
    return linked
      ? [
          {
            id: unreachable
              ? "store-sync-sign-in-again-unreachable"
              : "store-sync-sign-in-again",
          },
          "sign-in",
        ]
      : [
          {
            id: unreachable
              ? "store-sync-not-linked-unreachable"
              : "store-sync-not-linked",
          },
          "sign-in-and-link",
        ];
  const { email } = signedIn;
  if (!linked) return [{ id: "store-sync-signed-in", args: { email } }, "link"];
  if (signedIn.id !== linked.id)
    return [
      linkedEmail && linkedEmail !== email
        ? { id: "store-sync-other-user", args: { email, linked: linkedEmail } }
        : { id: "store-sync-other-user-unknown", args: { email } },
      "link-other",
    ];
  // A cycle that runs may end what the one before it met.
  if (status.running) return [{ id: "store-sync-running" }];
  // What the user can do about them comes before a pause that ends by itself; every
  // other problem has to be out of the way first.
  const conflicts: Row = [{ id: "store-sync-conflicts-stand" }];
  switch (status.problem) {
    case "signed-out":
    case "other-account":
      return [{ id: "store-sync-session-refused" }];
    case "other-document":
      return [{ id: "store-sync-other-document" }];
    case "no-functions":
      return [{ id: "store-sync-no-functions" }];
    case "refused-input":
    case "refused-page":
      return [{ id: "store-sync-refused" }];
    case "offline":
    case "server":
      if (state.automatic && status.conflicts.length) return conflicts;
      return [
        {
          id: state.automatic
            ? "store-sync-no-answer"
            : "store-sync-no-answer-manual",
        },
      ];
  }
  if (status.differs) return [{ id: "store-sync-differs" }];
  if (status.conflicts.length) return conflicts;
  // On manual nothing looks at the outbox before the next cycle, so the page cannot say
  // that all is up to date.
  const { automatic } = state;
  if (status.lastSuccess === null)
    return [
      { id: automatic ? "store-sync-not-yet" : "store-sync-manual-not-yet" },
    ];
  const time = new Date(status.lastSuccess).toLocaleString();
  return [
    {
      id: automatic ? "store-sync-up-to-date" : "store-sync-manual",
      args: { time },
    },
  ];
}

export function syncSettingsView(state: SyncSettingsState): SyncSettingsView {
  const { linked, signedIn, status } = state;
  const [message, action = null] = row(state);
  const stopped = message.id === "store-sync-stopped";
  const failure = stopped ? null : state.failure;
  // Nothing can be done before it is known who is signed in and what is linked.
  const shown =
    state.acting || state.session === "restoring" || linked === "unknown"
      ? "disabled"
      : "shown";
  const isLinked = linked !== null && typeof linked === "object";
  const linkedUser = isLinked && signedIn?.id === linked.id;
  const aboutFields =
    failure === "sign-in" || failure === "address" || failure === "no-answer";
  return {
    message: failure ? { id: `store-sync-failure-${failure}` } : message,
    fieldsLocked: aboutFields && signedIn !== null,
    notLinked: failure !== null && state.failedLink,
    action,
    // The first link turns automatic sync on; that of another account leaves it.
    merge:
      action === null || action === "sign-in"
        ? null
        : action === "link-other" || state.automatic
          ? "store-sync-merge"
          : "store-sync-merge-automatic",
    syncNow: !isLinked
      ? "hidden"
      : linkedUser || (!signedIn && state.session === "unreachable")
        ? shown
        : "disabled",
    again:
      linkedUser &&
      (status.problem === "other-document" ||
        status.differs ||
        status.conflicts.length > 0)
        ? shown
        : "hidden",
    copySql:
      linked === null ||
      status.problem === "no-functions" ||
      failure === "no-functions"
        ? shown
        : "hidden",
    signOut: signedIn ? shown : "disabled",
    conflicts: status.conflicts,
  };
}

/** Never propagate native messages. A login error can contain the password. */
export class SavedLoginError extends Error {
  constructor(
    readonly reason: "failed" | "unreadable" | "conflict" | "left",
    readonly writing = false,
  ) {
    super("Saved login: " + reason);
  }
}

/** A native write can report failure after changing the login. Read once
 * before deciding whether the new token is durable. Undefined is inconclusive. */
export async function saveWithReadback(
  token: string,
  save: (token: string) => Promise<void>,
  load: () => Promise<string | null>,
): Promise<
  { error: SavedLoginError; saved: string | null | undefined } | undefined
> {
  try {
    await save(token);
  } catch (error) {
    const saved = await load().catch(() => undefined);
    if (saved !== token)
      return {
        error:
          error instanceof SavedLoginError
            ? error
            : new SavedLoginError("failed", true),
        saved,
      };
  }
}

let tail = Promise.resolve();

export async function loginsSettled(): Promise<void> {
  let last;
  do {
    last = tail;
    await last;
  } while (last !== tail);
}

/** A turn includes publication in memory. Server requests stay outside. */
export function queueLogin<T>(action: () => Promise<T>): Promise<T> {
  const result = tail.then(action);
  tail = result.then(
    () => {},
    () => {},
  );
  return result;
}

// The same store operations can be part of a larger turn (startup or
// session change). In that case there must be no second wait on the queue.
export function inCurrentTurn<T>(action: () => Promise<T>): Promise<T> {
  return action();
}

type LoginManager = nsILoginManager & {
  countLoginsAsync(origin: string, form: null, realm: string): Promise<number>;
  modifyLoginAsync(old: nsILoginInfo, next: nsILoginInfo): Promise<void>;
  removeLoginAsync(login: nsILoginInfo): Promise<void>;
};

const manager = () => Services.logins as LoginManager;

async function native<T>(
  action: () => T | Promise<T>,
  writing = false,
): Promise<T> {
  try {
    return await action();
  } catch {
    throw new SavedLoginError("failed", writing);
  }
}

/** Search and count the same realm before narrowing to an account. The
 * manager omits records it cannot decrypt, including their user names. */
export async function savedLogins(
  origin: string,
  httpRealm: string,
  email?: string,
) {
  const rows: nsILoginInfo[] = await native(() =>
    manager().searchLoginsAsync({
      origin,
      httpRealm,
      formActionOrigin: null as unknown as string,
    }),
  );
  const count = await native(() =>
    manager().countLoginsAsync(origin, null, httpRealm),
  );
  const short = rows.length < count;
  const matches =
    email === undefined
      ? rows
      : rows.filter((row) => row.username.trim().toLowerCase() === email);
  return {
    differs(value: string | null): boolean {
      return matches.length
        ? matches.some((row) => row.password !== value)
        : value !== null;
    },
    value(): string | null {
      if (!matches.length && short) throw new SavedLoginError("unreadable");
      const values = new Set(matches.map((row) => row.password));
      if (values.size > 1) throw new SavedLoginError("conflict");
      return matches[0]?.password ?? null;
    },
    async save(create: () => nsILoginInfo): Promise<void> {
      const login = await native(create, true);
      // Replace first, then remove duplicates. Prefer the canonical record
      // so that changing a legacy user name cannot collide with it.
      const keep =
        matches.find((row) => row.username === login.username) ?? matches[0];
      if (!keep) {
        await native(() => manager().addLoginAsync(login), true);
        return;
      }
      if (short) login.username = keep.username;
      if (keep.password !== login.password || keep.username !== login.username)
        await native(() => manager().modifyLoginAsync(keep, login), true);
      for (const row of matches)
        if (row !== keep)
          await native(() => manager().removeLoginAsync(row), true);
    },
    async remove(): Promise<void> {
      for (const row of matches)
        await native(() => manager().removeLoginAsync(row), true);
      if (short) throw new SavedLoginError("left");
    },
  };
}

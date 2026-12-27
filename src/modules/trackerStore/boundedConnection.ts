import { StoreStoppedError } from "./contract";
import type { Connection, Parameters, Row } from "./database";

/** The check at the start: after it the user is told that another program holds the
 * file. */
export const FOREIGN_LOCK_WAIT_MS = 1500;
/** Every other wait that has a limit. It only ends one that would last for ever: a slow
 * or busy disk counts too, and an expired wait fails the opening or stops the store. */
export const ENDLESS_WAIT_MS = 15_000;

export class DatabaseLockTimeout extends Error {
  constructor() {
    super("Tracker database lock wait expired");
  }
}

export class DatabaseStatementError extends Error {
  constructor(
    message: string,
    readonly sqliteCode: number,
  ) {
    super(message);
  }
}

/** Obtain the native pending statement for operations that may wait for a
 * different connection. mozStorage can retry SQLITE_BUSY internally.
 * Cancellation must be acknowledged before a caller can roll back or close.
 */
async function executeBounded(
  native: mozIStorageAsyncConnection,
  sql: string,
  params: Parameters = [],
  wait?: number,
): Promise<Row[]> {
  const statement = native.createAsyncStatement(sql);
  try {
    if (Array.isArray(params)) {
      params.forEach((value, index) =>
        statement.bindByIndex(index, value as unknown as nsIVariant),
      );
    } else {
      for (const [name, value] of Object.entries(params))
        statement.bindByName(name, value as unknown as nsIVariant);
    }
    return await new Promise<Row[]>((resolve, reject) => {
      const rows: Row[] = [];
      let expired = false;
      let error: Error | undefined;
      const pending = statement.executeAsync({
        handleResult(result) {
          for (let row = result.getNextRow(); row; row = result.getNextRow())
            rows.push(row);
        },
        handleError(failure) {
          error = new DatabaseStatementError(
            failure.message,
            failure.result & 0xff,
          );
        },
        handleCompletion(reason) {
          clearTimeout(timer);
          if (expired) reject(new DatabaseLockTimeout());
          else if (
            reason === Ci.mozIStorageStatementCallback.REASON_FINISHED &&
            !error
          )
            resolve(rows);
          else reject(error ?? new Error("SQLite statement was canceled"));
        },
      });
      const timer =
        wait === undefined
          ? undefined
          : setTimeout(() => {
              expired = true;
              // Cancel the retry loop and interrupt a statement already in SQLite.
              // It may have finished concurrently; wait for its completion either way.
              try {
                pending.cancel();
              } catch {
                /* Completion may already be queued. */
              }
              try {
                native.interrupt();
              } catch {
                /* Cancellation is still pending. */
              }
            }, wait);
    });
  } finally {
    statement.finalize();
  }
}

export class NativeCloseError extends StoreStoppedError {}

async function closeNative(native: mozIStorageAsyncConnection): Promise<void> {
  try {
    await new Promise<void>((resolve, reject) =>
      native.asyncClose((status) => {
        if (Components.isSuccessCode(status)) resolve();
        else
          reject(Components.Exception("Tracker database close failed", status));
      }),
    );
  } catch (cause) {
    throw new NativeCloseError("Native database closure uncertain", { cause });
  }
}

export async function openInterruptible(
  path: string,
  readOnly: boolean,
): Promise<mozIStorageAsyncConnection> {
  const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(path);
  const flags =
    Ci.mozIStorageService.OPEN_NOT_EXCLUSIVE! |
    (readOnly
      ? Ci.mozIStorageService.OPEN_READONLY!
      : Ci.mozIStorageService.OPEN_DEFAULT!);
  return new Promise((resolve, reject) =>
    Services.storage.openAsyncDatabase(
      file,
      flags,
      Ci.mozIStorageService.CONNECTION_INTERRUPTIBLE!,
      (status, value) => {
        if (Components.isSuccessCode(status) && value?.QueryInterface)
          resolve(value.QueryInterface(Ci.mozIStorageAsyncConnection));
        else
          reject(Components.Exception("Tracker database open failed", status));
      },
    ),
  );
}

/** Sqlite.sys.mjs executes the bulk queries after an immediate transaction
 * reserves the actual writer connection. Outside that transaction the native
 * pending statement lets us cancel lock waits without abandoning a promise.
 */
export function guardedConnection(
  native: mozIStorageAsyncConnection,
  wrapped: Pick<Connection, "execute" | "close">,
): Connection {
  let writing = false;
  let transactionMayBeOpen = false;
  let closing: Promise<void> | undefined;
  const rollback = async () => {
    if (!transactionMayBeOpen && !native.transactionInProgress) return;
    try {
      await executeBounded(native, "ROLLBACK");
    } catch (error) {
      // A canceled BEGIN may have failed before it obtained the lock, or
      // SQLite may already have rolled back an interrupted write.
      if (!(
        error instanceof DatabaseStatementError &&
        error.sqliteCode === 1 &&
        /no transaction is active/i.test(error.message)
      ))
        throw error;
    }
    transactionMayBeOpen = false;
  };
  const begin = async (sql: string, wait: number) => {
    transactionMayBeOpen = true;
    return executeBounded(native, sql, [], wait);
  };
  return {
    async execute(sql, params, wait) {
      if (/^BEGIN(?:\s|$)/i.test(sql))
        return begin(sql, wait ?? ENDLESS_WAIT_MS);
      if (sql === "ROLLBACK") {
        await rollback();
        return [];
      }
      if (writing && wait === undefined) return wrapped.execute(sql, params);
      return executeBounded(native, sql, params, wait);
    },
    async executeTransaction(action) {
      try {
        await begin("BEGIN IMMEDIATE", ENDLESS_WAIT_MS);
        writing = true;
        const result = await action();
        await executeBounded(native, "COMMIT");
        transactionMayBeOpen = false;
        return result;
      } catch (error) {
        // BEGIN may have succeeded at the cancellation boundary. A transaction
        // still owned by this connection must be rolled back before we return.
        await rollback();
        throw error;
      } finally {
        writing = false;
      }
    },
    close() {
      return (closing ??= (async () => {
        // Sqlite.wrapStorageConnection leaves ownership with us. Only the
        // native close determines whether another opening can take the claim.
        try {
          await rollback();
        } catch (error) {
          Zotero.logError(error as Error);
        }
        try {
          await wrapped.close();
        } catch (error) {
          Zotero.logError(error as Error);
        }
        await closeNative(native);
      })());
    },
  };
}

export async function discardNative(
  native: mozIStorageAsyncConnection,
): Promise<void> {
  await closeNative(native);
}

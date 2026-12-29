import {
  AUTOMATIC_WRITER,
  type SavedWork,
  StoreInputError,
  StoreSeedConflictError,
  StoreStoppedError,
  type CheckResult,
  type CursorAdvance,
  type LibraryMove,
  type LogEntry,
  type MarkRequest,
  type PaperRecord,
  type RecordBatch,
  type Stamp,
  type StoreAccount,
  type StoreChange,
  type StoreEnvironment,
  type TrackerStore,
  type WorkRecord,
} from "./contract";
import { appendLog } from "./changeLog";
import {
  BATCH_SIZE,
  getMeta,
  setMeta,
  Sqlite,
  step,
  yieldThread,
  type Connection,
} from "./database";
import { canonicalJson } from "./mergeRecords";
import * as read from "./readStore";
import * as entries from "./storeEntries";
import { renewCopy } from "./storeCopy";
import { beginAffected, finishAffected, mergeBatch } from "./sqlMerge";
import * as validate from "./validation";

function nonempty(batch: RecordBatch): boolean {
  return Object.values(batch).some((rows) => rows.length > 0);
}

/** `LocalTrackerStore.localChanges` of a store from `openTrackerStore`. */
export const localChanges = (store: TrackerStore): number =>
  (store as LocalTrackerStore).localChanges;

export class LocalTrackerStore implements TrackerStore {
  private queue: Promise<unknown> = Promise.resolve();
  private closing?: Promise<void>;
  private failed = false;
  private writer?: string;
  /** The changes made here that were committed: those of `write`, `recordCheck`,
   * `mark`, `markSaved` and `moveLibrary` that changed a row. */
  localChanges = 0;
  private readonly shutdown = () => this.close();

  constructor(
    private readonly db: Connection,
    private readonly env: StoreEnvironment,
    private readonly release: () => void,
  ) {
    Sqlite.shutdown.addBlocker("Zotero Craft store", this.shutdown);
  }

  get stopped(): boolean {
    return this.failed;
  }

  private run<T>(action: () => Promise<T>, write = false): Promise<T> {
    if (this.closing)
      return Promise.reject(new StoreStoppedError("Tracker store is closed"));
    const result = this.queue.then(async () => {
      if (write && this.failed)
        throw new StoreStoppedError("Tracker store is stopped");
      try {
        return await action();
      } catch (error) {
        if (
          !write ||
          error instanceof StoreInputError ||
          error instanceof StoreSeedConflictError
        )
          throw error;
        this.failed = true;
        throw new StoreStoppedError("Tracker store write failed", {
          cause: error,
        });
      }
    });
    this.queue = result.catch(() => {});
    return result;
  }

  close(): Promise<void> {
    return (this.closing ??= (async () => {
      await this.queue;
      try {
        await this.db.close();
      } catch (error) {
        this.failed = true;
        throw new StoreStoppedError("Tracker store could not close", {
          cause: error,
        });
      }
      try {
        Sqlite.shutdown.removeBlocker(this.shutdown);
      } finally {
        this.release();
      }
    })());
  }

  private async stamp(): Promise<Stamp> {
    const sequence = Math.max(
      Number(await getMeta(this.db, "clock")) + 1,
      this.env.now(),
    );
    if (!Number.isSafeInteger(sequence) || sequence < 1)
      throw new StoreInputError("Stamp clock exhausted");
    if (!this.writer) {
      let writer = this.env.randomId();
      if (writer === AUTOMATIC_WRITER) writer = this.env.randomId();
      if (writer === AUTOMATIC_WRITER)
        throw new StoreInputError("Reserved writer ID");
      this.writer = writer;
    }
    return { sequence, writer: this.writer };
  }

  private async logEntry(
    value: Pick<LogEntry, "batch" | "account" | "move">,
  ): Promise<LogEntry> {
    const n = Number(await getMeta(this.db, "counter")) + 1;
    if (!Number.isSafeInteger(n) || n < 1)
      throw new StoreInputError("Change counter exhausted");
    return {
      n,
      at: new Date(this.env.now()).toISOString(),
      operationId: this.env.randomId(),
      ...value,
    };
  }

  private async changed(entry: LogEntry): Promise<void> {
    await beginAffected(this.db);
    await entries.applyEntry(this.db, entry);
    await finishAffected(this.db);
    await read.recount(this.db);
    await step(this.env, "before-log");
    await appendLog(this.env, entry);
    await step(this.env, "before-commit");
  }

  private async localTransaction<T>(
    action: () => Promise<{ result: T; entry?: LogEntry }>,
  ): Promise<T> {
    let wrote = false;
    const result = await this.db.executeTransaction(async () => {
      const { result, entry } = await action();
      if (entry) {
        await this.changed(entry);
        wrote = true;
      }
      return result;
    });
    if (wrote) {
      this.localChanges++;
      await step(this.env, "after-commit");
    }
    return result;
  }

  write(change: StoreChange): Promise<void> {
    return this.run(
      () =>
        this.localTransaction(async () => {
          validate.requireValid(
            change &&
              typeof change === "object" &&
              (change.collections === undefined ||
                Array.isArray(change.collections)) &&
              (change.papers === undefined || Array.isArray(change.papers)),
            "Invalid store change",
          );
          const batch: RecordBatch = {};
          let stamp: Stamp | undefined;
          for (
            let offset = 0;
            offset < (change.collections?.length ?? 0);
            offset += BATCH_SIZE
          ) {
            const rows = change.collections!.slice(offset, offset + BATCH_SIZE);
            for (const row of rows) {
              validate.requireValid(row, "Invalid collection change");
              validate.objectPath(row.path, "collection");
              validate.boolean(row.monitored);
            }
            const previous = await this.db.execute(
              `SELECT c.path,json_extract(c.monitored,'$.value') FROM collections c WHERE c.path IN
          (SELECT json_extract(j.value,'$.path') FROM json_each(?) j)`,
              [JSON.stringify(rows)],
            );
            const values = new Map(
              previous.map((row) => [
                row.getResultByIndex(0),
                !!row.getResultByIndex(1),
              ]),
            );
            for (const row of rows)
              if (values.get(row.path) !== row.monitored) {
                (batch.collections ??= []).push({
                  path: row.path,
                  monitored: {
                    value: row.monitored,
                    stamp: (stamp ??= await this.stamp()),
                  },
                });
              }
            await yieldThread();
          }
          for (
            let offset = 0;
            offset < (change.papers?.length ?? 0);
            offset += BATCH_SIZE
          ) {
            const rows = change.papers!.slice(offset, offset + BATCH_SIZE);
            for (const row of rows) {
              validate.requireValid(row, "Invalid paper change");
              validate.objectPath(row.path, "paper");
              if (row.monitored !== undefined) validate.boolean(row.monitored);
              if (row.coverage !== undefined) validate.coverage(row.coverage);
            }
            const previous = await this.db.execute(
              `SELECT path,json_extract(monitored,'$.value'),json_extract(coverage,'$.value') FROM papers
          WHERE path IN (SELECT json_extract(j.value,'$.path') FROM json_each(?) j)`,
              [JSON.stringify(rows)],
            );
            const values = new Map(
              previous.map((row) => [
                row.getResultByIndex(0),
                [row.getResultByIndex(1), row.getResultByIndex(2)],
              ]),
            );
            for (const row of rows) {
              const prior = values.get(row.path);
              const coverage =
                row.coverage &&
                validate.cleaned(row.coverage, validate.COVERAGE_FIELDS);
              const paper: PaperRecord = { path: row.path };
              if (
                row.monitored !== undefined &&
                Number(row.monitored) !== prior?.[0]
              )
                paper.monitored = {
                  value: row.monitored,
                  stamp: (stamp ??= await this.stamp()),
                };
              if (coverage && canonicalJson(coverage) !== prior?.[1])
                paper.coverage = {
                  value: coverage,
                  stamp: (stamp ??= await this.stamp()),
                };
              if (paper.monitored || paper.coverage)
                (batch.papers ??= []).push(paper);
            }
            await yieldThread();
          }
          return {
            result: undefined,
            entry: nonempty(batch) ? await this.logEntry({ batch }) : undefined,
          };
        }),
      true,
    );
  }

  recordCheck(check: CheckResult) {
    return this.run(async () => {
      const result = await this.localTransaction(async () => {
        validate.requireValid(
          check && Array.isArray(check.works),
          "Invalid citation check",
        );
        validate.objectPath(check.paper, "paper");
        validate.workId(check.seed);
        validate.timestamp(check.at);
        validate.count(check.totalCount);
        validate.boolean(check.complete);
        const prior = await read.paperRecord(this.db, check.paper);
        if (prior?.seed && prior.seed !== check.seed)
          throw new StoreSeedConflictError(check.paper);
        const baselineCreated = !prior?.startedAt;
        if (baselineCreated && !check.complete)
          throw new StoreInputError("Incomplete first check");
        const start = prior?.startedAt ?? check.at;
        // Always after the start, also with a clock that is behind: the time alone
        // makes the work an alert.
        const found = new Date(
          Math.max(Date.parse(check.at), Date.parse(start) + 1),
        ).toISOString();
        const stamp = await this.stamp();
        const known = new Set<string>();
        let after = "";
        while (true) {
          const rows = await this.db.execute(
            `SELECT w.name FROM relationships r JOIN papers p ON p.id=r.paper
            JOIN works w ON w.id=r.work WHERE p.path=? AND w.name>? ORDER BY w.name LIMIT ${BATCH_SIZE}`,
            [check.paper, after],
          );
          if (!rows.length) break;
          for (const row of rows) known.add(row.getResultByIndex(0) as string);
          after = rows[rows.length - 1].getResultByIndex(0) as string;
          await yieldThread();
        }
        const seen = new Set<string>();
        const batch: RecordBatch = {};
        const newWorks: string[] = [];
        for (
          let offset = 0;
          offset < check.works.length;
          offset += BATCH_SIZE
        ) {
          const chunk = check.works.slice(offset, offset + BATCH_SIZE);
          for (const work of chunk)
            validate.requireValid(work, "Invalid checked work");
          const old = await this.db.execute(
            `SELECT name,json_extract(facts,'$.value') FROM works
            WHERE name IN (SELECT json_extract(j.value,'$.id') FROM json_each(?) j)`,
            [JSON.stringify(chunk)],
          );
          const previous = new Map(
            old.map((row) => [
              row.getResultByIndex(0),
              row.getResultByIndex(1),
            ]),
          );
          for (const work of chunk) {
            validate.workId(work.id);
            if (work.facts !== undefined) {
              validate.facts(work.facts);
              const facts = validate.cleaned(work.facts, validate.FACTS_FIELDS);
              if (canonicalJson(facts) !== previous.get(work.id))
                (batch.works ??= []).push({
                  id: work.id,
                  facts: { value: facts, stamp },
                });
            }
            if (!known.has(work.id) && !seen.has(work.id)) {
              newWorks.push(work.id);
              (batch.relationships ??= []).push({
                paper: check.paper,
                work: work.id,
                firstSeen: baselineCreated ? start : found,
                // Not a conclusion of this check: the baseline may not be here yet.
                alert: false,
              });
            }
            seen.add(work.id);
          }
          await yieldThread();
        }
        const paper: PaperRecord = { path: check.paper };
        if (baselineCreated) paper.startedAt = start;
        if (check.complete) {
          const missing: string[] = [];
          let visited = 0;
          // Known works arrived in key order from SQLite.
          for (const id of known) {
            if (!seen.has(id)) missing.push(id);
            if (++visited % BATCH_SIZE === 0) await yieldThread();
          }
          paper.lastCheck = {
            value: {
              at: check.at,
              totalCount: check.totalCount,
              missing,
            },
            stamp,
          };
        }
        // Relationships carry no seed, and the server has to see for which work
        // they were found.
        if (!prior?.seed || paper.lastCheck || batch.relationships)
          batch.papers = [{ ...paper, seed: check.seed }];
        return {
          result: { baselineCreated, newWorks },
          entry: nonempty(batch) ? await this.logEntry({ batch }) : undefined,
        };
      });
      return {
        ...result,
        unreadCount:
          (await read.summaries(this.db, check.paper))[0]?.unreadCount ?? 0,
      };
    }, true);
  }

  mark(request: MarkRequest): Promise<boolean> {
    return this.run(
      () =>
        this.localTransaction(async () => {
          validate.requireValid(request, "Invalid mark request");
          validate.objectPath(request.paper, "paper");
          validate.workId(request.work);
          validate.boolean(request.read);
          const card = await read.citation(
            this.db,
            request.paper,
            request.work,
          );
          if (!card?.alert || !card.listed || card.unread !== request.read)
            return { result: false };
          const work: WorkRecord = {
            id: request.work,
            mark: { value: request.read, stamp: await this.stamp() },
          };
          return {
            result: true,
            entry: await this.logEntry({ batch: { works: [work] } }),
          };
        }),
      true,
    );
  }

  unmarkedWorks(): Promise<SavedWork[]> {
    return this.run(async () => {
      const works: SavedWork[] = [];
      let after = 0;
      while (true) {
        const rows = await this.db.execute(
          `SELECT id,name,json_extract(facts,'$.value.doi') FROM works
          WHERE id>? AND mark IS NULL AND json_extract(facts,'$.value.doi')<>''
          ORDER BY id LIMIT ${BATCH_SIZE}`,
          [after],
        );
        if (!rows.length) return works;
        for (const row of rows) {
          after = row.getResultByIndex(0) as number;
          works.push({
            work: row.getResultByIndex(1) as string,
            doi: row.getResultByIndex(2) as string,
          });
        }
        await yieldThread();
      }
    });
  }

  markSaved(works: SavedWork[]): Promise<void> {
    return this.run(
      () =>
        this.localTransaction(async () => {
          validate.requireValid(Array.isArray(works), "Invalid saved works");
          const matched = new Set<string>();
          for (let offset = 0; offset < works.length; offset += BATCH_SIZE) {
            const chunk = works.slice(offset, offset + BATCH_SIZE);
            for (const pair of chunk) {
              validate.requireValid(
                pair && typeof pair.doi === "string" && pair.doi.length,
                "Invalid matched DOI",
              );
              validate.workId(pair.work);
            }
            // A click or a correction may have reached the queue before us.
            const rows = await this.db.execute(
              `SELECT w.name FROM json_each(?) j
              CROSS JOIN works w ON w.name=json_extract(j.value,'$.work')
              WHERE w.mark IS NULL
                AND json_extract(w.facts,'$.value.doi')=json_extract(j.value,'$.doi')
              ORDER BY j.key`,
              [JSON.stringify(chunk)],
            );
            for (const row of rows)
              matched.add(row.getResultByIndex(0) as string);
            await yieldThread();
          }
          if (!matched.size) return { result: undefined };
          const mark = {
            value: true,
            stamp: { sequence: 1, writer: AUTOMATIC_WRITER },
          };
          const batch = { works: Array.from(matched, (id) => ({ id, mark })) };
          return { result: undefined, entry: await this.logEntry({ batch }) };
        }),
      true,
    );
  }

  apply(batch: RecordBatch, cursor?: string): Promise<void> {
    return this.run(async () => {
      if (cursor !== undefined && typeof cursor !== "string")
        throw new StoreInputError("Invalid cursor");
      await this.db.executeTransaction(async () => {
        await beginAffected(this.db);
        await mergeBatch(this.db, batch);
        await finishAffected(this.db);
        await read.recount(this.db);
        if (cursor !== undefined)
          await setMeta(this.db, "cursor", JSON.stringify(cursor));
        await step(this.env, "before-commit");
      });
      await step(this.env, "after-commit");
    }, true);
  }

  renewCopy(): Promise<void> {
    return this.run(() => renewCopy(this.db, this.env), true);
  }

  moveLibrary(move: LibraryMove): Promise<void> {
    return this.run(async () => {
      validate.libraryMove(move);
      const moved = await this.localTransaction(async () => {
        const logged = await entries.loggedMove(this.db, move);
        return {
          result: !!logged,
          entry: logged && (await this.logEntry(logged)),
        };
      });
      // The papers that stay call for a move at every start: one that changes nothing
      // writes nothing.
      if (moved) await renewCopy(this.db, this.env);
    }, true);
  }

  paper(path: string) {
    return this.run(async () => (await read.summaries(this.db, path))[0]);
  }
  summaries() {
    return this.run(() => read.summaries(this.db));
  }
  citations(path: string) {
    return this.run(() => read.citations(this.db, path));
  }
  collections() {
    return this.run(() => read.collections(this.db));
  }
  records() {
    return this.run(() => read.records(this.db));
  }
  recountUnread() {
    return this.run(
      () =>
        this.db.executeTransaction(async () => {
          await beginAffected(this.db);
          return read.recount(this.db, true);
        }),
      true,
    );
  }
  account() {
    return this.run(() => entries.account(this.db));
  }
  cursor() {
    return this.run(() => entries.cursor(this.db));
  }
  setAccount(account: StoreAccount | null): Promise<void> {
    return this.run(async () => {
      if (
        account !== null &&
        !(
          account &&
          typeof account.id === "string" &&
          account.id &&
          typeof account.documentId === "string" &&
          account.documentId
        )
      )
        throw new StoreInputError("Invalid account");
      const previous = await entries.account(this.db);
      if (canonicalJson(previous) === canonicalJson(account)) return;
      if (previous) await renewCopy(this.db, this.env);
      await this.localTransaction(async () => ({
        result: undefined,
        entry: await this.logEntry({ account }),
      }));
    }, true);
  }
  rejoin(): Promise<void> {
    return this.run(
      () =>
        this.localTransaction(async () => {
          const account = await entries.account(this.db);
          validate.requireValid(account, "No account is linked");
          return {
            result: undefined,
            entry: await this.logEntry({ account }),
          };
        }),
      true,
    );
  }
  outbox(rows: number) {
    return this.run(() => {
      validate.count(rows);
      return entries.outbox(this.db, rows);
    });
  }
  page(after: string | null, limit: number) {
    return this.run(() => {
      validate.count(limit);
      validate.requireValid(limit, "Empty page");
      return read.page(this.db, after, limit);
    });
  }
  acknowledge(operationIds: string[], advance?: CursorAdvance): Promise<void> {
    return this.run(() => {
      validate.requireValid(
        Array.isArray(operationIds) &&
          operationIds.every((id) => typeof id === "string"),
        "Invalid operation IDs",
      );
      validate.requireValid(
        !advance ||
          (typeof advance.from === "string" && typeof advance.to === "string"),
        "Invalid cursor",
      );
      return this.db.executeTransaction(() =>
        entries.acknowledge(this.db, operationIds, advance),
      );
    }, true);
  }
  summary() {
    return this.run(() => read.summary(this.db));
  }
}

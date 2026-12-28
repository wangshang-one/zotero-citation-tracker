/**
 * The time in which a computer or the server still has the names of before 0.26.0
 * (doc/design/NEW_NAMES_DESIGN.md, "On the server"): real clients, PostgREST and the text
 * that "Copy Setup SQL" gives. The host `former` is a project for this file alone; each
 * case gives it the setup of 0.25.0 anew.
 *
 * The client of 0.25.0 and that of now send the same requests but for the names (its
 * `sync.ts` differs in nothing else), so `former` computers have these put back in the
 * address of each request.
 */
import { assert } from "chai";
import { config } from "../../package.json";
import type {
  RecordBatch,
  StoreAccount,
} from "../../src/modules/trackerStore/contract";
import { assertRejects } from "../assertRejects";
import { killedNow } from "../trackerStore/installation";
import {
  assertSame,
  COLLECTION_A,
  contentOf,
  filesOf,
  mergedBatches,
  nameLog,
  normalized,
  PAPER_A,
  PAPER_B,
  pushable,
  putDatabaseBack,
  readLog,
} from "../trackerStoreFixtures";
import {
  cleanUpSync,
  Computer,
  everything,
  hostAddress,
  lostConnection,
  type Host,
} from "./fixtures";

const NAMES = {
  former: "citation_tracker_sync_",
  now: "zotero_craft_sync_",
} as const;
type Names = keyof typeof NAMES;

const uuid = (): string => Services.uuid.generateUUID().toString().slice(1, -1);

/** The service of the runner (scripts/sync-server/services.mjs). */
async function control<T>(body: object): Promise<T> {
  const { control: port, key } = JSON.parse(
    Services.env.get("SYNC_TEST_SERVICES"),
  ) as { control: number; key: string };
  const { response } = (await Zotero.HTTP.request(
    "POST",
    `http://127.0.0.1:${port}/`,
    {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", "x-key": key },
      responseType: "json",
      timeout: 0,
    },
  )) as unknown as { response: { value: T; error?: string } };
  if (response.error) throw new Error(`The test's own SQL: ${response.error}`);
  return response.value;
}

/** Runs a text in the project as its user does it, who stops at the first error. */
async function run<T>(text: string): Promise<T> {
  const connection = uuid();
  await control({ open: connection });
  try {
    await control({
      connection,
      sql: "\\connect former postgres\n\\set ON_ERROR_STOP on",
    });
    return await control<T>({ connection, sql: text });
  } finally {
    await control({ close: connection });
  }
}

/** A file of the copy of the repository in which this Zotero runs. */
function repositoryFile(...names: string[]): Promise<string> {
  const { parent } = Services.dirsvc.get("ProfD", Ci.nsIFile) as nsIFile;
  return IOUtils.readUTF8(
    PathUtils.join(parent!.parent!.parent!.path, ...names),
  );
}

/** The user of the project. */
class User {
  readonly id = uuid();
  /** Under these names the test itself asks the server. */
  names: Names = "former";
  document = "";

  token(): Promise<string> {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    return control({ claims: { sub: this.id, role: "authenticated", exp } });
  }

  async call<T>(name: string, body: object): Promise<T> {
    const { response } = (await Zotero.HTTP.request(
      "POST",
      `${hostAddress("former" as Host)}/rpc/${NAMES[this.names]}${name}`,
      {
        body: JSON.stringify(body),
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${await this.token()}`,
        },
        responseType: "json",
        errorDelayMax: 0,
      },
    )) as unknown as { response: T };
    return response;
  }

  async join(): Promise<void> {
    ({ document: this.document } = await this.call<{ document: string }>(
      "join",
      {},
    ));
  }

  get account(): StoreAccount {
    return { id: this.id, documentId: this.document };
  }

  /** Everything the account holds, and its revision. */
  async rows(): Promise<{ rows: RecordBatch; revision: number }> {
    const batches: RecordBatch[] = [];
    let [after, revision] = [0, -1];
    while (after !== revision) {
      const page = await this.call<{
        batch: RecordBatch;
        next: number;
        revision: number;
      }>("pull", { p_document: this.document, p_after: after, p_limit: 5000 });
      batches.push(page.batch);
      ({ next: after, revision } = page);
    }
    return { rows: normalized(mergedBatches(batches)), revision };
  }

  /** How often something of this account was written, from the tables. */
  batches(): Promise<number> {
    const table = (name: string) => `public.${NAMES[this.names]}${name}`;
    return run(
      `select count(*) from ${table("batches")}
       where account = (select id from ${table("accounts")} where user_id = '${this.id}')`,
    );
  }
}

/** Waits until PostgREST has read the schema again: only then does it know `names`. */
async function known(user: User, names: Names): Promise<void> {
  user.names = names;
  for (let attempt = 0; ; attempt++)
    try {
      await user.join();
      return;
    } catch (error) {
      if (attempt > 60)
        throw new Error(`PostgREST does not find ${NAMES[names]}join`, {
          cause: error,
        });
      await Zotero.Promise.delay(100);
    }
}

/** The project as a user of 0.25.0 has it, with one user in it. */
async function formerProject(): Promise<User> {
  const user = new User();
  await run(
    `do $$
     declare v_name text;
     begin
       for v_name in select oid::regclass::text from pg_class
         where relnamespace = 'public'::regnamespace and relkind = 'r'
       loop execute 'drop table ' || v_name || ' cascade'; end loop;
       for v_name in select oid::regprocedure::text from pg_proc
         where pronamespace = 'public'::regnamespace
       loop execute 'drop function if exists ' || v_name || ' cascade'; end loop;
     end $$;
     insert into auth.users(id) values ('${user.id}')`,
  );
  await run(await repositoryFile("test", "fixtures", "setup-0.25.0.sql"));
  await run("notify pgrst, 'reload schema'");
  await known(user, "former");
  return user;
}

/** The user runs what "Copy Setup SQL" gave. The test asks PostgREST for nothing. */
async function runSetup(user: User): Promise<void> {
  const file = await fetch(
    `chrome://${config.addonRef}/content/zotero_craft_sync.sql`,
  );
  const { document } = user;
  await run(await file.text());
  await known(user, "now");
  assert.equal(user.document, document, "the document of the account stays");
}

/** One computer of the user with the version of `names`. */
class Machine {
  /** The calls since the last look, as `<name> <status or "lost">`. */
  private calls: string[] = [];
  /** Every batch that the server took. */
  readonly pushed: RecordBatch[] = [];
  /** The answer of the next push does not arrive. */
  losing = false;

  private constructor(
    readonly computer: Computer,
    private readonly user: User,
    private names: Names,
  ) {}

  /** Signed in and not linked. */
  static async signedIn(
    name: string,
    user: User,
    names: Names,
  ): Promise<Machine> {
    const machine = new Machine(await Computer.create(name, null), user, names);
    machine.computer.project = {
      connection: async () => ({
        projectUrl: "https://project.test",
        publishableKey: "sb_publishable_for_the_tests_only",
        accessToken: await user.token(),
        userId: user.id,
      }),
      request: async (method, url, options) => {
        const { pathname, search } = new URL(url);
        const path = pathname.replace(/^\/rest\/v1\//, "");
        const [, called] = path.split(NAMES.now);
        assert.isDefined(called, `a call under the names of now: ${path}`);
        try {
          const { status, response } = await Zotero.HTTP.request(
            method,
            `${hostAddress("former" as Host)}/${path.replace(NAMES.now, NAMES[machine.names])}${search}`,
            options,
          );
          this.note(machine, `${called} ${status}`);
          if (called === "push")
            machine.pushed.push(
              (JSON.parse(options.body!) as { p_batch: RecordBatch }).p_batch,
            );
          if (called === "push" && machine.losing) {
            machine.losing = false;
            await lostConnection();
          }
          return { status, response };
        } catch (error) {
          const { xmlhttp } = error as { xmlhttp?: XMLHttpRequest };
          const code = (xmlhttp?.response as { code?: string } | null)?.code;
          if (code) this.note(machine, `${called} ${code}`);
          throw error;
        }
      },
    };
    return machine;
  }

  private static note(machine: Machine, call: string): void {
    machine.calls.push(call);
  }

  static async linked(
    name: string,
    user: User,
    names: Names,
  ): Promise<Machine> {
    const machine = await Machine.signedIn(name, user, names);
    await machine.computer.sync.link();
    machine.computer.assertWell("linking");
    await machine.assertLink("linking");
    machine.seen();
    return machine;
  }

  /** The user removes the version before, installs the one of now and restarts. */
  async update(): Promise<void> {
    this.names = "now";
    await this.computer.restart();
  }

  seen(): string[] {
    const { calls } = this;
    this.calls = [];
    return calls;
  }

  async assertLink(what: string): Promise<void> {
    assert.deepEqual(
      await this.computer.store.account(),
      this.user.account,
      `${this.computer.name}, ${what}: the link of the store`,
    );
  }

  /** The server has nothing under the names of this version: that is said, and all goes on
   * waiting here. */
  async assertStops(): Promise<void> {
    const { computer } = this;
    const who = computer.name;
    const [records, waiting] = [
      await computer.records(),
      await computer.waiting(),
    ];
    const cursor = await computer.store.cursor();
    const server = await this.user.rows();
    this.seen();
    // More than once, as a computer that nobody looks at does it.
    for (let attempt = 0; attempt < 2; attempt++) {
      await computer.sync.syncNow();
      assert.equal(computer.sync.status.problem, "no-functions", who);
      assert.isTrue(computer.sync.status.linked, who);
    }
    const calls = this.seen();
    assert.isNotEmpty(calls);
    for (const call of calls)
      assert.match(call, /^(push|pull|summary|accounts\S*) PGRST20[25]$/, who);
    assertSame(await computer.records(), records, `${who}: its rows`);
    assert.deepEqual(await computer.waiting(), waiting, `${who}: what waits`);
    assert.equal(await computer.store.cursor(), cursor, `${who}: its cursor`);
    await this.assertLink("while it waits");
    assert.deepEqual(
      await this.user.rows(),
      server,
      "nothing came to the server",
    );
  }

  /** One cycle that goes well, without a new link. */
  async cycle(): Promise<void> {
    this.seen();
    await this.computer.cycle();
    assert.notInclude(this.seen().join(), "join", this.computer.name);
    await this.assertLink("after a cycle");
  }
}

/** Every change that one of them ever made is on the server and on each, and none waits. */
async function assertAllThere(user: User, machines: Machine[]): Promise<void> {
  const computers = machines.map(({ computer }) => computer);
  const { rows, revision } = await user.rows();
  assertSame(rows, everything(computers), "the rows of the account");
  for (const computer of computers) {
    assertSame(pushable(await computer.records()), rows, computer.name);
    assert.deepEqual(await computer.waiting(), [], `${computer.name} is done`);
    assert.equal(await computer.store.cursor(), String(revision));
  }
}

describe("The names of before 0.26.0 on one side", function () {
  this.timeout(120_000);

  before(function () {
    const { hosts } = JSON.parse(
      Services.env.get("SYNC_TEST_SERVICES") || '{"hosts":{}}',
    ) as { hosts: Record<string, number> };
    assert.property(
      hosts,
      "former",
      "scripts/sync-server/services.mjs has a host `former`, an empty project for this file",
    );
  });

  afterEach(cleanUpSync);

  it("the new version waits on a former server and goes on after the setup SQL", async function () {
    const user = await formerProject();
    const one = await Machine.linked("the first", user, "former");
    const { computer } = one;
    await computer.check(PAPER_A, ["W1"]);
    await computer.check(PAPER_A, ["W1", "W2"]);
    await one.cycle();
    await computer.mark(PAPER_A, "W2");

    await one.update();
    await one.assertStops();
    await computer.monitor(COLLECTION_A);
    await one.assertStops();
    assert.lengthOf(await computer.waiting(), 2);

    const batches = await user.batches();
    await runSetup(user);
    assert.equal(await user.batches(), batches);
    await one.cycle();
    await assertAllThere(user, [one]);
    const after = await user.batches();
    assert.isAbove(after, batches);
    await one.cycle();
    assert.equal(await user.batches(), after, "each change was sent once");
  });

  it("the version before waits on a renamed server and goes on after its update", async function () {
    const user = await formerProject();
    const one = await Machine.linked("the first", user, "former");
    const { computer } = one;
    await computer.check(PAPER_A, ["W1"]);
    await one.cycle();
    await computer.check(PAPER_A, ["W1", "W2"]);

    await runSetup(user);
    await one.assertStops();
    await computer.mark(PAPER_A, "W2");
    await one.assertStops();
    assert.lengthOf(await computer.waiting(), 2);

    await one.update();
    await one.cycle();
    await assertAllThere(user, [one]);
  });

  it("two computers, one after the other, lose nothing and make no new link", async function () {
    const user = await formerProject();
    const first = await Machine.linked("the first", user, "former");
    const second = await Machine.linked("the second", user, "former");
    await first.computer.check(PAPER_A, ["W1"]);
    await first.computer.check(PAPER_A, ["W1", "W2"]);
    await first.cycle();
    await second.cycle();
    await assertAllThere(user, [first, second]);

    // The first is updated; the second goes on with the server as before.
    await first.update();
    await first.computer.mark(PAPER_A, "W2");
    await first.assertStops();
    await second.computer.check(PAPER_B, ["W1"]);
    await second.computer.check(PAPER_B, ["W1", "W5"]);
    await second.cycle();

    await runSetup(user);
    await first.cycle();
    await second.computer.mark(PAPER_B, "W5");
    await second.assertStops();
    await first.computer.check(PAPER_A, ["W1", "W2", "W3"]);
    await first.cycle();

    await second.update();
    await second.cycle();
    await first.cycle();
    await assertAllThere(user, [first, second]);
  });

  it("a batch whose answer was lost before the setup SQL counts once after it", async function () {
    const user = await formerProject();
    const one = await Machine.linked("the first", user, "former");
    await one.computer.check(PAPER_A, ["W1", "W2"]);
    one.losing = true;
    await one.computer.sync.syncNow();
    assert.isFalse(one.losing, "a push was sent");
    assert.equal(one.computer.sync.status.problem, "offline");
    assert.isNotEmpty(await one.computer.waiting(), "nobody knows of it here");
    const [{ revision }, batches] = [await user.rows(), await user.batches()];
    assert.isAbove(revision, 0, "the server has it");

    await runSetup(user);
    await one.update();
    await one.cycle();
    assert.equal((await user.rows()).revision, revision);
    assert.equal(await user.batches(), batches, "nothing was written again");
    await assertAllThere(user, [one]);
  });

  it("changes that stand only in a log of the version before reach the server, each once", async function () {
    const user = await formerProject();
    const one = await Machine.linked("the first", user, "former");
    const { computer } = one;
    await computer.check(PAPER_A, ["W1"]);
    await computer.check(PAPER_A, ["W1", "W2"]);
    await one.cycle();
    const before = await user.rows();

    // The database of the moment in which the log is new, and then the changes. Zotero is
    // killed when the log has them and the database does not.
    await computer.restart();
    const earlier = await filesOf(computer.files.directory);
    await computer.mark(PAPER_A, "W2");
    await computer.monitor(COLLECTION_A);
    await computer.check(PAPER_A, ["W1", "W2", "W3"]);
    const records = await computer.records();
    const left = await killedNow(computer.files);
    await computer.end();
    computer.files = left;
    await putDatabaseBack(left, earlier);
    await nameLog(left, "citation-tracker-changes");
    const { entries } = await readLog(left);
    assert.lengthOf(entries, 3);
    const { outbox } = await contentOf(await filesOf(left.directory));
    assert.deepEqual(outbox, [], "the database knows of nothing that waits");
    const latest = pushable(mergedBatches(entries.map(({ batch }) => batch!)));

    await one.update();
    assert.deepEqual(computer.notices, [], "nothing to tell the user");
    assertSame(await computer.records(), records, "all is there again");
    assert.deepEqual(
      await computer.waiting(),
      entries.map(({ operationId }) => operationId),
      "each change waits under its own number",
    );
    await one.assertStops();
    await runSetup(user);
    one.pushed.length = 0;
    await one.cycle();

    // Whole values with their stamps, and no row more than once.
    assertSame(mergedBatches(one.pushed), latest, "what was sent");
    const size = (batch: RecordBatch) => Object.values(batch).flat().length;
    assert.equal(
      one.pushed.reduce((sum, batch) => sum + size(normalized(batch)), 0),
      size(latest),
      "each row was sent once",
    );
    const { rows } = await user.rows();
    assertSame(rows, mergedBatches([before.rows, latest]), "the account");
    await assertAllThere(user, [one]);

    const after = [await user.rows(), await user.batches()];
    one.pushed.length = 0;
    await computer.restart();
    await one.cycle();
    await assertAllThere(user, [one]);
    assert.deepEqual(one.pushed, [], "nothing is sent again");
    assert.deepEqual([await user.rows(), await user.batches()], after);
  });

  it("a store without a link gets none where the names do not fit, and one after that", async function () {
    const user = await formerProject();
    const one = await Machine.signedIn("a new computer", user, "now");
    await one.computer.check(PAPER_A, ["W1"]);
    const records = await one.computer.records();
    await assertRejects(() => one.computer.sync.link());
    assert.equal(one.computer.sync.status.problem, "no-functions");
    assert.isNotTrue(one.computer.sync.status.linked);
    assert.deepEqual(one.seen(), ["join PGRST202"]);
    assert.isNull(await one.computer.store.account());
    assertSame(await one.computer.records(), records, "its rows");

    await runSetup(user);
    await one.computer.sync.link();
    await one.computer.cycle();
    await one.assertLink("after the setup SQL");
    await assertAllThere(user, [one]);
  });
});

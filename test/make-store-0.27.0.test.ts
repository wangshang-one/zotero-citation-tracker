// Copy this file alone into test/ at v0.27.0 and use test:selected on Zotero 10.
import { assert } from "chai";
import { version } from "../package.json";
import { pluginInstance } from "./pluginInstance";
import { KeptPrefs } from "./settingsPage";
import {
  begin,
  place,
  answerPrompts,
  endAll,
  RUNNING,
  treeOf,
} from "./trackerStore/firstStartFixtures";
import { stopTrackerRuntime } from "../src/modules/trackerStore/runtime";
import { ZoteroOpenAlexCredentialStore } from "../src/modules/openAlexCredentialStore";
import { ZoteroSupabaseRefreshTokenStore } from "../src/modules/supabaseCredentialStore";
import {
  ACCOUNT,
  PAPER_A,
  PAPER_B,
  COLLECTION_A,
  COLLECTION_B,
  JOURNAL,
  check,
  filesOf,
  contentOf,
  pathOf,
  withConnection,
  MINUTE,
} from "./trackerStoreFixtures";
type Login = [string, string, string, string];
const output = Cc["@mozilla.org/process/environment;1"]
  .getService(Ci.nsIEnvironment)
  .get("CRAFT_FREEZE_027");
if (output)
  describe("freeze published profile", function () {
    const globals = globalThis as unknown as Record<string, unknown>;
    const { addon, ztoolkit } = globals;

    afterEach(endAll);

    after(function () {
      globals.addon = addon;
      globals.ztoolkit = ztoolkit;
    });

    it("writes an independent 0.27 profile", async function () {
      this.timeout(45000);
      assert.equal(version, "0.27.0");
      assert.match(Zotero.version, /^10\./);
      assert.isFalse(await IOUtils.exists(output), "use a new destination");
      globals.addon = pluginInstance();
      globals.ztoolkit = pluginInstance()!.data.ztoolkit;
      answerPrompts();
      const at = await place();
      const first = begin(at);
      assert.deepEqual(await first.outcome(), RUNNING);
      const runtime = await first.runtime();
      await runtime.setAccount(ACCOUNT);
      await runtime.apply({}, "730");
      await runtime.write({
        papers: [
          { path: PAPER_A, monitored: true },
          { path: PAPER_B, monitored: true },
        ],
        collections: [
          { path: COLLECTION_A, monitored: true },
          { path: COLLECTION_B, monitored: false },
        ],
      });
      await runtime.recordCheck(check(at.store, PAPER_A, []));
      at.store.time += MINUTE;
      const saved = { work: "W2", doi: "10.1000/saved-upgrade" };
      await runtime.recordCheck(
        check(at.store, PAPER_A, [
          "W1",
          { id: saved.work, facts: { ...JOURNAL, doi: saved.doi } },
          "W3",
        ]),
      );
      // The match submitted when a citing work is saved in My Library.
      await runtime.markSaved([saved]);
      const cards = await runtime.citations(PAPER_A);
      if (cards.kind !== "value") throw new Error(cards.kind);
      assert.equal(
        cards.value.find((c) => c.work === saved.work)?.setAside,
        "saved",
      );
      await runtime.mark({ paper: PAPER_A, work: "W1", read: true });
      await runtime.write({ papers: [{ path: PAPER_B, monitored: false }] });
      await stopTrackerRuntime();
      const alex: Login = [
        "https://api.openalex.org",
        "Zotero Craft OpenAlex API key",
        "OpenAlex",
        "protect-upgrade-fixture",
      ];
      const sync: Login = [
        "https://upgrade.example.invalid",
        "Zotero Craft Supabase refresh token",
        "upgrade@example.invalid",
        "rotate-upgrade-fixture",
      ];
      const settings = {
        centerWindowSize: "80",
        supabaseProjectUrl: sync[0],
        supabaseEmail: sync[2],
        supabasePublishableKey: "sb_publishable_fixture_upgrade",
      };

      const kept = new KeptPrefs(settings);
      const keys = new ZoteroOpenAlexCredentialStore();
      const tokens = new ZoteroSupabaseRefreshTokenStore();
      // v0.27's native synchronous read, only in the disposable runner.
      assert.isNull(await keys.load());
      assert.isNull(await tokens.load(sync[0], sync[2]));
      try {
        await keys.save(alex[3]);
        await tokens.save(sync[0], sync[2], sync[3]);
        const loginManager = Cc["@mozilla.org/login-manager;1"].getService(
          Ci.nsILoginManager,
        );
        const fields = ([site, realm]: Login) => {
          const [row] = loginManager.findLogins(
            site,
            null as unknown as string,
            realm,
          );
          return [row.origin, row.httpRealm, row.username, row.password];
        };
        const logins = [fields(alex), fields(sync)];
        assert.deepEqual(logins, [alex, sync]);
        const prefs = Object.fromEntries(
          Object.keys(settings).map((name) => [name, kept.get(name)]),
        );
        // contentOf uses only sqlite_master, table_info and SELECT quote(...).
        const tables = await contentOf(await filesOf(at.store.directory));
        const meta: Record<string, string> = {};
        const decisions: unknown[] = [];
        const queue: unknown[] = [];
        await withConnection(pathOf(at.store, "database"), async (db) => {
          for (const row of await db.execute(
            "SELECT op,payload FROM outbox ORDER BY id",
          )) {
            const operationId = row.getResultByIndex(0);
            const payload = JSON.parse(String(row.getResultByIndex(1)));
            queue.push(
              payload.whole
                ? { operationId, whole: true }
                : { operationId, batch: payload },
            );
          }
          for (const row of await db.execute("SELECT key,value FROM meta"))
            meta[String(row.getResultByIndex(0))] = String(
              row.getResultByIndex(1),
            );
          for (const row of await db.execute(
            "SELECT name,firstSeen,coalesce(json_extract(mark,'$.value'),0) FROM relationships JOIN works ON works.id=work ORDER BY name",
          ))
            decisions.push([
              row.getResultByIndex(0),
              row.getResultByIndex(1),
              Boolean(row.getResultByIndex(2)),
            ]);
        });
        assert.lengthOf(decisions, 3);
        assert.isNotEmpty(tables.outbox);
        const entries = await treeOf(at.root);
        await IOUtils.makeDirectory(output);
        const files: string[] = [];
        for (const [name, entry] of entries) {
          if (entry === "folder") continue;
          const path = PathUtils.join(output, ...name.split("/"));
          await IOUtils.makeDirectory(PathUtils.parent(path)!, {
            createAncestors: true,
            ignoreExisting: true,
          });
          await IOUtils.write(path, entry.bytes);
          files.push(name);
        }
        await IOUtils.writeUTF8(
          PathUtils.join(output, "expected.json"),
          JSON.stringify(
            { files, tables, meta, decisions, queue, prefs, logins },
            null,
            2,
          ),
        );
      } finally {
        kept.restore();
        await keys.remove();
        await tokens.remove(sync[0], sync[2]);
      }
    });
  });

// The control service of `npm run test:sync` runs any SQL and signs any token, so
// it has to turn away whoever does not hold its key. It is tried as it is, beside
// the real servers; without their two variables (scripts/test-sync.mjs) this is
// skipped.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import { Services } from "./services.mjs";

const { CITATION_TRACKER_PG_BIN, CITATION_TRACKER_POSTGREST } = process.env;

/** Sends the text, and without `whole` leaves the request open behind it. */
const send = (port, key, text, { whole = true } = {}) =>
  new Promise((resolve, reject) => {
    const asking = request(
      {
        host: "127.0.0.1",
        port,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(key !== undefined && { "x-key": key }),
        },
      },
      (response) => {
        const parts = [];
        response.on("data", (part) => parts.push(part));
        response.on("end", () => {
          const { statusCode: status, headers } = response;
          resolve({ status, text: parts.join(""), headers });
          asking.destroy();
        });
      },
    );
    asking.on("error", reject);
    asking.setTimeout(5000, () => {
      reject(new Error("no answer within 5 seconds"));
      asking.destroy();
    });
    if (whole) asking.end(text);
    else asking.write(text);
  });

test(
  "the control service runs nothing without its key and does not name it",
  {
    skip:
      !(CITATION_TRACKER_PG_BIN && CITATION_TRACKER_POSTGREST) &&
      "CITATION_TRACKER_PG_BIN and CITATION_TRACKER_POSTGREST are not set",
  },
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "ct-sync-services-"));
    const services = new Services();
    try {
      const { control, key } = JSON.parse(
        (await services.start(folder)).SYNC_TEST_SERVICES,
      );
      const id = randomUUID();
      const insert = JSON.stringify({
        sql: `insert into auth.users(id) values ('${id}')`,
      });
      const users = async () => {
        const sql = `select count(*) from auth.users where id = '${id}'`;
        const answer = await send(control, key, JSON.stringify({ sql }));
        assert.equal(answer.status, 200);
        return JSON.parse(answer.text);
      };
      for (const wrong of [undefined, "", "wrong", `${key}0`])
        for (const text of [insert, '{"claims":{"sub":"any"}}', "no JSON"]) {
          const what = `key ${wrong}, ${text}`;
          const answer = await send(control, wrong, text);
          assert.equal(answer.status, 403, what);
          assert(
            !JSON.stringify([answer.text, answer.headers])
              .replaceAll(`${key}0`, "")
              .includes(key),
            `${what}: the answer names the key`,
          );
          assert.deepEqual(await users(), { value: 0 }, what);
        }
      const early = await send(control, "wrong", "{", { whole: false });
      assert.equal(early.status, 403, "before the body has come");

      const answer = await send(control, key, insert);
      assert.equal(answer.status, 200);
      assert.deepEqual(await users(), { value: 1 }, "with the right key");
    } finally {
      await services.stop();
      rmSync(folder, { recursive: true, force: true, maxRetries: 20 });
    }
  },
);

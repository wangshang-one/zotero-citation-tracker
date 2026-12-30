import { assert } from "chai";
import {
  appendLog,
  newLog,
  pathOf,
  readLog,
} from "../../src/modules/trackerStore/changeLog";
import type { LogEntry } from "../../src/modules/trackerStore/contract";
import { cleanUp, environment } from "../trackerStoreFixtures";

describe("Tracker store: log append durability", function () {
  this.timeout(120_000);

  afterEach(cleanUp);

  it("flushes every byte of a citations log entry written in several pieces", async function () {
    const env = await environment();
    await IOUtils.makeDirectory(env.directory);
    await newLog(env, env.randomId(), 0);
    const writer = env.randomId();
    const entry: LogEntry = {
      n: 1,
      at: new Date(env.now()).toISOString(),
      operationId: env.randomId(),
      batch: {
        papers: Array.from({ length: 1800 }, (_, i) => ({
          path:
            "users/7/items/" + i.toString(36).toUpperCase().padStart(8, "A"),
          monitored: { value: true, stamp: { sequence: i + 1, writer } },
        })),
      },
    };
    const path = pathOf(env, "log");
    const writes: { bytes: number; flushed: boolean }[] = [];
    const write = IOUtils.write;
    const writeUTF8 = IOUtils.writeUTF8;
    IOUtils.write = (target, bytes, opts) => {
      if (target === path && bytes.length)
        writes.push({ bytes: bytes.length, flushed: opts?.flush === true });
      return write(target, bytes, opts);
    };
    IOUtils.writeUTF8 = (target, text, opts) => {
      if (target === path && text)
        writes.push({
          bytes: new TextEncoder().encode(text).length,
          flushed: opts?.flush === true,
        });
      return writeUTF8(target, text, opts);
    };
    try {
      await appendLog(env, entry);
    } finally {
      IOUtils.write = write;
      IOUtils.writeUTF8 = writeUTF8;
    }
    assert.isAbove(
      writes.reduce((size, write) => size + write.bytes, 0),
      65536,
    );
    assert.deepEqual((await readLog(env)).lines, [{ number: 1, entry }]);
    assert.isNotEmpty(writes);
    assert.isTrue(
      writes.every(({ flushed }) => flushed),
      JSON.stringify(writes),
    );
  });
});

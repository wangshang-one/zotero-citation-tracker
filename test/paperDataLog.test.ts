import { assert } from "chai";
import { defaultPaperEnvironment } from "../src/modules/paperData/paperEnvironment";
import type { PaperEnvironment } from "../src/modules/paperData/contract";
import {
  acts,
  cleanup,
  close,
  environment,
  file,
  line,
  open,
  prepared,
  submit,
} from "./paperDataFixtures";

async function watchLog(env: PaperEnvironment, action: () => Promise<unknown>) {
  const path = file(env, "log");
  const writes: { text: string; flushed: boolean }[] = [];
  const write = IOUtils.write;
  const writeUTF8 = IOUtils.writeUTF8;
  IOUtils.write = (target, bytes, options) => {
    if (target === path && bytes.length)
      writes.push({
        text: new TextDecoder().decode(bytes),
        flushed: options?.flush === true,
      });
    return write(target, bytes, options);
  };
  IOUtils.writeUTF8 = (target, text, options) => {
    if (target === path && text)
      writes.push({ text, flushed: options?.flush === true });
    return writeUTF8(target, text, options);
  };
  try {
    await action();
    return writes;
  } finally {
    IOUtils.write = write;
    IOUtils.writeUTF8 = writeUTF8;
  }
}

describe("Paper data: Zotero environment and log writes", function () {
  this.timeout(120_000);

  afterEach(cleanup);

  it("uses Zotero's data directory, clock and UUID service", function () {
    const live = defaultPaperEnvironment();
    assert.equal(
      live.directory,
      PathUtils.join(Zotero.DataDirectory.dir, "zotero-craft"),
    );
    const before = Date.now();
    const time = live.now();
    assert.isAtLeast(time, before);
    assert.isAtMost(time, Date.now());
    const ids = [live.randomId(), live.randomId()];
    for (const id of ids)
      assert.match(
        id,
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    assert.notEqual(ids[0], ids[1]);
  });

  it("writes and flushes a complete paper act in the same I/O call", async function () {
    const env = await environment();
    const { store } = await prepared(env);
    const writes = await watchLog(env, () => submit(store));
    assert.deepEqual(writes, [
      { text: line((await acts(env)).at(-1)!), flushed: true },
    ]);
  });

  it("flushes the bytes that seal and replace a torn log line, including the whole repaired act", async function () {
    const env = await environment();
    const { store } = await prepared(env);
    await submit(store);
    const original = await acts(env);
    await close(store);
    const log = file(env, "log");
    const bytes = await IOUtils.read(log);
    await IOUtils.write(log, bytes.slice(0, -1));
    const writes = await watchLog(env, async () => close(await open(env)));
    assert.deepEqual(await acts(env), original);
    assert.isNotEmpty(writes);
    assert.isTrue(
      writes.every(({ flushed }) => flushed),
      "all bytes were written with flush: true",
    );
    assert.isTrue(
      writes.some(({ text }) => text.includes(line(original.at(-1)!))),
      "one write contains the full repaired act",
    );
  });
});

import { assert } from "chai";
import { zoteroPictures } from "../src/modules/paperData/zoteroPictures";
import {
  colors,
  drawn,
  markedPdf,
  md5,
  observePictureConsole,
  pictureFixtures,
  pictureReply,
  pixels,
} from "./paperPictureFixtures";
import { gate, latch, pageRequest, tool, within } from "./paperServiceFixtures";
import { realDelay } from "./testClock";

type WorkerConstructor = new (
  url: string,
  options?: { type?: string },
) => { terminate(): void };
type WorkerRun = {
  url: string;
  started: number;
  ended: number | null;
  end(): void;
};

function observeWorkers(address: (url: string) => string = (url) => url) {
  const host = globalThis as unknown as { ChromeWorker: WorkerConstructor };
  const Native = host.ChromeWorker;
  const runs: WorkerRun[] = [];
  host.ChromeWorker = new Proxy(Native, {
    construct(target, args: ConstructorParameters<WorkerConstructor>) {
      const [url, options] = args;
      const worker = new target(address(url), options);
      const terminate = worker.terminate.bind(worker);
      const run: WorkerRun = {
        url,
        started: performance.now(),
        ended: null,
        end: terminate,
      };
      worker.terminate = () => {
        run.ended = performance.now();
        terminate();
      };
      runs.push(run);
      return worker;
    },
  });
  return {
    runs,
    restore() {
      host.ChromeWorker = Native;
      for (const run of runs) if (run.ended === null) run.end();
    },
  };
}

const hang = "export {}; for (;;) {}";

function holdFileRead(path: string, active = () => true) {
  const read = IOUtils.read;
  const pause = gate();
  const returned = latch();
  const reads: string[] = [];
  let held = false;
  IOUtils.read = async (file, options) => {
    if (active()) {
      reads.push(file);
      if (file === path && !held) {
        held = true;
        const bytes = await read.call(IOUtils, file, options);
        await pause.hold();
        returned.release();
        return bytes;
      }
    }
    return read.call(IOUtils, file, options);
  };
  return {
    entered: pause.entered,
    release: pause.release,
    reads,
    async deliverLate() {
      pause.release();
      await within(returned.pending, "late bytes returned");
      await realDelay(30);
    },
    restore() {
      IOUtils.read = read;
      pause.release();
    },
  };
}

const fixtures = pictureFixtures();

describe("Page pictures: worker and service lifetime", function () {
  this.timeout(20_000);

  afterEach(fixtures.cleanup);

  it("times out a hung module outside the worker and gives the queued page a fresh worker", async function () {
    const file = await fixtures.item(markedPdf());
    const script = await fixtures.moduleFile(hang);
    const limit = 2000;
    let drawingModule: string | undefined;
    let launches = 0;
    const workers = observeWorkers((url) => {
      // Only the first job uses the hung module. The retry uses Zotero's normal drawing entry point.
      return url === script && ++launches > 1 ? drawingModule! : url;
    });
    try {
      const normal = fixtures.track(zoteroPictures());
      const baseline = await normal.draw(file.path, file.key, 1);
      assert.isOk(baseline && !("failed" in baseline));
      assert.lengthOf(workers.runs, 1);
      drawingModule = workers.runs[0].url;
      assert.isNotNull(
        workers.runs[0].ended,
        "completed drawing terminated its worker",
      );
      const pictures = fixtures.track(zoteroPictures({ limit, script }));
      const f = await fixtures.service(pictures, [file.path]);
      const first = f.send(file.request());
      void first.catch(() => {});
      let second: typeof first | undefined;
      try {
        await untilWorkerStarts(workers.runs, script);
        second = f.send(file.request());
        void second.catch(() => {});
        assert.deepEqual(tool(await first, true), { refused: "not-drawn" });
        assert.isAtLeast(
          performance.now() - workers.runs[1].started,
          limit - 200,
        );
        const answer = pictureReply(await second);
        (await pixels(answer.picture))(0.2, 0.2, colors.red);
        assert.lengthOf(workers.runs, 3);
        assert.isNotNull(
          workers.runs[1].ended,
          "watchdog terminated the hung worker",
        );
        assert.isNotNull(
          workers.runs[2].ended,
          "queued drawing terminated its worker",
        );
      } finally {
        pictures.stop();
        await Promise.allSettled([first, second]);
      }
    } finally {
      workers.restore();
    }
  });

  it("gives the waiting draw its own full timeout and works again after stop", async function () {
    const file = await fixtures.item(markedPdf());
    const script = await fixtures.moduleFile(hang);
    const limit = 1000;
    const pictures = fixtures.track(zoteroPictures({ limit, script }));
    const workers = observeWorkers();
    const answers = [
      pictures.draw(file.path, file.key, 1),
      pictures.draw(file.path, file.key, 1),
    ];
    try {
      for (const result of await within(
        Promise.all(answers),
        "both watchdogs",
        7000,
      ))
        assert.deepEqual(
          result && "failed" in result ? result.failed : result,
          "page",
        );
      const runs = workers.runs.filter((run) => run.url === script);
      assert.lengthOf(runs, 2);
      assert.isAtLeast(runs[1].started - runs[0].started, limit - 200);
      for (const run of runs) {
        assert.isNotNull(run.ended);
        assert.isAtLeast(run.ended! - run.started, limit - 200);
      }
      assert.isAtLeast(runs[1].started, runs[0].ended!);
      pictures.stop();
      const restartedAt = performance.now();
      const next = pictures.draw(file.path, file.key, 1);
      answers.push(next);
      const result = await within(next, "draw after stop");
      assert.equal(result && "failed" in result ? result.failed : null, "page");
      assert.isAtLeast(performance.now() - restartedAt, limit - 100);
    } finally {
      pictures.stop();
      workers.restore();
      await Promise.allSettled(answers);
    }
  });

  it("reports a module that cannot start as a redacted internal error and leaves text available", async function () {
    const file = await fixtures.item(markedPdf());
    const control = new ChromeWorker(
      await fixtures.moduleFile("export {}; postMessage('ready');"),
      { type: "module" },
    );
    try {
      const message = new Promise<unknown>((resolve, reject) => {
        control.onmessage = (event) => resolve((event as MessageEvent).data);
        control.onerror = (event) =>
          reject(new Error((event as ErrorEvent).message));
      });
      assert.equal(await within(message, "resource module startup"), "ready");
    } finally {
      control.terminate();
    }
    const script = await fixtures.moduleFile(
      "import './PRIVATE_MISSING_MODULE.mjs';",
    );
    const pictures = fixtures.track(zoteroPictures({ limit: 2000, script }));
    const f = await fixtures.service(pictures, [file.path]);
    const response = await f.send(file.request());
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(response.body), {
      jsonrpc: "2.0",
      id: 0,
      error: { code: -32603, message: "Internal error" },
    });
    assert.lengthOf(f.notes, 1);
    const [note] = f.notes;
    assert.deepEqual(note, {
      at: new Date(note.at).toISOString(),
      client: "Claude",
      what: "see_page",
      outcome: "failed",
    });
    tool(await f.send(pageRequest(file.parent.key, file.key)));
  });

  it("redacts a module that throws on a draw message and draws on the next call", async function () {
    const file = await fixtures.item(markedPdf());
    const marker = Services.uuid.generateUUID().toString();
    const privateWords = "Unpublished laboratory notes";
    const privateText = privateWords + " " + marker;
    const script = await fixtures.moduleFile(
      "export {}; self.onmessage = () => { throw new Error(" +
        JSON.stringify(privateText) +
        "); };",
    );
    let drawingModule: string | undefined;
    let launches = 0;
    const workers = observeWorkers((url) =>
      url === script && ++launches > 1 ? drawingModule! : url,
    );
    const leaked: string[] = [];
    const stopListening = observePictureConsole((message) => {
      if (message.includes(privateWords) || message.includes(marker))
        leaked.push(message);
    });
    try {
      const baseline = fixtures.track(zoteroPictures());
      drawn(await baseline.draw(file.path, file.key, 1));
      assert.lengthOf(workers.runs, 1);
      drawingModule = workers.runs[0].url;
      const pictures = fixtures.track(zoteroPictures({ limit: 3000, script }));
      const f = await fixtures.service(pictures, [file.path]);
      const response = await f.send(file.request());
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(response.body), {
        jsonrpc: "2.0",
        id: 0,
        error: { code: -32603, message: "Internal error" },
      });
      const crash = workers.runs.find((run) => run.url === script);
      assert.exists(crash);
      assert.isNotNull(crash!.ended);
      const { picture } = pictureReply(await f.send(file.request()));
      (await pixels(picture))(0.2, 0.2, colors.red);
      assert.deepEqual(
        f.notes.map(({ outcome }) => outcome),
        ["failed", "answered"],
      );
      const log = JSON.stringify(f.notes);
      assert.notInclude(log, privateWords);
      assert.notInclude(log, marker);
      await realDelay(30);
      assert.deepEqual(leaked, []);
    } finally {
      stopListening();
      workers.restore();
    }
  });

  it("does not hash or read a second paper until its service draw reaches the front of the queue", async function () {
    const first = await fixtures.item(markedPdf("red"), "FIRST_DRAW");
    const bytes = markedPdf("blue");
    const second = await fixtures.item(bytes, "QUEUED_DRAW");
    const pictures = fixtures.track(zoteroPictures());
    const entered = latch();
    const hashed: string[] = [];
    const f = await fixtures.service(
      {
        stop: () => pictures.stop(),
        draw(...args) {
          if (args[0] === second.path) entered.release();
          return pictures.draw(...args);
        },
      },
      [first.path, second.path],
      (parts) => {
        const text = parts.text;
        parts.text = {
          ...text,
          md5(...args) {
            hashed.push(args[0]);
            return text.md5(...args);
          },
        };
      },
    );
    const activeRead = holdFileRead(first.filePath);
    const utilities = Zotero.Utilities.Internal;
    const md5Async = utilities.md5Async;
    const nativeHashes: string[] = [];
    const pending = f.send(first.request());
    void pending.catch(() => {});
    let queued: typeof pending | undefined;
    try {
      utilities.md5Async = (file, base64) => {
        const path =
          typeof file === "string"
            ? file
            : "path" in file
              ? file.path
              : undefined;
        if (typeof path === "string") nativeHashes.push(path);
        return md5Async.call(utilities, file, base64);
      };
      await activeRead.entered();
      queued = f.send(second.request());
      void queued.catch(() => {});
      await within(entered.pending, "second request reached the drawing queue");
      await realDelay(30);
      assert.notInclude(hashed, second.path, "no hash for the waiting paper");
      assert.notInclude(
        nativeHashes,
        second.filePath,
        "no Zotero hash for the waiting file",
      );
      assert.notInclude(
        activeRead.reads,
        second.filePath,
        "no read for the waiting paper",
      );
      activeRead.release();
      const initial = pictureReply(await pending);
      (await pixels(initial.picture))(0.2, 0.2, colors.red);
      const next = pictureReply(await queued);
      assert.deepEqual(next.answer.pdf, { key: second.key, md5: md5(bytes) });
      (await pixels(next.picture))(0.8, 0.8, colors.blue);
      assert.include(
        activeRead.reads,
        second.filePath,
        "file read on its turn",
      );
      assert.include(hashed, second.path, "hash compared at release");
      assert.include(
        nativeHashes,
        second.filePath,
        "Zotero hashed the file at release",
      );
    } finally {
      utilities.md5Async = md5Async;
      activeRead.restore();
      pictures.stop();
      await Promise.allSettled([pending, queued]);
    }
  });

  it("does not enter the drawer when a library lookup resumes after service close", async function () {
    const file = await fixtures.item(markedPdf());
    const pictures = fixtures.track(zoteroPictures());
    const pause = gate();
    const resumed = latch();
    let draws = 0;
    const f = await fixtures.service(
      {
        stop: () => pictures.stop(),
        draw(...args) {
          draws++;
          return pictures.draw(...args);
        },
      },
      [file.path],
      (parts) => {
        const library = parts.library;
        parts.library = {
          ...library,
          async paper(path) {
            const paper = await library.paper(path);
            if (path === file.path) {
              await pause.hold();
              resumed.release();
            }
            return paper;
          },
        };
      },
    );
    const workers = observeWorkers();
    const pending = f.send(file.request());
    void pending.catch(() => {});
    try {
      await pause.entered();
      assert.equal(
        await within(
          f.service.close(2000),
          "close while library lookup waits",
          3000,
        ),
        "closed",
      );
      const response = await pending;
      assert.equal(response.status, 503);
      assert.equal(response.bodyBytes, "");
      pause.release();
      await within(resumed.pending, "library lookup resumed");
      await realDelay(150);
      assert.equal(draws, 0);
      assert.isEmpty(workers.runs);
    } finally {
      pause.release();
      await Promise.allSettled([pending]);
      workers.restore();
    }
  });

  it("times out a pending file read as an internal error and draws the queued page", async function () {
    const first = await fixtures.item(markedPdf("red"), "HANGING_READ");
    const bytes = markedPdf("blue");
    const next = await fixtures.item(bytes, "NEXT_READ");
    const limit = 2000;
    const pictures = fixtures.track(zoteroPictures({ limit }));
    let started: number | undefined;
    const entered = latch();
    const f = await fixtures.service(
      {
        stop: () => pictures.stop(),
        draw(paper, pdf, page) {
          if (paper === first.path) started = performance.now();
          else entered.release();
          return pictures.draw(paper, pdf, page);
        },
      },
      [first.path, next.path],
    );
    const workers = observeWorkers();
    const hanging = holdFileRead(first.filePath, () => started !== undefined);
    let answered = false;
    const request = f.send(first.request()).finally(() => {
      answered = true;
    });
    void request.catch(() => {});
    let queued: typeof request | undefined;
    try {
      await hanging.entered();
      queued = f.send(next.request());
      void queued.catch(() => {});
      await within(
        entered.pending,
        "second draw reached the queue before the watchdog",
        limit,
      );
      assert.isFalse(
        answered,
        "the second draw arrives while the first is pending",
      );
      const response = await within(
        request,
        "read timeout response",
        limit + 1000,
      );
      assert.isAtLeast(performance.now() - started!, limit - 100);
      assert.equal(response.status, 200);
      assert.deepEqual(JSON.parse(response.body), {
        jsonrpc: "2.0",
        id: 0,
        error: { code: -32603, message: "Internal error" },
      });
      const { answer, picture } = pictureReply(await queued);
      assert.deepEqual(answer.pdf, { key: next.key, md5: md5(bytes) });
      const at = await pixels(picture);
      at(0.2, 0.2, colors.white);
      at(0.8, 0.8, colors.blue);
      const launches = workers.runs.length;
      await hanging.deliverLate();
      assert.lengthOf(
        workers.runs,
        launches,
        "late bytes did not start a worker",
      );
      assert.sameMembers(
        f.notes.map(({ outcome }) => outcome),
        ["failed", "answered"],
      );
    } finally {
      pictures.stop();
      hanging.restore();
      await Promise.allSettled([request, queued]);
      workers.restore();
    }
  });

  it("rejects an active read and a waiting draw on stop, even if bytes arrive late", async function () {
    const first = await fixtures.item(markedPdf("red"), "STOPPED_READ");
    const bytes = markedPdf("blue");
    const next = await fixtures.item(bytes, "READ_AFTER_STOP");
    const pictures = fixtures.track(zoteroPictures({ limit: 8000 }));
    const workers = observeWorkers();
    const hanging = holdFileRead(first.filePath);
    const active = pictures.draw(first.path, first.key, 1);
    void active.catch(() => {});
    let queued: typeof active | undefined;
    try {
      await hanging.entered();
      queued = pictures.draw(next.path, next.key, 1);
      pictures.stop();
      const outcomes = await within(
        Promise.allSettled([active, queued]),
        "stop while reading",
        2000,
      );
      assert.deepEqual(
        outcomes.map(({ status }) => status),
        ["rejected", "rejected"],
      );
      assert.notInclude(
        hanging.reads,
        next.filePath,
        "stopped queued draw never read its file",
      );
      const launches = workers.runs.length;
      await hanging.deliverLate();
      assert.notInclude(
        hanging.reads,
        next.filePath,
        "late bytes did not start the stopped queued read",
      );
      assert.lengthOf(
        workers.runs,
        launches,
        "late bytes did not start a worker",
      );
      const picture = drawn(await pictures.draw(next.path, next.key, 1));
      assert.equal(picture.md5, md5(bytes));
      const at = await pixels(picture);
      at(0.2, 0.2, colors.white);
      at(0.8, 0.8, colors.blue);
    } finally {
      pictures.stop();
      hanging.restore();
      await Promise.allSettled([active, queued]);
      workers.restore();
    }
  });

  it("stops a draw after its file read resolves but before its continuation runs", async function () {
    const bytes = markedPdf();
    const file = await fixtures.item(bytes);
    const pictures = fixtures.track(zoteroPictures());
    const workers = observeWorkers();
    const read = IOUtils.read;
    const entered = latch();
    const held = Promise.withResolvers<typeof bytes>();
    IOUtils.read = (path, options) => {
      if (path !== file.filePath) return read.call(IOUtils, path, options);
      entered.release();
      return held.promise;
    };
    const drawing = pictures.draw(file.path, file.key, 1);
    const settled = Promise.allSettled([drawing]);
    try {
      await within(entered.pending, "draw reached the held file read");
      // Resolve the read itself and stop before its continuation can run.
      held.resolve(bytes);
      pictures.stop();
      await realDelay(50);
      assert.isEmpty(workers.runs, "stop prevented worker construction");
      const [outcome] = await within(settled, "stopped draw rejected", 2000);
      assert.equal(outcome.status, "rejected");
    } finally {
      pictures.stop();
      held.resolve(bytes);
      IOUtils.read = read;
      await settled;
      workers.restore();
    }
  });

  it("closes with one worker running and one request queued, then a new service draws", async function () {
    const file = await fixtures.item(markedPdf());
    const script = await fixtures.moduleFile(hang);
    const pictures = fixtures.track(zoteroPictures({ limit: 5000, script }));
    const entered = [latch(), latch()];
    const pendingDraws: ReturnType<typeof pictures.draw>[] = [];
    const workers = observeWorkers();
    try {
      const f = await fixtures.service(
        {
          stop: () => pictures.stop(),
          draw(...args) {
            const pending = pictures.draw(...args);
            void pending.catch(() => {});
            entered[pendingDraws.length].release();
            pendingDraws.push(pending);
            return pending;
          },
        },
        [file.path],
      );
      const calls = [f.send(file.request())];
      void calls[0].catch(() => {});
      try {
        await within(entered[0].pending, "first draw entered");
        calls.push(f.send(file.request()));
        void calls[1].catch(() => {});
        await within(entered[1].pending, "second draw queued");
        // The file read is asynchronous, so wait until the native worker has actually started.
        await untilWorkerStarts(workers.runs, script);
        assert.lengthOf(
          workers.runs.filter((run) => run.url === script),
          1,
        );
        assert.equal(
          await within(f.service.close(2000), "service close", 3000),
          "closed",
        );
        const replies = await within(
          Promise.all(calls),
          "both wire replies",
          3000,
        );
        for (const reply of replies) {
          assert.equal(reply.status, 503);
          assert.equal(reply.bodyBytes, "");
        }
        assert.deepEqual(
          (
            await within(
              Promise.allSettled(pendingDraws),
              "both draws stop",
              3000,
            )
          ).map(({ status }) => status),
          ["rejected", "rejected"],
        );
        const made = workers.runs.filter((run) => run.url === script);
        assert.lengthOf(made, 1, "closing does not start the queued worker");
        assert.isNotNull(made[0].ended, "close terminated the active worker");
      } finally {
        pictures.stop();
        await Promise.allSettled([...calls, ...pendingDraws]);
      }
    } finally {
      workers.restore();
    }
    const restarted = await fixtures.service(fixtures.track(zoteroPictures()), [
      file.path,
    ]);
    (await pixels(pictureReply(await restarted.send(file.request())).picture))(
      0.2,
      0.2,
      colors.red,
    );
  });
});

async function untilWorkerStarts(runs: WorkerRun[], script: string) {
  const end = performance.now() + 6000;
  while (!runs.some((run) => run.url === script) && performance.now() < end)
    await realDelay(10);
  assert.isTrue(
    runs.some((run) => run.url === script),
    "the fixture worker started",
  );
}

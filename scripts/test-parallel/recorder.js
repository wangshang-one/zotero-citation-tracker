// Runs inside Zotero, in the test window, before the first test of
// npm run test:parallel. It keeps the cases of this part and writes the plan and
// each result with its reason into a file, one JSON value per line. The
// scaffold's own reporter loses most failures and does not notice a Zotero that
// ends early.
const { IOUtils, Mocha, Services } = globalThis;
const file = Services.env.get("TEST_RECORD");
const [part, parts] = Services.env.get("TEST_PART").split("/").map(Number);
// Tests replace functions of IOUtils for a while.
const append = IOUtils.writeUTF8.bind(IOUtils);
const record = (entry) =>
  append(file, JSON.stringify(entry) + "\n", { mode: "append" });

function shown(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** What an error names as its causes, the nearest first. */
function causes(error) {
  const found = [];
  try {
    for (
      let cause = error.cause;
      cause && found.length < 5;
      cause = cause.cause
    )
      found.push(`${cause}\n${cause.stack ?? ""}`.trim());
  } catch {
    // A cause that cannot be shown must not cost the result.
  }
  return found;
}

const { prototype } = Mocha.Runner;
const { run } = prototype;
prototype.run = function (...args) {
  const tests = [];
  let count = 0;
  const keep = (suite) => {
    suite.tests = suite.tests.filter(() => count++ % parts === part);
    tests.push(...suite.tests);
    suite.suites.forEach(keep);
  };
  // The one test of the root suite says that every file has loaded: all parts
  // keep it.
  tests.push(...this.suite.tests);
  this.suite.suites.forEach(keep);
  const planned = tests.map((test) => test.fullTitle());
  record({ planned });
  const add = (state) => (test, error) =>
    record({
      state,
      index: tests.indexOf(test), // -1: a hook
      name: test.fullTitle(),
      ...(error && {
        reason: String(error.message ?? error),
        expected: shown(error.expected),
        actual: shown(error.actual),
        stack: error.stack,
        causes: causes(error),
      }),
    });
  this.on("pass", add("passed"));
  this.on("fail", add("failed"));
  this.on("pending", add("pending"));
  this.on("end", () => record({ end: true }));
  return run.apply(this, args);
};

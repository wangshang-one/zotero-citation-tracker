import { assert } from "chai";
import { zoteroFigureOutput } from "../src/modules/paperData/zoteroFigure";
import { rejection } from "./paperDataFixtures";
import { endWindow, startWindow } from "./paperViewFixture";

const CONTRACT = "@mozilla.org/filepicker;1";
const KINDS = ["svg", "png"] as const;
type Kind = (typeof KINDS)[number];
/** Long enough to be written in more than one piece. */
const NEW = Uint8Array.from({ length: 300_000 }, (_, n) => (n * 7) % 251);
/** What an old file holds: each its own name, so that none can stand for another. */
const old = (name: string) => new TextEncoder().encode(`the old ${name}`);

/** What the user does in the dialog, and what was asked of it. */
interface Dialog {
  path: string;
  result: "returnOK" | "returnCancel" | "returnReplace";
  /** What happens before the dialog has given its answer. */
  meanwhile(): Promise<unknown>;
  asked: { name: string; mode: number }[];
}

/**
 * When the chosen name is taken, before the dialog, while it is open or when it has given its
 * answer, and what that is.
 */
const TAKINGS = [
  ["before", "returnReplace"],
  ["before", "returnOK"],
  ["during", "returnOK"],
  ["during", "returnReplace"],
  ["after", "returnOK"],
  ["after", "returnReplace"],
] as const;
/** The names that are taken, first the one that the user chooses, and that of the new file. */
const NAMES: [string[], string][] = [
  [["Figure"], "Figure (2)"],
  [["Figure", "Figure (2)"], "Figure (3)"],
  [["Figure", "Figure (2)", "Figure (3)"], "Figure (4)"],
  // The first free one, and not the one after the last.
  [["Figure", "Figure (3)"], "Figure (2)"],
  // What stands after the first dot is not the ending.
  [["Yb lasers 1.5 um"], "Yb lasers 1.5 um (2)"],
];

/**
 * The dialog of Windows cannot be used by a test: one of the test is registered in its place, as
 * the tests of Firefox do it. Gives the function that puts the real one back.
 */
function replaceDialog(dialog: Dialog): () => void {
  const picker = () => {
    let mode = -1;
    const own = {
      QueryInterface: ChromeUtils.generateQI(["nsIFilePicker"]),
      ...Object.fromEntries(
        [
          ...["modeOpen", "modeSave", "modeGetFolder", "modeOpenMultiple"],
          ...["returnOK", "returnCancel", "returnReplace"],
          ...["filterAll", "filterImages", "filterXML"],
        ].map((name) => [
          name,
          (Ci.nsIFilePicker as unknown as Record<string, number>)[name],
        ]),
      ),
      ...{ defaultString: "", defaultExtension: "", okButtonLabel: "" },
      ...{ filterIndex: 0, addToRecentDocs: false, displayDirectory: null },
      displaySpecialDirectory: "",
      init(_context: unknown, _title: string, asked: number) {
        mode = asked;
      },
      get mode() {
        return mode;
      },
      isModeSupported: async () => true,
      appendFilter() {},
      appendFilters() {},
      appendRawFilter() {},
      get file() {
        return Zotero.File.pathToFile(dialog.path);
      },
      get fileURL() {
        return Services.io.newFileURI(Zotero.File.pathToFile(dialog.path));
      },
      open(callback: unknown) {
        dialog.asked.push({ name: own.defaultString, mode });
        const result = (Ci.nsIFilePicker as unknown as Record<string, number>)[
          dialog.result
        ];
        // A function, or an object with one, as XPConnect hands it on.
        const done = callback as ((result: number) => void) & {
          done?: (result: number) => void;
        };
        void dialog.meanwhile().then(() => {
          if (done.done) done.done(result);
          else done(result);
        });
      },
    };
    return own;
  };
  const factory = {
    QueryInterface: ChromeUtils.generateQI(["nsIFactory"]),
    createInstance: (iid: unknown) =>
      (
        picker() as unknown as { QueryInterface(iid: unknown): unknown }
      ).QueryInterface(iid),
  } as unknown as nsIFactory;
  const registrar = Components.manager.QueryInterface!(
    Ci.nsIComponentRegistrar,
  );
  const real = registrar.contractIDToCID(CONTRACT);
  const own = Services.uuid.generateUUID();
  registrar.registerFactory(own, "", CONTRACT, factory);
  return () => {
    registrar.unregisterFactory(own, factory);
    // Without a factory the name leads to the class that is there already.
    registrar.registerFactory(real, "", CONTRACT, null as never);
  };
}

type Write = typeof IOUtils.write;
/** Another `IOUtils.write` for this folder alone. Gives the function that puts the real one back. */
function replaceWrite(folder: string, by: (real: Write) => Write): () => void {
  const { write } = IOUtils;
  const own = by(write);
  IOUtils.write = (path, bytes, options) =>
    (path.startsWith(folder) ? own : write)(path, bytes, options);
  return () => {
    IOUtils.write = write;
  };
}

/**
 * Another program that makes something after the answer of the dialog and before the figure is
 * written cannot be met in time by a test. So `IOUtils.write` is replaced: at the first write into
 * the folder `come` makes it there, and then that write and all others are the real ones, with what
 * was asked of them.
 */
const comeLate = (folder: string, come: (real: Write) => Promise<void>) =>
  replaceWrite(folder, (real) => {
    let came: Promise<void> | undefined;
    return async (path, bytes, options) => {
      await (came ??= come(real));
      return real(path, bytes, options);
    };
  });

/**
 * A thousand names that are taken: `IOUtils.write` is replaced and says of every name in the folder
 * that it is, as the real one does, except of `free`, which is really written. Who goes on for ever
 * would let nothing else run in Zotero, not even the time limit of the test: far beyond the last
 * name another failure ends it.
 */
function takeAll(folder: string, free?: string) {
  const tried: string[] = [];
  const putBack = replaceWrite(
    folder,
    (real) => async (path, bytes, options) => {
      const name = PathUtils.filename(path);
      tried.push(name);
      if (name === free) return real(path, bytes, options);
      throw tried.length > 1100
        ? new DOMException("The test ends it here", "NotAllowedError")
        : new DOMException(
            "Could not write to the file: it is there already",
            "NoModificationAllowedError",
          );
    },
  );
  return { tried, putBack };
}

/**
 * A disk that is full in the middle of a file cannot be made here. In its place the first write
 * that makes a file in this folder really writes only so many bytes and then fails; one that makes
 * none fails as it does by itself, and every other goes on, so that a further name that is tried
 * leaves a file. `kept` null: it fails before it makes a file. `blind`: from then on nobody can
 * look what stands in the folder. The errors are made up by the test.
 */
function breakWrite(folder: string, kept: number | null, blind = false) {
  const { write, stat, exists } = IOUtils;
  const broken: string[] = [];
  const putBack = () => {
    Object.assign(IOUtils, { write, stat, exists });
  };
  const look =
    <T>(real: (path: string) => Promise<T>) =>
    async (path: string) => {
      if (broken.length && path.startsWith(folder))
        throw new DOMException(
          "Could not look at the file (NS_ERROR_FILE_ACCESS_DENIED)",
          "NotAllowedError",
        );
      return real(path);
    };
  if (blind) Object.assign(IOUtils, { stat: look(stat), exists: look(exists) });
  IOUtils.write = async (path, bytes, options) => {
    if (broken.length || !path.startsWith(folder))
      return write(path, bytes, options);
    if (kept !== null) await write(path, bytes.slice(0, kept), options);
    else if (await exists(path)) return write(path, bytes, options);
    broken.push(PathUtils.filename(path));
    throw new DOMException(
      "Could not write to the file (NS_ERROR_FILE_NO_DEVICE_SPACE)",
      "NotReadableError",
    );
  };
  return { broken, putBack };
}

/** Real files in a folder of the test (decision 18 of the chart, its test 14). */
describe("Paper data: the file of a figure", function () {
  this.timeout(30_000);
  // The title of the dialog is a text of the add-on.
  before(startWindow);

  after(endWindow);

  let folder: string;
  let dialog: Dialog;
  let putBack: (() => void) | undefined;

  beforeEach(async function () {
    folder = await IOUtils.createUniqueDirectory(
      PathUtils.tempDir,
      "zotero-craft-figure-test-",
    );
    dialog = {
      path: "",
      result: "returnOK",
      meanwhile: async () => {},
      asked: [],
    };
    putBack = replaceDialog(dialog);
  });

  afterEach(async function () {
    putBack?.();
    putBack = undefined;
    await IOUtils.remove(folder, { recursive: true, retryReadonly: true });
  });

  /** The folder has these files and nothing else, each byte for byte. */
  const holds = async (
    where: string,
    files: Record<string, Uint8Array>,
    label = "",
  ) => {
    const found = (await IOUtils.getChildren(where)).map((path) =>
      PathUtils.filename(path),
    );
    assert.sameMembers(found, Object.keys(files), label);
    for (const [name, bytes] of Object.entries(files)) {
      const held = await IOUtils.read(PathUtils.join(where, name));
      assert.equal(held.length, bytes.length, `${label} ${name}`);
      assert.isTrue(
        held.every((byte, n) => byte === bytes[n]),
        `${label} ${name}: byte for byte`,
      );
    }
  };
  const oldFiles = (names: string[]) =>
    Object.fromEntries(names.map((name) => [name, old(name)]));
  const put = async (
    where: string,
    files: Record<string, Uint8Array>,
    write: Write = IOUtils.write,
  ) => {
    for (const [name, bytes] of Object.entries(files))
      await write(PathUtils.join(where, name), bytes);
  };
  /** The dialog will name this file. */
  const choose = (name: string, result: Dialog["result"], where = folder) => {
    dialog.result = result;
    dialog.path = PathUtils.join(where, name);
    dialog.meanwhile = async () => {};
  };
  const save = (kind: Kind) =>
    zoteroFigureOutput(Zotero.getMainWindow().document).save(
      "Yb lasers",
      kind,
      NEW,
    );

  for (const kind of KINDS) {
    it(`makes a new file under the free name that the user chose, whole and alone: ${kind}`, async function () {
      const name = `Figure.${kind}`;
      // Names like it are not the same.
      const others = oldFiles([
        `Figure (2).${kind}`,
        `Figure.${kind === "svg" ? "png" : "svg"}`,
      ]);
      for (const files of [{}, others]) {
        await put(folder, files);
        choose(name, "returnOK");
        assert.deepEqual(await save(kind), {
          name,
          asChosen: true,
          whole: true,
        });
        await holds(folder, { ...files, [name]: NEW });
        await IOUtils.remove(PathUtils.join(folder, name));
      }
      assert.lengthOf(dialog.asked, 2, "the user is asked once each time");
      for (const asked of dialog.asked) {
        assert.equal(asked.name.replace(/\.(?:svg|png)$/, ""), "Yb lasers");
        assert.equal(asked.mode, Ci.nsIFilePicker.modeSave);
      }
    });

    it(`makes nothing when the user chooses no place: ${kind}`, async function () {
      const name = `Figure.${kind}`;
      choose(name, "returnCancel");
      assert.isNull(await save(kind));
      await holds(folder, {});
      // Nor beside a file that was named before the dialog was closed.
      const files = oldFiles([name]);
      await put(folder, files);
      assert.isNull(await save(kind));
      await holds(folder, files);
    });

    for (const [when, result] of TAKINGS)
      it(`makes a new file beside those that have come ${when} the dialog, and changes none, at ${result}: ${kind}`, async function () {
        for (const [n, [taken, free]] of NAMES.entries()) {
          const where = PathUtils.join(folder, String(n));
          await IOUtils.makeDirectory(where);
          const files = oldFiles(taken.map((name) => `${name}.${kind}`));
          const name = `${free}.${kind}`;
          choose(`${taken[0]}.${kind}`, result, where);
          if (when === "before") await put(where, files);
          if (when === "during") dialog.meanwhile = () => put(where, files);
          const putWriteBack =
            when === "after"
              ? comeLate(where, (write) => put(where, files, write))
              : () => {};
          let answer: Awaited<ReturnType<typeof save>>;
          try {
            answer = await save(kind);
          } finally {
            putWriteBack();
          }
          // The files first: they are what must not be lost.
          await holds(where, { ...files, [name]: NEW }, taken.join());
          assert.deepEqual(answer, { name, asChosen: false, whole: true });
        }
      });

    it(`takes the next name when a folder has come to the name and the writing is refused for another reason: ${kind}`, async function () {
      const folders = [`Figure.${kind}`, `Figure (2).${kind}`];
      const free = `Figure (3).${kind}`;
      const kept = oldFiles(["kept"]);
      for (const [n, result] of (
        ["returnOK", "returnReplace"] as const
      ).entries()) {
        const where = PathUtils.join(folder, String(n));
        await IOUtils.makeDirectory(where);
        choose(folders[0], result, where);
        // The real write is asked, and has to refuse the name of a folder. Where it says of the
        // folder that the name is taken, as of a file, the test puts "access denied" in place of
        // that, which a system can say of a folder too; any other error is the real one and stays.
        const refused: string[] = [];
        const { stat } = IOUtils;
        const refuse = replaceWrite(
          where,
          (real) => async (path, bytes, options) => {
            try {
              return await real(path, bytes, options);
            } catch (error) {
              const type = await stat(path).then(
                (found) => found.type,
                () => null,
              );
              if (type !== "directory") throw error;
              refused.push(PathUtils.filename(path));
              throw (error as DOMException).name ===
                "NoModificationAllowedError"
                ? new DOMException(
                    "Could not open the file (NS_ERROR_FILE_ACCESS_DENIED)",
                    "NotAllowedError",
                  )
                : error;
            }
          },
        );
        // The folders come when whoever looks beforehand has found nothing.
        const come = comeLate(where, async (write) => {
          for (const name of folders) {
            const path = PathUtils.join(where, name);
            await IOUtils.makeDirectory(path);
            await put(path, kept, write);
          }
        });
        try {
          assert.deepEqual(
            await save(kind),
            { name: free, asChosen: false, whole: true },
            result,
          );
        } finally {
          come();
          refuse();
        }
        assert.equal(refused[0], folders[0], "the refusal was met");
        for (const name of folders)
          await holds(PathUtils.join(where, name), kept, name);
        assert.sameMembers(
          (await IOUtils.getChildren(where)).map((path) =>
            PathUtils.filename(path),
          ),
          [...folders, free],
        );
        const made = await IOUtils.read(PathUtils.join(where, free));
        assert.equal(made.length, NEW.length);
        assert.isTrue(made.every((byte, at) => byte === NEW[at]));
      }
    });

    it(`tries each name up to "(1000)" once and in order, and rejects when none is free: ${kind}`, async function () {
      const name = `Figure.${kind}`;
      const files = oldFiles([name]);
      await put(folder, files);
      choose(name, "returnReplace");
      const { tried, putBack: end } = takeAll(folder);
      try {
        assert.exists(await rejection(() => save(kind)));
      } finally {
        end();
      }
      assert.lengthOf(tried, 1000, "the chosen name, and (2) to (1000)");
      assert.deepEqual(tried, [
        name,
        ...Array.from({ length: 999 }, (_, n) => `Figure (${n + 2}).${kind}`),
      ]);
      await holds(folder, files);
    });

    it(`takes "(1000)" when no other name is free: ${kind}`, async function () {
      const name = `Figure (1000).${kind}`;
      choose(`Figure.${kind}`, "returnReplace");
      const { tried, putBack: end } = takeAll(folder, name);
      try {
        assert.deepEqual(await save(kind), {
          name,
          asChosen: false,
          whole: true,
        });
      } finally {
        end();
      }
      assert.lengthOf(tried, 1000);
      await holds(folder, { [name]: NEW });
    });

    for (const result of ["returnOK", "returnReplace"] as const)
      it(`puts nothing into folders that have the names, and makes the file beside them, at ${result}: ${kind}`, async function () {
        const folders = [`Figure.${kind}`, `Figure (2).${kind}`];
        const kept = oldFiles(["kept"]);
        for (const [n, name] of folders.entries()) {
          const path = PathUtils.join(folder, name);
          await IOUtils.makeDirectory(path);
          await put(path, kept);
          choose(folders[0], result);
          const made = `Figure (${n + 2}).${kind}`;
          assert.deepEqual(await save(kind), {
            name: made,
            asChosen: false,
            whole: true,
          });
          for (const one of folders.slice(0, n + 1))
            await holds(PathUtils.join(folder, one), kept);
          // Taken away, it shows that nothing but the folders is left beside it.
          const file = PathUtils.join(folder, made);
          assert.equal((await IOUtils.stat(file)).size, NEW.length);
          await IOUtils.remove(file);
          assert.lengthOf(await IOUtils.getChildren(folder), n + 1);
        }
      });

    it(`rejects when there is no place to write in, and makes nothing: ${kind}`, async function () {
      // A file stands where the folder should be, which every system refuses.
      const files = oldFiles(["no folder"]);
      await put(folder, files);
      const where = PathUtils.join(folder, "no folder");
      for (const [n, result] of (
        ["returnOK", "returnReplace"] as const
      ).entries()) {
        choose(`Figure.${kind}`, result, where);
        assert.exists(await rejection(() => save(kind)), result);
        assert.lengthOf(dialog.asked, n + 1);
        await holds(folder, files, result);
      }
    });

    for (const after of ["nothing stands there", "nobody can look"] as const)
      it(`rejects, and tries no further name, when the writing fails and ${after}: ${kind}`, async function () {
        const blind = after === "nobody can look";
        const kept = blind ? NEW.length / 2 : null;
        const name = `Figure.${kind}`;
        for (const [n, taken] of [[], [name]].entries()) {
          const where = PathUtils.join(folder, String(n));
          await IOUtils.makeDirectory(where);
          const files = oldFiles(taken);
          await put(where, files);
          choose(name, "returnReplace", where);
          const tried = taken.length ? `Figure (2).${kind}` : name;
          const disk = breakWrite(where, kept, blind);
          try {
            assert.exists(await rejection(() => save(kind)));
          } finally {
            disk.putBack();
          }
          assert.deepEqual(disk.broken, [tried], "the write that was broken");
          // What was made stays, also when nobody could see it.
          await holds(
            where,
            kept === null ? files : { ...files, [tried]: NEW.slice(0, kept) },
          );
        }
      });

    for (const part of ["half of it", "nothing of it"] as const)
      it(`names the unfinished file, and leaves it, when only ${part} could be written: ${kind}`, async function () {
        const kept = part === "half of it" ? NEW.length / 2 : 0;
        const name = `Figure.${kind}`;
        const second = `Figure (2).${kind}`;
        for (const [n, taken] of [[], [name]].entries()) {
          const where = PathUtils.join(folder, String(n));
          await IOUtils.makeDirectory(where);
          const files = oldFiles(taken);
          await put(where, files);
          choose(name, "returnReplace", where);
          const made = taken.length ? second : name;
          const disk = breakWrite(where, kept);
          try {
            assert.deepEqual(await save(kind), {
              name: made,
              asChosen: !taken.length,
              whole: false,
            });
          } finally {
            disk.putBack();
          }
          assert.deepEqual(disk.broken, [made], "the write that was broken");
          await holds(where, { ...files, [made]: NEW.slice(0, kept) });
        }
      });
  }
});

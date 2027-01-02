import { assert } from "chai";
import { zoteroPictures } from "../src/modules/paperData/zoteroPictures";
import {
  annotatedPdf,
  colors,
  drawn,
  fractionalEdgePdf,
  layoutsPdf,
  markedPdf,
  md5,
  pictureFixtures,
  pictureLimits,
  pictureReply,
  pixels,
  sameTimeExchange,
} from "./paperPictureFixtures";

type FileStamp = Pick<FileInfo, "size" | "lastModified">;

const vanished = (error: unknown) =>
  DOMException.isInstance(error) && error.name === "NotFoundError";

async function snapshotFiles(folders: string[]) {
  const files = new Map<string, FileStamp>();
  async function visit(path: string) {
    try {
      const { type, size, lastModified } = await IOUtils.stat(path);
      if (type === "directory") {
        await Promise.all((await IOUtils.getChildren(path)).map(visit));
      } else if (type === "regular") {
        files.set(path, { size, lastModified });
      }
    } catch (error) {
      if (!vanished(error)) throw error;
    }
  }
  await Promise.all(folders.map(visit));
  return files;
}

async function paperFiles(
  folders: string[],
  before: ReadonlyMap<string, FileStamp>,
  marker: string,
  encoded: readonly string[],
  nativeTextFiles: ReadonlySet<string>,
) {
  const signatures = [
    [137, 80, 78, 71, 13, 10, 26, 10],
    [255, 216, 255],
    [37, 80, 68, 70, 45],
  ];
  const decoder = new TextDecoder();
  const leaks: string[] = [];
  for (const [path, { size, lastModified }] of await snapshotFiles(folders)) {
    const old = before.get(path);
    if (old && old.size === size && old.lastModified === lastModified) continue;
    const nativeText = nativeTextFiles.has(path);
    try {
      const bytes = await IOUtils.read(
        path,
        nativeText ? { maxBytes: 8 } : undefined,
      );
      const contents = nativeText ? "" : decoder.decode(bytes);
      if (
        signatures.some((signature) =>
          signature.every((byte, offset) => byte === bytes[offset]),
        ) ||
        path.includes(marker) ||
        contents.includes(marker) ||
        encoded.some((prefix) => contents.includes(prefix))
      )
        leaks.push(path);
    } catch (error) {
      if (!vanished(error)) throw error;
    }
  }
  return leaks.sort();
}

const base64Prefix = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes.subarray(0, 192)));

const fixtures = pictureFixtures();

describe("Page pictures: visible page and private output", function () {
  this.timeout(20_000);

  afterEach(fixtures.cleanup);

  it("draws a portrait, rotated page, landscape and raster with the right colors and orientation", async function () {
    const pdf = layoutsPdf();
    const file = await fixtures.item(pdf);
    const pictures = fixtures.track(zoteroPictures());
    for (const page of [1, 2, 3, 4]) {
      const picture = drawn(await pictures.draw(file.path, file.key, page));
      assert.equal(picture.count, 4);
      assert.equal(picture.md5, md5(pdf));
      assert.equal(picture.type, "image/png");
      pictureLimits(picture);
      const at = await pixels(picture);
      assert.closeTo(
        picture.width / picture.height,
        page === 1 ? 2 / 3 : 3 / 2,
        0.01,
      );
      if (page === 4) {
        at(0.25, 0.25, colors.red);
        at(0.75, 0.25, colors.green);
        at(0.25, 0.75, colors.blue);
        at(0.75, 0.75, colors.yellow);
      } else {
        at(page === 2 ? 0.8 : 0.2, 0.2, colors.red);
        at(page === 2 ? 0.2 : 0.8, 0.8, colors.blue);
        at(0.5, 0.5, page === 3 ? colors.green : colors.white);
      }
    }
  });

  it("draws a fractional edge mark in the last column and last row", async function () {
    const file = await fixtures.item(fractionalEdgePdf());
    const pictures = fixtures.track(zoteroPictures());
    const picture = drawn(await pictures.draw(file.path, file.key, 1));
    pictureLimits(picture);
    const at = await pixels(picture);
    // The outermost pixels are only partly covered by the edge strokes.
    at((picture.width - 0.5) / picture.width, 0.9, colors.blue, 120);
    at(0.9, (picture.height - 0.5) / picture.height, colors.blue, 120);
  });

  it("names and shows page three through the service", async function () {
    const pdf = layoutsPdf();
    const file = await fixtures.item(pdf);
    const f = await fixtures.service(fixtures.track(zoteroPictures()), [
      file.path,
    ]);
    const { answer, picture } = pictureReply(await f.send(file.request(3)));
    assert.equal(answer.page, 3);
    assert.equal(answer.count, 4);
    assert.deepEqual(answer.pdf, { key: file.key, md5: md5(pdf) });
    const at = await pixels(picture);
    at(0.2, 0.2, colors.red);
    at(0.5, 0.5, colors.green);
    at(0.8, 0.8, colors.blue);
  });

  it("draws the page while omitting a note with an explicit appearance", async function () {
    const file = await fixtures.item(annotatedPdf());
    const pictures = fixtures.track(zoteroPictures());
    const at = await pixels(drawn(await pictures.draw(file.path, file.key, 1)));
    at(0.2, 0.2, colors.red);
    for (const x of [0.37, 0.5, 0.63])
      for (const y of [0.36, 0.5, 0.64]) at(x, y, colors.white);
  });

  it("keeps sequential and overlapping answers separate and leaves only minimal request logs", async function () {
    const marker = Services.uuid
      .generateUUID()
      .toString()
      .replace(/[{}-]/g, "");
    const redPdf = markedPdf("red", "Red page " + marker);
    const bluePdf = markedPdf("blue", "Blue page " + marker);
    const red = await fixtures.item(redPdf, "PRIVATE_RED_" + marker);
    const blue = await fixtures.item(bluePdf, "PRIVATE_BLUE_" + marker);
    const f = await fixtures.service(fixtures.track(zoteroPictures()), [
      red.path,
      blue.path,
    ]);
    const folders = [
      ...new Set([
        PathUtils.profileDir,
        Zotero.DataDirectory.dir,
        f.env.directory,
      ]),
    ];
    // Zotero itself stores item titles and indexes PDF text in these files.
    const nativeTextFiles = new Set([
      ...["zotero.sqlite", "zotero.sqlite-wal", "zotero.sqlite-shm"].map(
        (name) => PathUtils.join(Zotero.DataDirectory.dir, name),
      ),
      ...[red, blue].map(({ filePath }) =>
        PathUtils.join(PathUtils.parent(filePath)!, ".zotero-ft-cache"),
      ),
    ]);
    const before = await snapshotFiles(folders);
    const encoded = [base64Prefix(redPdf), base64Prefix(bluePdf)];
    const first = await f.send(red.request());
    const second = await f.send(blue.request());
    const overlapping = await Promise.all([
      f.send(blue.request()),
      f.send(red.request()),
    ]);
    for (const [index, response] of [first, second, ...overlapping].entries()) {
      const isRed = index === 0 || index === 3;
      const { answer, picture } = pictureReply(response);
      encoded.push(base64Prefix(picture.bytes));
      assert.deepEqual(answer, {
        pdf: {
          key: (isRed ? red : blue).key,
          md5: md5(isRed ? redPdf : bluePdf),
        },
        count: 1,
        page: 1,
        width: picture.width,
        height: picture.height,
      });
      const at = await pixels(picture);
      at(0.2, 0.2, isRed ? colors.red : colors.white);
      at(0.8, 0.8, isRed ? colors.white : colors.blue);
    }
    assert.deepEqual(
      await paperFiles(folders, before, marker, encoded, nativeTextFiles),
      [],
    );
    assert.lengthOf(f.notes, 4);
    for (const note of f.notes) {
      assert.deepEqual(note, {
        at: new Date(note.at).toISOString(),
        client: "Claude",
        what: "see_page",
        outcome: "answered",
      });
    }
  });

  it("uses the file's current bytes after a same-size, same-time exchange", async function () {
    const oldBytes = markedPdf("red");
    const newBytes = markedPdf("blue");
    const file = await fixtures.item(oldBytes);
    const f = await fixtures.service(fixtures.track(zoteroPictures()), [
      file.path,
    ]);
    await IOUtils.setModificationTime(file.filePath, Date.UTC(2026, 0, 1));
    assert.equal(
      pictureReply(await f.send(file.request())).answer.pdf.md5,
      md5(oldBytes),
    );
    const replace = await sameTimeExchange(file.filePath, newBytes);
    await replace();
    const { answer, picture } = pictureReply(await f.send(file.request()));
    assert.equal(answer.pdf.md5, md5(newBytes));
    const at = await pixels(picture);
    at(0.2, 0.2, colors.white);
    at(0.8, 0.8, colors.blue);
  });
});

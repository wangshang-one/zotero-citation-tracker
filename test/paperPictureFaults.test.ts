import { assert } from "chai";
import { zoteroPictures } from "../src/modules/paperData/zoteroPictures";
import {
  colors,
  drawn,
  faultyPdf,
  knockoutPdf,
  markedPdf,
  md5,
  missingFontPdf,
  noisyScan,
  observePictureConsole,
  pdfFaults,
  pictureFixtures,
  pictureLimits,
  pixels,
} from "./paperPictureFixtures";
import { latch, tool, within } from "./paperServiceFixtures";

const fixtures = pictureFixtures();

describe("Page pictures: incomplete or oversized images", function () {
  this.timeout(15_000);

  afterEach(fixtures.cleanup);

  for (const fault of pdfFaults) {
    it("refuses " + fault + " and draws the adjacent page", async function () {
      const bytes = faultyPdf(fault);
      const file = await fixtures.item(bytes);
      const pictures = fixtures.track(zoteroPictures());
      assert.deepEqual(await pictures.draw(file.path, file.key, 1), {
        md5: md5(bytes),
        failed: "page",
      });
      const picture = drawn(await pictures.draw(file.path, file.key, 2));
      assert.equal(picture.count, 2);
      (await pixels(picture))(0.8, 0.8, colors.blue);
    });
  }

  it("keeps pdf.js diagnostics out of the console for refused and drawn pages", async function () {
    const nonce = Services.uuid.generateUUID().toString().replace(/[{}-]/g, "");
    const broken = await fixtures.item(markedPdf(), "BROKEN_" + nonce);
    const good = await fixtures.item(markedPdf(), "DRAWN_" + nonce);
    const start = "picture console probe start " + nonce;
    const end = "picture console probe end " + nonce;
    const script = await fixtures.moduleFile(
      "export {}; console.warn(" +
        JSON.stringify(start) +
        "); self.onmessage = () => console.warn(" +
        JSON.stringify(end) +
        ");",
    );
    const started = latch();
    const ended = latch();
    const leaked: string[] = [];
    const note = (message: string, warning: boolean) => {
      if (warning && message.includes(start)) started.release();
      else if (warning && message.includes(end)) ended.release();
      else if (
        message.includes(nonce) ||
        /pdf\.?js|pdf\.worker\.mjs|pageWorker\.mjs|Unable to decode|img_p\d+_\d+|JpegError|SOI not found|Font ".+" is not available/i.test(
          message,
        ) ||
        /(?:getOperatorList|getContentStream|handleTilingType|parseShading|_handleColorSpace) - ignoring/.test(
          message,
        ) ||
        /(?:file:\/|[A-Z]:[/\\]|\/(?:Users|home)\/)[^\r\n]*\.pdf\b/i.test(
          message,
        )
      ) {
        leaked.push(message);
      }
    };
    const stopListening = observePictureConsole(note);
    let probe: ChromeWorker | undefined;
    try {
      probe = new ChromeWorker(script, { type: "module" });
      await within(
        started.pending,
        "console listener heard a ChromeWorker warning",
      );
      const pictures = fixtures.track(zoteroPictures());
      // Import clean files so Zotero's import indexing does not generate the test warnings.
      await IOUtils.write(broken.filePath, faultyPdf("broken JPEG"));
      const refusal = await pictures.draw(broken.path, broken.key, 1);
      assert.equal(
        refusal && "failed" in refusal ? refusal.failed : null,
        "page",
      );
      await IOUtils.write(good.filePath, missingFontPdf("F9_" + nonce));
      assert.deepEqual(await pictures.draw(good.path, good.key, 1), {
        failed: "page",
        md5: md5(missingFontPdf("F9_" + nonce)),
      });
      await IOUtils.write(good.filePath, markedPdf("blue"));
      const at = await pixels(
        drawn(await pictures.draw(good.path, good.key, 1)),
      );
      at(0.8, 0.8, colors.blue);
      probe.postMessage(null);
      await within(
        ended.pending,
        "console listener heard the final worker warning",
      );
      assert.deepEqual(leaked, []);
    } finally {
      probe?.terminate();
      stopListening();
    }
  });

  it("draws the marked form in a knockout transparency group", async function () {
    const file = await fixtures.item(knockoutPdf());
    const pictures = fixtures.track(zoteroPictures());
    const at = await pixels(drawn(await pictures.draw(file.path, file.key, 1)));
    at(0.2, 0.2, colors.red);
    at(0.8, 0.8, colors.blue);
  });

  it("re-encodes a noisy scan as JPEG with its fine line and decimal point intact", async function () {
    const file = await fixtures.item(noisyScan(false));
    const pictures = fixtures.track(zoteroPictures());
    const picture = drawn(await pictures.draw(file.path, file.key, 1));
    assert.equal(picture.type, "image/jpeg");
    pictureLimits(picture);
    const at = await pixels(picture);
    at(0.5, 0.25, colors.black, 45);
    at(139.75 / 300, 1 - 70.75 / 200, colors.black, 45);
    at(139.75 / 300, 1 - 74 / 200, [215, 215, 215, 255], 45);
  });

  it("refuses a scan whose JPEG at page size exceeds the byte limit", async function () {
    const file = await fixtures.item(noisyScan(true));
    const f = await fixtures.service(fixtures.track(zoteroPictures()), [
      file.path,
    ]);
    assert.deepEqual(tool(await f.send(file.request()), true), {
      refused: "not-drawn",
    });
  });
});

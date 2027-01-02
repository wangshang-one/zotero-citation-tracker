import { assert } from "chai";
import {
  PICTURE_BYTES,
  PICTURE_SIDE,
  PICTURE_SQUARES,
  type Drawn,
  type PagePicture,
  type PaperPictures,
  type PaperServiceParts,
  type PictureAnswer,
} from "../src/modules/paperData/serviceContract";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import { zoteroText } from "../src/modules/paperData/zoteroText";
import { pathOf } from "./paperC1LiveFixtures";
import { DATASET, environment } from "./paperDataFixtures";
import {
  call,
  cleanupService,
  serviceFixture,
  wire,
} from "./paperServiceFixtures";

const ascii = (text: string) => new TextEncoder().encode(text);

interface Page {
  content: string | Uint8Array;
  priorContents?: number[];
  resources?: string;
  box?: string;
  options?: string;
}

function stream(dictionary: string, body: string | Uint8Array) {
  const bytes = typeof body === "string" ? ascii(body) : body;
  return [
    ascii("<< " + dictionary + " /Length " + bytes.length + " >>\nstream\n"),
    bytes,
    ascii("\nendstream"),
  ];
}

type PdfObject = string | Uint8Array[];

function pdf(pages: Page[], extra: PdfObject[] = []) {
  const firstPage = 4 + extra.length;
  const kids = pages.map((_, index) => firstPage + index * 2 + " 0 R");
  const objects: PdfObject[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [" +
      kids.join(" ") +
      "] /Count " +
      pages.length +
      " >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...extra,
  ];
  for (const [index, page] of pages.entries()) {
    const content = firstPage + index * 2 + 1;
    const contents = page.priorContents
      ? "[" +
        [...page.priorContents, content].map((id) => id + " 0 R").join(" ") +
        "]"
      : content + " 0 R";
    objects.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [" +
        (page.box ?? "0 0 300 200") +
        "] " +
        (page.options ?? "") +
        " /Resources << /Font << /F1 3 0 R >> " +
        (page.resources ?? "") +
        " >> /Contents " +
        contents +
        " >>",
      stream("", page.content),
    );
  }
  const parts: Uint8Array[] = [ascii("%PDF-1.5\n")];
  let size = parts[0].length;
  const offsets = ["0000000000 65535 f \n"];
  for (const [index, object] of objects.entries()) {
    offsets.push(String(size).padStart(10, "0") + " 00000 n \n");
    const payload = typeof object === "string" ? [ascii(object)] : object;
    const chunks = [
      ascii(index + 1 + " 0 obj\n"),
      ...payload,
      ascii("\nendobj\n"),
    ];
    parts.push(...chunks);
    size += chunks.reduce((total, chunk) => total + chunk.length, 0);
  }
  parts.push(
    ascii(
      "xref\n0 " +
        offsets.length +
        "\n" +
        offsets.join("") +
        "trailer << /Size " +
        offsets.length +
        " /Root 1 0 R >>\nstartxref\n" +
        size +
        "\n%%EOF\n",
    ),
  );
  const bytes = new Uint8Array(size + parts.at(-1)!.length);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

const textLine = (text: string) =>
  "BT /F1 12 Tf 20 170 Td (" + text.replace(/[\\()]/g, "\\$&") + ") Tj ET\n";
const words = textLine("Fig. 1");
const redMark = "1 0 0 rg 30 135 60 50 re f";
const blueMark = "0 0 1 rg 210 15 60 50 re f";
export const markedPdf = (mark = "red", text = "") =>
  pdf([
    {
      content:
        (text ? textLine(text) : "") + (mark === "red" ? redMark : blueMark),
    },
  ]);
export const brokenPdf = () => ascii("This fixture is not a PDF.");

export function twoTextPagesPdf() {
  return pdf([
    { content: textLine("First text page") + redMark },
    { content: textLine("Second text page") + blueMark },
  ]);
}

export function missingFontPdf(font: string) {
  return pdf([
    {
      content:
        blueMark + "\nBT /" + font + " 12 Tf 20 170 Td (Visible text) Tj ET",
    },
  ]);
}

export function knockoutPdf() {
  return pdf(
    [{ resources: "/XObject << /K 4 0 R >>", content: redMark + "\n/K Do" }],
    [
      stream(
        "/Type /XObject /Subtype /Form /BBox [0 0 300 200] /Group << /S /Transparency /K true >>",
        blueMark,
      ),
    ],
  );
}

export function fractionalEdgePdf() {
  return pdf([
    {
      box: "0 0 300 150.08",
      content: "0 0 1 rg 225 0 75 0.08 re 299.91 0 0.09 40 re f",
    },
  ]);
}

export function layoutsPdf() {
  const portrait = {
    box: "0 0 200 300",
    content: "1 0 0 rg 20 210 40 60 re f 0 0 1 rg 140 30 40 60 re f",
  };
  return pdf(
    [
      portrait,
      { ...portrait, options: "/Rotate 90" },
      { content: redMark + "\n" + blueMark + "\n0 1 0 rg 120 75 60 50 re f" },
      { resources: imageResource, content: "q 300 0 0 200 0 0 cm /I Do Q" },
    ],
    [
      stream(
        imageDictionary(2, 2),
        Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0),
      ),
    ],
  );
}

export function annotatedPdf() {
  return pdf(
    [{ content: redMark, options: "/Annots [4 0 R]" }],
    [
      "<< /Type /Annot /Subtype /FreeText /Rect [100 65 200 135] " +
        "/Contents (PRIVATE NOTE) /DA (/F1 14 Tf 0 1 0 rg) /F 4 /AP << /N 5 0 R >> >>",
      stream(
        "/Type /XObject /Subtype /Form /BBox [0 0 100 70]",
        "0 1 0 rg 0 0 100 70 re f",
      ),
    ],
  );
}

const imageResource = "/XObject << /I 4 0 R >>";
const showImage = words + "q 100 0 0 100 50 30 cm /I Do Q";
const imageDictionary = (width: number, height: number) =>
  "/Type /XObject /Subtype /Image /Width " +
  width +
  " /Height " +
  height +
  " /ColorSpace /DeviceRGB /BitsPerComponent 8";

function badImage(filter: string, bytes: string) {
  return stream(imageDictionary(8, 8) + " /Filter /" + filter, bytes);
}

const faulty: Record<string, { page: Page; objects?: PdfObject[] }> = {
  "missing XObject": {
    page: {
      resources: "/XObject << /I 90 0 R >>",
      content: redMark + "\n" + showImage + "\n" + blueMark,
    },
  },
  "garbage content": {
    page: {
      content: Uint8Array.of(
        ...ascii("<<<< [[ %% "),
        255,
        254,
        ...ascii(" garbage"),
      ),
    },
  },
  "bad operator": {
    page: {
      content: words + "1 0 0 rg 50 30 100 100 re f /Nope gs ( unfinished",
    },
  },
  "unknown XObject subtype": {
    page: { resources: imageResource, content: showImage },
    objects: [stream("/Type /XObject /Subtype /Nonsense", "x")],
  },
  "unknown pattern": {
    page: {
      resources: "/Pattern << /P 4 0 R >>",
      content: words + "/Pattern cs /P scn 50 30 100 100 re f",
    },
    objects: ["<< /PatternType 9 >>"],
  },
  "tiling pattern with no bounding box": {
    page: {
      resources: "/Pattern << /P 4 0 R >>",
      content:
        redMark + "\nq /Pattern cs /P scn 120 75 60 50 re f Q\n" + blueMark,
    },
    objects: [
      stream(
        "/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /XStep 10 /YStep 10 /Resources << >>",
        "0 1 0 rg 0 0 5 5 re f",
      ),
    ],
  },
  "non-dictionary shading": {
    page: {
      resources: "/Shading << /S 4 0 R >>",
      content: redMark + "\n/S sh\n" + blueMark,
    },
    objects: ["17"],
  },
  "CalRGB without a white point": {
    page: {
      resources: "/ColorSpace << /C [/CalRGB << >>] >>",
      content: redMark + "\nq /C cs 0 sc 120 75 60 50 re f Q\n" + blueMark,
    },
  },
  "Flate error in a content sub-stream": {
    page: { priorContents: [4, 5], content: "\n" + blueMark },
    objects: [
      stream("", redMark + "\n"),
      // Valid zlib header, stored block with a mismatched LEN and NLEN.
      stream(
        "/Filter /FlateDecode",
        Uint8Array.of(0x78, 0x01, 0x01, 1, 0, 0, 0, 65),
      ),
    ],
  },
  "broken JPEG": {
    page: { resources: imageResource, content: showImage },
    objects: [badImage("DCTDecode", "not a jpeg at all")],
  },
  "image without dimensions": {
    page: { resources: imageResource, content: showImage },
    objects: [
      stream(
        "/Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8",
        "ABC",
      ),
    ],
  },
  "image with a name for its width": {
    page: { resources: imageResource, content: showImage },
    objects: [
      stream(
        "/Type /XObject /Subtype /Image /Width /Wide /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8",
        "ABC",
      ),
    ],
  },
  "unknown color space": {
    page: {
      resources: "/ColorSpace << /C [/Nonsense 1] >>",
      content: words + "/C cs 1 scn 50 30 100 100 re f",
    },
  },
  "unknown shading type": {
    page: { resources: "/Shading << /S 4 0 R >>", content: words + "/S sh" },
    objects: ["<< /ShadingType 99 /ColorSpace /DeviceRGB >>"],
  },
  "missing font resource": {
    page: { content: words + "BT /F9 12 Tf 20 100 Td (No such font) Tj ET" },
  },
  "broken JPX": {
    page: { resources: imageResource, content: showImage },
    objects: [badImage("JPXDecode", "not a jpx at all")],
  },
  "broken Flate": {
    page: { resources: imageResource, content: showImage },
    objects: [badImage("FlateDecode", "garbage garbage")],
  },
  "broken inline image": {
    page: {
      content:
        words +
        "q 100 0 0 100 50 30 cm BI /W 8 /H 8 /CS /RGB /BPC 8 /F /DCT ID nojpegdata EI Q",
    },
  },
  "broken image mask": {
    page: { resources: imageResource, content: showImage },
    objects: [
      stream(
        "/Type /XObject /Subtype /Image /Width 8 /Height 8 /ImageMask true /BitsPerComponent 1 /Filter /DCTDecode",
        "zz",
      ),
    ],
  },
  "luminosity soft mask": {
    page: {
      resources: "/ExtGState << /G 4 0 R >>",
      content: words + "q /G gs 1 0 0 rg 50 30 100 100 re f Q",
    },
    objects: [
      "<< /SMask << /S /Luminosity /G 5 0 R >> >>",
      stream(
        "/Type /XObject /Subtype /Form /BBox [0 0 300 200] /Group << /S /Transparency /CS /DeviceGray >>",
        "0.5 g 50 30 50 100 re f",
      ),
    ],
  },
  "transfer function": {
    page: {
      resources: "/ExtGState << /G 4 0 R >>",
      content: words + "/G gs 1 0 0 rg 50 30 100 100 re f",
    },
    objects: [
      "<< /TR << /FunctionType 2 /Domain [0 1] /N 2 /C0 [0] /C1 [1] >> >>",
    ],
  },
};

export const pdfFaults = Object.keys(faulty);
export function faultyPdf(fault: string) {
  const { page, objects } = faulty[fault];
  return pdf([page, { content: blueMark }], objects);
}

export function noisyScan(saturated: boolean) {
  const width = 2500;
  const height = 1667;
  const bytes = new Uint8Array(width * height * 3);
  let seed = 1;
  for (let i = 0; i < bytes.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    bytes[i] = saturated ? seed & 255 : 195 + ((seed >>> 0) % 41);
  }
  // Geometric glyphs make the decimal point measurable after lossy encoding.
  const plot =
    "0 0 0 rg 80 149.5 140 1 re f 130 70 4 12 re f 139 70 1.5 1.5 re f 146 70 4 12 re f";
  return pdf(
    [
      {
        resources: imageResource,
        content: "q 300 0 0 200 0 0 cm /I Do Q\n" + plot,
      },
    ],
    [stream(imageDictionary(width, height), bytes)],
  );
}

export function md5(bytes: Uint8Array) {
  const hash = Cc["@mozilla.org/security/hash;1"].createInstance(
    Ci.nsICryptoHash,
  );
  hash.initWithString("md5");
  hash.update(Array.from(bytes), bytes.length);
  return Array.from(hash.finish(false), (byte) =>
    byte.charCodeAt(0).toString(16).padStart(2, "0"),
  ).join("");
}

export const colors = {
  red: [255, 0, 0, 255],
  green: [0, 255, 0, 255],
  blue: [0, 0, 255, 255],
  yellow: [255, 255, 0, 255],
  white: [255, 255, 255, 255],
  black: [0, 0, 0, 255],
};

export function drawn(result: Drawn | null): PagePicture {
  if (!result || "failed" in result)
    throw new Error("Expected a whole page, got " + JSON.stringify(result));
  return result;
}

export async function pixels(
  picture: Pick<PagePicture, "type" | "bytes" | "width" | "height">,
) {
  const signature =
    picture.type === "image/png"
      ? [137, 80, 78, 71, 13, 10, 26, 10]
      : [255, 216, 255];
  assert.deepEqual(
    Array.from(picture.bytes.subarray(0, signature.length)),
    signature,
  );
  const window = Zotero.getMainWindow();
  const bitmap = await window.createImageBitmap(
    new Blob([new Uint8Array(picture.bytes)], { type: picture.type }),
  );
  const canvas = window.document.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "canvas",
  ) as HTMLCanvasElement;
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext(
    "2d",
  ) as unknown as CanvasRenderingContext2D | null;
  if (!context) throw new Error("Could not read pixels from the test canvas");
  try {
    assert.equal(bitmap.width, picture.width, "encoded width");
    assert.equal(bitmap.height, picture.height, "encoded height");
    context.drawImage(bitmap, 0, 0);
  } finally {
    bitmap.close();
  }
  return (x: number, y: number, color: number[], tolerance = 12) => {
    const { data } = context.getImageData(
      Math.floor(x * canvas.width),
      Math.floor(y * canvas.height),
      1,
      1,
    );
    data.forEach((value, index) =>
      assert.closeTo(
        value,
        color[index],
        tolerance,
        "channel " + index + " at " + x + ", " + y,
      ),
    );
  };
}

export function pictureLimits(picture: PagePicture) {
  assert.isAtMost(Math.max(picture.width, picture.height), PICTURE_SIDE);
  assert.isAtMost(
    Math.ceil(picture.width / 28) * Math.ceil(picture.height / 28),
    PICTURE_SQUARES,
  );
  assert.isAtMost(picture.bytes.length, PICTURE_BYTES);
}

export async function sameTimeExchange(path: string, replacement: Uint8Array) {
  const original = await IOUtils.stat(path);
  assert.equal(replacement.length, original.size, "fixture sizes match");
  return async () => {
    await IOUtils.write(path, replacement);
    await IOUtils.setModificationTime(path, original.lastModified!);
    const current = await IOUtils.stat(path);
    assert.equal(current.size, original.size);
    assert.equal(current.lastModified, original.lastModified);
  };
}

export function pictureReply(response: Awaited<ReturnType<typeof wire>>) {
  assert.equal(response.status, 200);
  const reply = JSON.parse(response.body);
  assert.equal(reply.jsonrpc, "2.0");
  assert.equal(reply.id, 0);
  assert.notProperty(reply, "error");
  assert.isNotOk(reply.result.isError);
  assert.lengthOf(reply.result.content, 2);
  const [text, image] = reply.result.content;
  assert.hasAllKeys(text, ["type", "text"]);
  assert.equal(text.type, "text");
  assert.hasAllKeys(image, ["type", "data", "mimeType"]);
  assert.equal(image.type, "image");
  assert.oneOf(image.mimeType, ["image/png", "image/jpeg"]);
  const answer = JSON.parse(text.text) as PictureAnswer;
  return {
    answer,
    picture: {
      ...answer,
      md5: answer.pdf.md5,
      type: image.mimeType as PagePicture["type"],
      bytes: Uint8Array.from(atob(image.data), (byte) => byte.charCodeAt(0)),
    },
  };
}

export function observePictureConsole(
  note: (message: string, warning: boolean) => void,
) {
  const consoleListener: nsIConsoleListener = {
    observe(message) {
      const source = (message as Partial<nsIScriptError>).sourceName || "";
      note(message.message + "\n" + source, message.logLevel === 2);
    },
  };
  type ConsoleAPIEvent = {
    arguments?: unknown[];
    filename?: string;
    level?: string;
  };
  const storage = Cc["@mozilla.org/consoleAPI-storage;1"].getService(
    Ci.nsIConsoleAPIStorage,
  );
  const apiListener = (
    raw: ConsoleAPIEvent & { wrappedJSObject?: ConsoleAPIEvent },
  ) => {
    const event = raw.wrappedJSObject ?? raw;
    note(
      Array.from(event.arguments ?? [], String).join(" ") +
        "\n" +
        (event.filename ?? ""),
      event.level === "warn",
    );
  };
  storage.addLogEventListener(
    apiListener,
    Services.scriptSecurityManager.getSystemPrincipal(),
  );
  Services.console.registerListener(consoleListener);
  return () => {
    Services.console.unregisterListener(consoleListener);
    storage.removeLogEventListener(apiListener);
  };
}

export function pictureFixtures() {
  const items: Zotero.Item[] = [];
  const drawers = new Set<PaperPictures>();
  const workerResources: (() => void)[] = [];
  return {
    track(pictures: PaperPictures) {
      drawers.add(pictures);
      return pictures;
    },
    async moduleFile(source: string) {
      const { directory } = await environment();
      await IOUtils.writeUTF8(
        PathUtils.join(directory, "picture-worker.mjs"),
        source,
      );
      const name =
        "picture-test-" + Services.uuid.generateUUID().toString().slice(1, -1);
      const resource = Services.io.getProtocolHandler("resource")
        .QueryInterface!(Ci.nsIResProtocolHandler);
      resource.setSubstitution(
        name,
        Services.io.newURI(PathUtils.toFileURI(directory) + "/"),
      );
      workerResources.push(() => resource.setSubstitution(name, null!));
      return "resource://" + name + "/picture-worker.mjs";
    },
    async cleanup() {
      const errors: unknown[] = [];
      for (const pictures of drawers) {
        try {
          pictures.stop();
        } catch (error) {
          errors.push(error);
        }
      }
      drawers.clear();
      for (const action of [
        cleanupService,
        ...workerResources.splice(0),
        ...items
          .splice(0)
          .reverse()
          .map((item) => () => item.eraseTx()),
      ]) {
        try {
          await action();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length)
        throw new AggregateError(errors, "Page picture fixture cleanup");
    },
    async item(bytes: Uint8Array, title = "PICTURE_FIXTURE_PRIVATE") {
      const parent = new Zotero.Item("journalArticle");
      parent.libraryID = Zotero.Libraries.userLibraryID;
      parent.setField("title", title);
      await parent.saveTx();
      items.push(parent);
      const env = await environment();
      const file = PathUtils.join(env.directory, title + ".pdf");
      await IOUtils.write(file, bytes);
      const attachment = await Zotero.Attachments.importFromFile({
        parentItemID: parent.id,
        file,
      });
      items.push(attachment);
      const filePath = await attachment.getFilePathAsync();
      assert.isString(filePath);
      const path = pathOf(parent);
      const key = attachment.key;
      const args = {
        dataset: DATASET.name,
        paper: parent.key,
        pdf: key,
        page: 1,
      };
      return {
        parent,
        attachment,
        path,
        key,
        filePath: filePath as string,
        args,
        request: (page = 1) => call("see_page", { ...args, page }),
      };
    },
    async service(
      pictures: PaperPictures,
      paths: string[],
      tune?: (parts: PaperServiceParts) => void,
    ) {
      const f = await serviceFixture(({ parts }) => {
        parts.library = zoteroPapers();
        parts.text = zoteroText();
        parts.pictures = pictures;
        tune?.(parts);
      });
      await f.store.saveDataset(f.dataset, {
        ...DATASET,
        reads: { kinds: ["journalArticle"], withDoi: false },
      });
      await f.store.setMembers(
        f.dataset,
        paths.map((of) => ({ of, body: { state: "in" } })),
      );
      return f;
    },
  };
}

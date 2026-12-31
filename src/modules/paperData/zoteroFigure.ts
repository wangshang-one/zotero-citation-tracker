import { htmlElement } from "../windowDom";
import { words } from "./dataViewDom";
import type { FigureOutput, FigurePicture } from "./viewContract";

const WIDTH = 1890;
const HEIGHT = 1350;
const IMAGE_CHUNKS = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);

function densityChunk() {
  const bytes = new Uint8Array(21);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 9);
  bytes.set([112, 72, 89, 115], 4); // pHYs
  view.setUint32(8, 11811);
  view.setUint32(12, 11811);
  bytes[16] = 1; // Pixels per metre.
  let crc = 0xffffffff;
  for (const byte of bytes.subarray(4, 17)) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  view.setUint32(17, crc ^ 0xffffffff);
  return bytes;
}

function printPng(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks = [bytes.subarray(0, 8)];
  for (let start = 8; start < bytes.length;) {
    const end = start + view.getUint32(start) + 12;
    const name = String.fromCharCode(...bytes.subarray(start + 4, start + 8));
    if (IMAGE_CHUNKS.has(name)) chunks.push(bytes.subarray(start, end));
    if (name === "IHDR") chunks.push(densityChunk());
    start = end;
  }
  const png = new Uint8Array(
    chunks.reduce((size, chunk) => size + chunk.length, 0),
  );
  let offset = 0;
  for (const chunk of chunks) {
    png.set(chunk, offset);
    offset += chunk.length;
  }
  return png;
}

export const figurePicture: FigurePicture = async ({ svg }) => {
  const document = svg.ownerDocument!;
  const window = document.defaultView as Window & typeof globalThis;
  const raster = svg.cloneNode(true) as SVGSVGElement;
  raster.setAttribute("width", String(WIDTH));
  raster.setAttribute("height", String(HEIGHT));
  const source = new window.XMLSerializer().serializeToString(raster);
  const url = window.URL.createObjectURL(
    new window.Blob([source], { type: "image/svg+xml" }),
  );
  try {
    const image = htmlElement(document, "img");
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Could not render the figure"));
      image.src = url;
    });
    const canvas = htmlElement(document, "canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const context = canvas.getContext("2d", {
      alpha: false,
    }) as unknown as CanvasRenderingContext2D;
    context.drawImage(image, 0, 0, WIDTH, HEIGHT);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) =>
          blob
            ? resolve(blob)
            : reject(new Error("Could not encode the figure")),
        "image/png",
      ),
    );
    return printPng(new Uint8Array(await blob.arrayBuffer()));
  } finally {
    window.URL.revokeObjectURL(url);
  }
};

export function figureName(name: string) {
  const clean = Array.from(name)
    .filter(
      (character) =>
        character.charCodeAt(0) > 31 && !'<>:"/\\|?*'.includes(character),
    )
    .join("")
    .trim()
    .replace(/[.\s]+$/, "");
  const device =
    /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])\s*(?:\.|$)/i;
  return clean && !device.test(clean) ? clean : "Chart";
}

export function zoteroFigureOutput(document: Document): FigureOutput {
  return {
    async save(name, kind, bytes) {
      const picker = Cc["@mozilla.org/filepicker;1"].createInstance(
        Ci.nsIFilePicker,
      );
      const window = document.defaultView! as Window & {
        browsingContext: BrowsingContext;
      };
      picker.init(window.browsingContext, words("export"), picker.modeSave!);
      picker.defaultString = `${name}.${kind}`;
      picker.defaultExtension = kind;
      picker.appendFilter(kind.toUpperCase(), `*.${kind}`);
      const result = await new Promise<nsIFilePicker.ResultCode>((resolve) =>
        picker.open(resolve),
      );
      if (result === picker.returnCancel) return null;
      if (result !== picker.returnOK && result !== picker.returnReplace)
        throw new Error("Could not choose a file");
      const chosen = picker.file.path;
      const filename = PathUtils.filename(chosen);
      const folder = PathUtils.parent(chosen)!;
      const dot = filename.lastIndexOf(".");
      const split = dot > 0 ? dot : filename.length;
      const stem = filename.slice(0, split);
      const ending = filename.slice(split);
      for (let number = 1; number <= 1000; number++) {
        const asChosen = number === 1;
        const name = asChosen ? filename : `${stem} (${number})${ending}`;
        const path = asChosen ? chosen : PathUtils.join(folder, name);
        try {
          await IOUtils.write(path, bytes, { mode: "create" });
          return { name, asChosen, whole: true };
        } catch (error) {
          if ((error as Error)?.name === "NoModificationAllowedError") continue;
          let file: FileInfo;
          try {
            file = await IOUtils.stat(path);
          } catch {
            throw error;
          }
          if (file.type === "directory") continue;
          if (file.type === "regular") return { name, asChosen, whole: false };
          throw error;
        }
      }
      throw new Error("No free name for the figure");
    },
    async copy(png) {
      const tools = Cc["@mozilla.org/image/tools;1"].getService(Ci.imgITools);
      const image = tools.decodeImageFromArrayBuffer(
        png.slice().buffer,
        "image/png",
      );
      const transferable = Cc[
        "@mozilla.org/widget/transferable;1"
      ].createInstance(Ci.nsITransferable);
      // This generated picture has no source channel or clipboard owner.
      transferable.init(null as unknown as nsILoadContext);
      const flavor = "application/x-moz-nativeimage";
      transferable.addDataFlavor(flavor);
      transferable.setTransferData(flavor, image);
      const clipboard = Cc["@mozilla.org/widget/clipboard;1"].getService(
        Ci.nsIClipboard,
      );
      clipboard.setData(
        transferable,
        null as unknown as nsIClipboardOwner,
        Ci.nsIClipboard.kGlobalClipboard,
      );
    },
  };
}

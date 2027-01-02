/*
 * Draws one page of a PDF with the pdf.js of Zotero's reader, as zoteroPictures.ts asks, and
 * is ended then (doc/design/PAPER_READING_DESIGN.md, "The picture of a page").
 */
/* global OffscreenCanvas, console, self */
import * as pdfjsWorker from "resource://zotero/reader/pdf/build/pdf.worker.mjs";
import {
  AnnotationMode,
  getDocument,
} from "resource://zotero/reader/pdf/build/pdf.mjs";

const FILES = "resource://zotero/reader/pdf/web/";
// pdf.js looks here before it starts a worker of its own.
globalThis.pdfjsWorker = pdfjsWorker;

/** The page may lack something that pdf.js could not read or that a worker cannot draw. */
let lacks = false;

// pdf.js leaves out what it cannot read, goes on, and says so here alone. Its words can hold
// words of the paper, so they end here. Why these three are let through: V5 of the design.
const HARMLESS =
  /^Warning: (?:Knockout groups not supported|TT: |getTransferableImage - failed)/;
console.warn = (words) => {
  if (!HARMLESS.test(words)) lacks = true;
};

/** Filters are parts of a document, which a worker does not have. */
class FilterFactory {
  #missing(needed) {
    if (needed) lacks = true;
    return "none";
  }
  addFilter(maps) {
    return this.#missing(maps);
  }
  addAlphaFilter(map) {
    return this.#missing(map);
  }
  addLuminosityFilter() {
    return this.#missing(true);
  }
  // Only for colours that the caller asks for.
  addHCMFilter() {
    return "none";
  }
  addHighlightHCMFilter() {
    return "none";
  }
  destroy() {}
}

class CanvasFactory {
  create(width, height) {
    const canvas = new OffscreenCanvas(width, height);
    return {
      canvas,
      context: canvas.getContext("2d", { willReadFrequently: true }),
    };
  }
  reset({ canvas }, width, height) {
    canvas.width = width;
    canvas.height = height;
  }
  destroy(made) {
    this.reset(made, 0, 0);
    made.canvas = made.context = null;
  }
}

/** What pdf.js needs of a document: the fonts of the page and a canvas. */
const ownerDocument = {
  fonts: self.fonts,
  createElement(name) {
    if (name !== "canvas") throw new Error("Only a canvas");
    return new OffscreenCanvas(1, 1);
  },
};

/** As large as both limits allow. */
function viewportOf(page, { side, squares }) {
  const { width, height } = page.getViewport({ scale: 1 });
  const counted = (length, scale) => Math.ceil((length * scale) / 28);
  let scale = Math.min(
    side / Math.max(width, height),
    Math.sqrt((squares * 28 * 28) / (width * height)),
  );
  while (counted(width, scale) * counted(height, scale) > squares)
    scale *= 0.998;
  return page.getViewport({ scale });
}

async function encoded(canvas, most) {
  for (const type of ["image/png", "image/jpeg"]) {
    const blob = await canvas.convertToBlob({ type, quality: 0.9 });
    if (blob.size <= most) return { type, bytes: await blob.arrayBuffer() };
  }
  return null;
}

async function draw({ bytes, page: number, limits }) {
  let pdf;
  try {
    pdf = await getDocument({
      data: bytes,
      ownerDocument,
      CanvasFactory,
      FilterFactory,
      cMapUrl: FILES + "cmaps/",
      cMapPacked: true,
      standardFontDataUrl: FILES + "standard_fonts/",
      wasmUrl: FILES + "wasm/",
      iccUrl: FILES + "iccs/",
      useWorkerFetch: true,
    }).promise;
  } catch {
    return { failed: "file" };
  }
  const count = pdf.numPages;
  if (number > count) return { failed: "no-such-page", count };
  try {
    // What was said while the file was opened is not of this page.
    lacks = false;
    const page = await pdf.getPage(number);
    const viewport = viewportOf(page, limits);
    // A part of a pixel gets a whole one, which changes no count of squares.
    const whole = (length) => Math.min(Math.ceil(length), limits.side);
    const canvas = new OffscreenCanvas(
      whole(viewport.width),
      whole(viewport.height),
    );
    await page.render({
      canvas: null,
      canvasContext: canvas.getContext("2d", { alpha: false }),
      viewport,
      annotationMode: AnnotationMode.DISABLE,
      background: "white",
    }).promise;
    const picture = lacks ? null : await encoded(canvas, limits.bytes);
    if (picture && !lacks)
      return { count, width: canvas.width, height: canvas.height, ...picture };
  } catch {
    // Like a page that lacks something.
  }
  return { failed: "page" };
}

// pdf.worker.mjs speaks over the same channel as soon as it is loaded, so each has its name.
self.addEventListener("message", async ({ data: { asked } }) => {
  if (asked) self.postMessage({ drawn: await draw(asked) });
});

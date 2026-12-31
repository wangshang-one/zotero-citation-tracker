import type { PdfPages } from "./contract";
import { textBlocks } from "./pageText";
import type { PaperText } from "./serviceContract";
import { loadPaperItems, pdfAt } from "./zoteroPapers";

/** What Zotero makes of a file (`xpcom/sdt.js`, new in Zotero 11). */
interface StructuredText {
  getMetadata(): Promise<{ source?: { hash?: string } }>;
  getCatalog(): Promise<{ pages?: { label?: string | null }[] }>;
  getPageBlocks(index: number): Promise<unknown[]>;
}

export function zoteroText(): PaperText {
  return {
    async md5(paper, key) {
      if (!(await loadPaperItems(paper))) return null;
      const path = await pdfAt(paper, key)?.getFilePathAsync();
      if (!path) return null;
      try {
        return (await Zotero.Utilities.Internal.md5Async(path)) || null;
      } catch (error) {
        if (DOMException.isInstance(error) && error.name === "NotFoundError")
          return null;
        throw error;
      }
    },
    async read(paper, key) {
      if (!(await loadPaperItems(paper))) return null;
      const pdf = pdfAt(paper, key);
      const reader = pdf && (await textOf(pdf.id));
      if (!reader) return null;
      const md5 = (await reader.getMetadata()).source?.hash;
      if (!md5) return null;
      const pages: PdfPages["pages"] = [];
      for (const [index, page] of (
        (await reader.getCatalog()).pages ?? []
      ).entries())
        pages.push(
          await reader.getPageBlocks(index).then(
            (blocks) => ({
              label: page.label ?? null,
              blocks: textBlocks(blocks),
            }),
            () => null,
          ),
        );
      return { md5, pages };
    },
  };
}

/** Zotero takes a text from its cache when the size and the time of the file are the same (decision 24). */
function textOf(itemID: number): Promise<StructuredText | null> {
  const { SDT } = Zotero as unknown as {
    SDT?: {
      getReader(
        itemID: number,
        options: { isPriority: boolean },
      ): Promise<StructuredText | null>;
    };
  };
  return SDT
    ? SDT.getReader(itemID, { isPriority: true })
    : Promise.resolve(null);
}

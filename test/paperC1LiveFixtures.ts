import { assert } from "chai";
import type { ReadingPort } from "../src/modules/paperData/contract";
import type {
  PaperLibrary,
  PaperService,
  PaperText,
} from "../src/modules/paperData/serviceContract";
import { createPaperKeys } from "../src/modules/paperData/paperKeys";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import { zoteroText } from "../src/modules/paperData/zoteroText";
import { DATASET, cleanup, environment, open } from "./paperDataFixtures";
import {
  noPictures,
  call,
  keyStorage,
  start,
  wire,
} from "./paperServiceFixtures";

/** Small author-made ASCII PDF. Zotero reads the actual file, including the replacement. */
export function specimen(words: string) {
  const stream = "BT /F1 14 Tf 48 700 Td (" + words + ") Tj ET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream",
  ];
  let data = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f \n"];
  for (const [index, object] of objects.entries()) {
    offsets.push(String(data.length).padStart(10, "0") + " 00000 n \n");
    data += index + 1 + " 0 obj\n" + object + "\nendobj\n";
  }
  return (
    data +
    "xref\n0 " +
    offsets.length +
    "\n" +
    offsets.join("") +
    "trailer\n<< /Size " +
    offsets.length +
    " /Root 1 0 R >>\nstartxref\n" +
    data.length +
    "\n%%EOF\n"
  );
}

export const pathOf = (item: Zotero.Item) =>
  Zotero.URI.getLibraryPath(item.libraryID) + "/items/" + item.key;

export function liveFixtures() {
  const services: PaperService[] = [];
  const made: { eraseTx(): Promise<unknown> }[] = [];
  return {
    async cleanup() {
      const errors: unknown[] = [];
      for (const service of services.splice(0)) {
        try {
          assert.equal(await service.close(), "closed");
        } catch (error) {
          errors.push(error);
        }
      }
      for (const object of made.splice(0).reverse()) {
        try {
          await object.eraseTx();
        } catch (error) {
          errors.push(error);
        }
      }
      try {
        await cleanup();
      } catch (error) {
        errors.push(error);
      }
      if (errors.length) throw new AggregateError(errors, "C1 fixture cleanup");
    },
    async group() {
      let groupID = 2100000000;
      while (Zotero.Groups.exists(groupID)) groupID--;
      const group = new Zotero.Group({
        groupID,
        name: "C1 group",
        description: "",
        version: 1,
      });
      group.editable = group.filesEditable = true;
      await group.saveTx();
      made.push(group);
      return group;
    },
    async collection(
      name: string,
      libraryID: number,
      parent?: Zotero.Collection,
    ) {
      const collection = new Zotero.Collection({
        libraryID,
        name,
        ...(parent && { parentID: parent.id }),
      });
      await collection.saveTx();
      made.push(collection);
      return collection;
    },
    async item(
      kind:
        "journalArticle" | "conferencePaper" | "preprint" | "thesis" | "patent",
      title: string,
      doi?: string,
      libraryID = Zotero.Libraries.userLibraryID,
    ) {
      const item = new Zotero.Item(kind);
      item.libraryID = libraryID;
      item.setField("title", title);
      if (doi) item.setField("DOI", doi);
      await item.saveTx();
      made.push(item);
      return item;
    },
    /** Papers that a user can tick need a PDF. */
    async withPdf(...of: Parameters<typeof this.item>) {
      const item = await this.item(...of);
      await this.pdf(item);
      return item;
    },
    async pdf(item: Zotero.Item, words = "Output power 102 mW") {
      const env = await environment();
      const file = PathUtils.join(env.directory, "c1.pdf");
      await IOUtils.writeUTF8(file, specimen(words));
      const child = await Zotero.Attachments.importFromFile({
        parentItemID: item.id,
        file,
      });
      made.push(child);
      const filePath = await child.getFilePathAsync();
      assert.isString(filePath);
      const md5 = await zoteroText().md5(pathOf(item), child.key);
      assert.match(md5!, /^[a-f0-9]{32}$/);
      return { key: child.key, md5: md5!, filePath: filePath as string };
    },
    async service(
      library: PaperLibrary = zoteroPapers(),
      text: PaperText = zoteroText(),
      observePort: (port: ReadingPort) => ReadingPort = (port) => port,
    ) {
      const env = await environment();
      const store = await open(env);
      const dataset = await store.saveDataset(null, {
        ...DATASET,
        name: "A · Café",
        extract: ["output-power"],
      });
      const keys = createPaperKeys(keyStorage());
      const key = await keys.create("Claude");
      const other = await keys.create("Codex");
      const notes: unknown[] = [];
      const service = await start({
        port: 0,
        keys,
        library,
        text,
        pictures: noPictures,
        readings: (client) => observePort(store.readings(client)),
        note: (line) => notes.push(line),
      });
      services.push(service);
      const send = (tool: string, args: unknown = {}, token = key) =>
        wire(service.port, token, call(tool, args));
      return { env, store, dataset, send, key, other, notes };
    },
  };
}

import type { PaperPath } from "../src/modules/paperData/contract";
import type {
  GuideAnswer,
  ZoteroPaper,
} from "../src/modules/paperData/serviceContract";
import { A, B, logText } from "./paperDataFixtures";
import { fixturePlaces, nameOf, tool } from "./paperServiceFixtures";
import { liveFixtures } from "./paperC1LiveFixtures";
import { linkedDataset, otherRoot, root } from "./paperLinksFixtures";

export const live = liveFixtures();
export const words = "A linked private page with output power 102 mW";
export const title = "A linked private title";
export const pdf = { key: "CCCC3333", md5: "90e841f6989b21e6c205616ad7473271" };

export type ObservePort = Parameters<typeof live.service>[2];

export async function wireLinks(
  observePort?: ObservePort,
  initialLinks = [root],
) {
  const state: {
    members: PaperPath[] | null;
    beforeHash?: (path: PaperPath) => Promise<void>;
  } = { members: [A] };
  const inventory = new Map<PaperPath, ZoteroPaper>(
    [A, B].map((path) => [
      path,
      {
        kind: "journalArticle",
        snapshot: {
          title: path === A ? title : "Other linked paper",
          year: 2026,
          doi: null,
          firstAuthor: null,
        },
        authors: [],
        pdfs: [{ key: pdf.key, name: "A linked PDF", added: "2027-01-01" }],
        sameDoi: [],
      },
    ]),
  );
  const calls: { collections: string[]; only?: PaperPath[] }[] = [];
  const accesses: { paper: PaperPath[]; read: PaperPath[]; hash: PaperPath[] } =
    { paper: [], read: [], hash: [] };
  const library: Parameters<typeof live.service>[0] & object = {
    async paper(path) {
      accesses.paper.push(path);
      return inventory.get(path) ?? null;
    },
    look(paths, collections, only) {
      calls.push({ collections: [...collections], only: only?.slice() });
      const linked = new Map(
        collections.map((collection) => {
          const members =
            collection === root
              ? state.members
              : collection === otherRoot
                ? [B]
                : [];
          return [
            collection,
            members && only
              ? only.filter((path) => members.includes(path))
              : members,
          ];
        }),
      );
      const all = [
        ...paths,
        ...Array.from(linked.values()).flatMap((paths) => paths ?? []),
      ];
      return {
        places: fixturePlaces(all, (path) => inventory.has(path)),
        linked,
      };
    },
    still(path, files, rule) {
      const paper = inventory.get(path);
      return Boolean(
        paper &&
        (!rule ||
          (rule.kinds.includes(paper.kind!) &&
            (!rule.withDoi || paper.snapshot.doi))) &&
        files.every((file) => paper.pdfs.some(({ key }) => key === file)),
      );
    },
  };
  // Author-made answers at the Zotero and PDF boundaries, with real HTTP and real files for the store.
  const f = await live.service(
    library,
    {
      async md5(path) {
        accesses.hash.push(path);
        await state.beforeHash?.(path);
        return pdf.md5;
      },
      async read(path) {
        accesses.read.push(path);
        return {
          md5: pdf.md5,
          pages: [{ label: "1", blocks: [{ type: "paragraph", text: words }] }],
        };
      },
    },
    observePort,
  );
  const store = f.store;
  const dataset = await linkedDataset(store, initialLinks);
  const send = (tool: string, args: object = {}) =>
    f.send(tool, { ...args, dataset });
  const guide = async () => tool<GuideAnswer>(await send("get_guide")).version;
  const read = (paper = nameOf(A)) =>
    send("read_paper", { paper, pdf: pdf.key, pages: [1] });
  return {
    ...f,
    dataset,
    store,
    state,
    inventory,
    calls,
    accesses,
    send,
    guide,
    read,
    sendUnscoped: f.send,
    log: () => logText(f.env),
  };
}

import { assert } from "chai";
import type {
  GuideAnswer,
  PapersAnswer,
  TakenAnswer,
} from "../src/modules/paperData/serviceContract";
import { zoteroPapers } from "../src/modules/paperData/zoteroPapers";
import { liveFixtures, pathOf } from "./paperC1LiveFixtures";
import { acts } from "./paperDataFixtures";
import { linkedDataset } from "./paperLinksFixtures";
import { draftAt, tool, unavailable } from "./paperServiceFixtures";

const live = liveFixtures();

describe("D31 taking a merged paper out covers every address", function () {
  this.timeout(15_000);

  afterEach(live.cleanup);

  for (const basis of ["kept", "own tick", "Read anyway"] as const) {
    for (const holder of ["survivor", "predecessor"] as const) {
      for (const linkTiming of [
        "already linked",
        "linked after take-out",
      ] as const) {
        it(`keeps both addresses out after undo with ${basis} at the ${holder} and its other address ${linkTiming}`, async function () {
          const library = zoteroPapers();
          const f = await live.service(library);
          const survivor = await live.item(
            "journalArticle",
            "D31 surviving paper",
          );
          const predecessor = await live.item(
            "journalArticle",
            "D31 merged predecessor",
          );
          const withEntry = holder === "survivor" ? survivor : predecessor;
          const withoutEntry = holder === "survivor" ? predecessor : survivor;
          const home = await live.collection("D31 holder", survivor.libraryID);
          const deferred =
            linkTiming === "already linked"
              ? home
              : await live.collection(
                  "D31 linked after take-out",
                  survivor.libraryID,
                );
          const prefix =
            Zotero.URI.getLibraryPath(home.libraryID) + "/collections/";
          const originalLink = prefix + home.key;
          const laterLink = prefix + deferred.key;
          withEntry.addToCollection(home.id);
          await withEntry.saveTx();
          withoutEntry.addToCollection(deferred.id);
          await withoutEntry.saveTx();
          const dataset = await linkedDataset(f.store, [originalLink]);

          if (basis === "kept") {
            const { key, md5 } = await live.pdf(withEntry);
            const guide = tool<GuideAnswer>(
              await f.send("get_guide", { dataset }),
            );
            const draft = draftAt(
              guide.version,
              withEntry.key,
              { key, md5 },
              "102",
            );
            assert.lengthOf(
              tool<TakenAnswer>(
                await f.send("submit_readings", { ...draft, dataset }),
              ).taken,
              1,
            );
          } else {
            const before = await f.store.membership(
              dataset,
              library.look([], [originalLink]),
            );
            const member = before.papers.find(
              ({ paper }) => paper === pathOf(withEntry),
            )!;
            assert.equal(
              await f.store.setMembers(
                dataset,
                [
                  {
                    of: member.paper,
                    shown: member.shown,
                    body:
                      basis === "Read anyway"
                        ? { state: "in", always: true }
                        : { state: "in" },
                  },
                ],
                before.state,
                undefined,
                library.look,
              ),
              "saved",
            );
          }

          const survivorPath = pathOf(survivor);
          const predecessorPath = pathOf(predecessor);
          assert.isEmpty(
            await f.store.history(`${dataset} ${pathOf(withoutEntry)}`),
          );
          await Zotero.Items.merge(survivor, [predecessor]);
          const merged = await f.store.membership(
            dataset,
            library.look([predecessorPath, survivorPath], [originalLink]),
          );
          assert.lengthOf(merged.papers, 1);
          const [member] = merged.papers;
          assert.deepInclude(member, {
            paper: survivorPath,
            by: "itself",
            always: basis === "Read anyway",
          });
          const beforeOut = (await acts(f.env)).length;
          assert.equal(
            await f.store.setMembers(
              dataset,
              [
                {
                  of: survivorPath,
                  shown: member.shown,
                  body: { state: "out" },
                },
              ],
              merged.state,
              undefined,
              library.look,
            ),
            "saved",
          );

          predecessor.deleted = false;
          await predecessor.saveTx();
          if (linkTiming === "linked after take-out")
            withoutEntry.removeFromCollection(home.id);
          withoutEntry.addToCollection(deferred.id);
          await withoutEntry.saveTx();
          const links =
            linkTiming === "already linked"
              ? [originalLink]
              : [originalLink, laterLink];
          if (linkTiming === "linked after take-out") {
            assert.notInclude(
              [
                ...(library.look([], [originalLink]).linked.get(originalLink) ??
                  []),
              ],
              pathOf(withoutEntry),
            );
            assert.equal(
              await f.store.setMembers(
                dataset,
                [],
                undefined,
                { collections: links },
                library.look,
              ),
              "saved",
            );
          }
          // Fresh PDFs belong to each restored item regardless of where Zotero moved the old PDF.
          const requests = [];
          for (const item of [survivor, predecessor]) {
            const attachment = await live.pdf(
              item,
              "D31 private result after undo",
            );
            assert.isTrue(library.still(pathOf(item), [attachment.key]));
            requests.push({
              dataset,
              paper: item.key,
              pdf: attachment.key,
              pages: [1],
            });
          }
          const lookup = library.look([survivorPath, predecessorPath], links);
          assert.equal(lookup.places.get(predecessorPath)?.kind, "here");
          assert.include(
            [...(lookup.linked.get(laterLink) ?? [])],
            pathOf(withoutEntry),
          );
          const after = await f.store.membership(dataset, lookup);
          const list = await f.send("list_papers", { dataset });
          const absent = unavailable(
            await f.send("read_paper", { ...requests[0], paper: "UNKNOWN1" }),
          );
          const pages = await Promise.all(
            requests.map((request) => f.send("read_paper", request)),
          );
          assert.isEmpty(after.papers);
          assert.sameMembers(after.out.papers, [survivorPath, predecessorPath]);
          assert.deepEqual(tool<PapersAnswer>(list), {
            leftOut: 0,
            papers: [],
          });
          for (const page of pages) assert.deepEqual(unavailable(page), absent);
          assert.sameDeepMembers(
            (await acts(f.env))[beforeOut].entries.map(
              ({ kind, object, body }) => ({ kind, object, body }),
            ),
            [survivorPath, predecessorPath].map((path) => ({
              kind: "member",
              object: `${dataset} ${path}`,
              body: { state: "out" },
            })),
          );
        });
      }
    }
  }
});

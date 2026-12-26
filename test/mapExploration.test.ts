import { assert } from "chai";
import {
  MAP_RUN_REQUESTS,
  MapExploration,
} from "../src/modules/mapExploration";
import { PaperMapSession, type MapKind } from "../src/modules/paperMapSession";
import { RelationshipService } from "../src/modules/relationshipService";
import { OpenAlexRelationshipReader } from "../src/modules/openAlexRelationships";
import type { RelationshipQuery } from "../src/modules/relationshipData";
import {
  projectCitationGraph,
  type GraphProjection,
} from "../src/modules/citationGraph";
import {
  mapDrawingOverview,
  mapExplorationDrawingKey,
} from "../src/modules/mapPane";

/** A Map of W1 over works that a test can change: `works` holds what each one
 * references, or null when OpenAlex has no list. A page of citing works has
 * `pageSize` of them. */
function explore(
  works: Record<string, string[] | null>,
  direction: MapKind = "references",
  pageSize = 100,
) {
  const requests: string[] = [];
  /** Works that OpenAlex does not know. */
  const missing = new Set<string>();
  const hooks: { before?: (request: string) => unknown } = {};
  const work = (id: string) => ({
    id,
    title: id,
    publication_date: "2024-01-01",
    referenced_works: id in works ? works[id] : [],
  });
  const answer = (query: RelationshipQuery) => {
    if (query.kind === "work") return work(query.target.value);
    if (query.kind === "batch")
      return {
        results: query.ids.filter((id) => !missing.has(id)).map(work),
      };
    const citing = Object.keys(works).filter((id) =>
      works[id]?.includes(query.id),
    );
    const start = query.cursor === "*" ? 0 : Number(query.cursor);
    const end = start + pageSize;
    return {
      results: citing.slice(start, end).map(work),
      meta: {
        count: citing.length,
        next_cursor: end < citing.length ? String(end) : null,
      },
    };
  };
  const service = new RelationshipService(
    new OpenAlexRelationshipReader(async (query) => {
      const request =
        query.kind === "work"
          ? `work ${query.target.value}`
          : query.kind === "batch"
            ? `batch ${query.ids.join(" ")}`
            : `citing ${query.id} ${query.cursor}`;
      requests.push(request);
      await hooks.before?.(request);
      return answer(query);
    }),
  );
  const session = new PaperMapSession(
    service,
    { kind: "id", value: "W1" },
    direction,
    undefined,
    MAP_RUN_REQUESTS,
  );
  const errors: unknown[] = [];
  const exploration = new MapExploration(
    session,
    () => undefined,
    (error) => errors.push(error),
  );
  return {
    exploration,
    session,
    requests,
    hooks,
    works,
    missing,
    shown: () => [...exploration.visibleIds(session.state.graph!)].sort(),
    progress: () => exploration.progress(session.state),
    subCores: () => [...exploration.subCores],
    /** The sources read since the last call, each once, in their order. */
    sources: () => [
      ...new Set(
        requests
          .splice(0)
          .filter((request) => request.startsWith("citing"))
          .map((request) => request.split(" ")[1]),
      ),
    ],
    async dispose() {
      hooks.before = undefined;
      exploration.pause();
      session.dispose();
      await service.dispose();
      assert.deepEqual(errors, []);
    },
  };
}

type Explored = ReturnType<typeof explore>;

/** Runs a test on a Map and releases it, whatever happens. */
async function exploring(
  map: Explored,
  test: (map: Explored) => Promise<void>,
): Promise<void> {
  try {
    await test(map);
  } finally {
    await map.dispose();
  }
}

/** Stops the first request that starts with `text`, until it is released. */
function hold(map: Explored, text: string) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const started = new Promise<void>((resolve) => {
    map.hooks.before = (request) => {
      if (!request.startsWith(text)) return undefined;
      map.hooks.before = undefined;
      resolve();
      return released;
    };
  });
  return { started, release };
}

const chain = () =>
  explore({
    W1: ["W2"],
    W2: ["W3", "W20"],
    W3: ["W4", "W30"],
    W4: ["W5", "W40"],
    W5: ["W6", "W50"],
    W6: ["W7"],
  });

/** W1 cited by `count` works, one to a page: each run is long. */
const many = (count: number, further: Record<string, string[]> = {}) =>
  explore(
    {
      W1: [],
      ...Object.fromEntries(
        Array.from({ length: count }, (_, index) => [
          `W${1000 + index}`,
          ["W1"],
        ]),
      ),
      ...further,
    },
    "citing",
    1,
  );

describe("Map multi-hop exploration", function () {
  this.timeout(30000);

  it("expires a recent-year drawing at the calendar rollover", function () {
    const choice = {
      level: 2 as const,
      year: 3 as const,
      subCores: new Set(["W2"]),
    };
    assert.notEqual(
      mapExplorationDrawingKey(choice, 2026),
      mapExplorationDrawingKey(choice, 2027),
    );
    assert.equal(
      mapExplorationDrawingKey({ ...choice, year: "all" }, 2026),
      mapExplorationDrawingKey({ ...choice, year: "all" }, 2027),
    );
    assert.notEqual(
      mapExplorationDrawingKey(choice, 2026),
      mapExplorationDrawingKey({ ...choice, subCores: new Set() }, 2026),
    );
  });

  describe("sub-cores", function () {
    it("opens the neighbourhood of a work in every layer, and of one found through another sub-core", async function () {
      await exploring(chain(), async (map) => {
        const { exploration } = map;
        exploration.setLevel(3);
        await exploration.start();
        assert.deepEqual(map.shown(), ["W1", "W2", "W20", "W3", "W30", "W4"]);
        // One hop, also beyond Level 3.
        assert.isTrue(exploration.addSubCore("W4"), "a work of layer 3");
        await exploration.start();
        assert.includeMembers(map.shown(), ["W5", "W40"]);
        assert.notInclude(map.shown(), "W6");
        assert.isTrue(exploration.addSubCore("W5"), "found through W4");
        await exploration.start();
        assert.includeMembers(map.shown(), ["W6", "W50"]);
        assert.isTrue(exploration.addSubCore("W3"), "a work of layer 2");
        assert.isTrue(exploration.addSubCore("W2"), "a work of layer 1");
        await exploration.start();
        assert.deepEqual(map.subCores(), ["W4", "W5", "W3", "W2"]);
        assert.notInclude(map.shown(), "W7");
        assert.equal(map.progress().pending, 0);
      });
    });

    it("gives the role to no work twice, not to the Main Core and not to a stranger", async function () {
      await exploring(
        explore({ W1: ["W2"], W2: ["W1", "W3"] }),
        async (map) => {
          const { exploration } = map;
          await exploration.start();
          assert.isFalse(exploration.addSubCore("W1"));
          assert.isTrue(exploration.addSubCore("W2"));
          await exploration.start();
          assert.isFalse(
            exploration.addSubCore("W1"),
            "also when a sub-core cites it back",
          );
          assert.isFalse(exploration.addSubCore("W2"));
          assert.isFalse(exploration.addSubCore("W99"));
          assert.deepEqual(map.subCores(), ["W2"]);
        },
      );
    });

    it("has nothing to read for a work that only the library knows", function () {
      const graph = {
        scope: { kind: "paper", root: "W1", direction: "references" },
        neighborhoods: [
          {
            key: "base",
            source: "W1",
            direction: "references",
            ids: ["local:x", "W2"],
            status: "complete",
            observations: [],
          },
        ],
        relations: [],
        works: [],
        references: [],
      };
      const exploration = new MapExploration(
        {
          direction: "references",
          state: { graph, phase: "ready", basePhase: "ready", expansions: [] },
        } as unknown as PaperMapSession,
        () => undefined,
        (error) => assert.fail(String(error)),
      );
      assert.isFalse(exploration.addSubCore("local:x"));
      assert.isTrue(exploration.addSubCore("W2"));
      exploration.setLevel(2);
      assert.deepEqual([...exploration.requiredSources()], ["W2"]);
    });

    it("takes one role back and keeps the others, those found through it and their ways", async function () {
      await exploring(chain(), async (map) => {
        const { exploration } = map;
        await exploration.start();
        for (const id of ["W2", "W3", "W4"]) {
          assert.isTrue(exploration.addSubCore(id));
          await exploration.start();
        }
        assert.deepEqual(
          map.shown(),
          ["W1", "W2", "W20", "W3", "W30", "W4", "W40", "W5"].sort(),
        );
        const sent = map.requests.length;
        exploration.removeSubCore("W2");
        assert.deepEqual(map.subCores(), ["W3", "W4"]);
        assert.deepEqual(
          map.shown(),
          ["W1", "W2", "W3", "W30", "W4", "W40", "W5"].sort(),
          "only what W2 alone showed goes",
        );
        exploration.removeSubCore("W3");
        assert.deepEqual(
          map.shown(),
          ["W1", "W2", "W3", "W4", "W40", "W5"].sort(),
          "W3 stays as the way to W4",
        );
        await exploration.start();
        assert.lengthOf(map.requests, sent, "no read starts");
        exploration.removeSubCore("W4");
        assert.deepEqual(map.shown(), ["W1", "W2"]);
      });
    });

    it("keeps the way to a sub-core when Level is lowered", async function () {
      await exploring(chain(), async (map) => {
        const { exploration } = map;
        exploration.setLevel(3);
        await exploration.start();
        exploration.addSubCore("W4");
        await exploration.start();
        const sent = map.requests.length;
        exploration.setLevel(1);
        await exploration.start();
        assert.deepEqual(
          map.shown(),
          ["W1", "W2", "W3", "W4", "W40", "W5"].sort(),
        );
        assert.lengthOf(map.requests, sent);
      });
    });

    it("reads a source once for Level and for the role", async function () {
      await exploring(
        explore(
          { W1: [], W2: ["W1"], W3: ["W1"], W4: ["W2"], W5: ["W3"] },
          "citing",
        ),
        async (map) => {
          const { exploration, session } = map;
          await exploration.start();
          exploration.addSubCore("W3");
          await exploration.start();
          map.requests.splice(0);
          exploration.setLevel(2);
          await exploration.start();
          assert.deepEqual(map.sources(), ["W2"], "W3 has been read");
          exploration.addSubCore("W2");
          await exploration.start();
          assert.isEmpty(map.requests, "Level has read W2");
          assert.sameMembers(
            session.state.expansions.map((branch) => branch.source),
            ["W2", "W3"],
            "one job for each source",
          );
        },
      );
    });

    it("lets no filter change what is read", async function () {
      await exploring(chain(), async (map) => {
        const { exploration } = map;
        exploration.setLevel(2);
        await exploration.start();
        const required = [...exploration.requiredSources()];
        const sent = map.requests.length;
        exploration.setYear(3);
        await exploration.start();
        assert.deepEqual([...exploration.requiredSources()], required);
        assert.lengthOf(map.requests, sent);
      });
    });

    it("loses the role when a refresh of the base no longer finds the work, and counts it", async function () {
      await exploring(
        explore({ W1: ["W2", "W3"], W2: ["W4"], W3: ["W5"] }),
        async (map) => {
          const { exploration } = map;
          await exploration.start();
          exploration.addSubCore("W2");
          exploration.addSubCore("W3");
          await exploration.start();
          assert.equal(exploration.lost, 0);
          map.works.W1 = ["W3"];
          await exploration.refresh();
          assert.deepEqual(map.subCores(), ["W3"]);
          assert.equal(exploration.lost, 1);
          assert.deepEqual(map.shown(), ["W1", "W3", "W5"]);
          exploration.setLevel(2);
          await exploration.start();
          assert.equal(exploration.lost, 0, "the count is that of one run");
        },
      );
    });

    it("loses the role only when the branch that found the work has been replaced", async function () {
      await exploring(
        explore({ W1: [], W2: ["W1"], W3: ["W2"], W4: ["W3"] }, "citing"),
        async (map) => {
          const { exploration } = map;
          await exploration.start();
          for (const id of ["W2", "W3"]) {
            exploration.addSubCore(id);
            await exploration.start();
          }
          map.works.W3 = [];
          const branch = hold(map, "citing W2");
          const refreshed = exploration.refresh();
          await branch.started;
          assert.deepEqual(
            map.subCores(),
            ["W2", "W3"],
            "the base alone says nothing about W3",
          );
          branch.release();
          await refreshed;
          assert.deepEqual(map.subCores(), ["W2"]);
          assert.equal(exploration.lost, 1);
        },
      );
    });

    it("keeps every role at a replacement that fails or is interrupted", async function () {
      await exploring(
        explore({ W1: [], W2: ["W1"], W3: ["W2"], W4: ["W3"] }, "citing"),
        async (map) => {
          const { exploration, session } = map;
          await exploration.start();
          for (const id of ["W2", "W3"]) {
            exploration.addSubCore(id);
            await exploration.start();
          }
          const before = map.shown();
          map.works.W3 = [];
          map.hooks.before = (request) => {
            if (request.startsWith("citing W2")) throw new Error("offline");
          };
          await exploration.refresh();
          assert.deepEqual(map.subCores(), ["W2", "W3"]);
          assert.deepEqual(map.shown(), before);
          assert.equal(exploration.lost, 0);
          assert.equal(map.progress().failed, 1);
          const branch = hold(map, "citing W2");
          const refreshed = exploration.refresh();
          await branch.started;
          exploration.pauseByUser();
          branch.release();
          await refreshed;
          assert.equal(session.state.phase, "paused");
          assert.deepEqual(map.subCores(), ["W2", "W3"]);
          assert.deepEqual(map.shown(), before);
          await exploration.continueByUser();
          assert.deepEqual(map.subCores(), ["W2"], "the accepted one decides");
        },
      );
    });
  });

  describe("order of reading", function () {
    // Of the four works that cite W1, W5 has lines to two others and W4 none.
    const layers = () =>
      explore(
        {
          W1: [],
          W2: ["W1"],
          W3: ["W1"],
          W4: ["W1"],
          W5: ["W1", "W2", "W3"],
          W6: ["W4"],
          W7: ["W4", "W6"],
        },
        "citing",
      );

    it("reads the base, then a layer by the lines of its works, then the next layer", async function () {
      await exploring(layers(), async (map) => {
        const { exploration } = map;
        exploration.setLevel(3);
        await exploration.start();
        assert.deepEqual(
          map.sources(),
          ["W1", "W5", "W2", "W3", "W4", "W6", "W7"],
          "W2 and W3 have as many lines: by ID",
        );
        assert.deepEqual(map.progress(), {
          completeLevel: 3,
          pending: 0,
          failed: 0,
        });
      });
    });

    it("reads sub-cores first, in the order of choice", async function () {
      await exploring(layers(), async (map) => {
        const { exploration } = map;
        await exploration.start();
        exploration.pause();
        map.requests.splice(0);
        exploration.addSubCore("W4");
        exploration.addSubCore("W3");
        exploration.setLevel(2);
        assert.deepEqual(
          [...exploration.requiredSources()],
          ["W4", "W3", "W5", "W2"],
        );
        await exploration.start();
        assert.deepEqual(map.sources(), ["W4", "W3", "W5", "W2"]);
      });
    });

    it("finishes the request that runs before it turns to a new sub-core", async function () {
      await exploring(
        explore(
          {
            W1: [],
            W2: ["W1"],
            W3: ["W1"],
            W4: ["W2"],
            W5: ["W2"],
            W6: ["W3"],
          },
          "citing",
          1,
        ),
        async (map) => {
          const { exploration, session } = map;
          await exploration.start();
          map.requests.splice(0);
          const page = hold(map, "citing W2 *");
          exploration.setLevel(2);
          await page.started;
          assert.isTrue(exploration.addSubCore("W3"));
          assert.equal(session.state.phase, "loading");
          assert.equal(map.progress().pending, 2);
          page.release();
          await exploration.start();
          assert.deepEqual(
            map.requests,
            ["citing W2 *", "citing W3 *", "citing W2 1"],
            "its page is accepted and its cursor kept",
          );
          assert.deepEqual(map.shown(), ["W1", "W2", "W3", "W4", "W5", "W6"]);
        },
      );
    });

    it("does not go on with a source whose role was taken back", async function () {
      await exploring(
        explore({ W1: [], W2: ["W1"], W4: ["W2"], W5: ["W2"] }, "citing", 1),
        async (map) => {
          const { exploration } = map;
          await exploration.start();
          map.requests.splice(0);
          const page = hold(map, "citing W2 *");
          exploration.addSubCore("W2");
          await page.started;
          exploration.removeSubCore("W2");
          page.release();
          await exploration.start();
          assert.deepEqual(map.requests, ["citing W2 *"]);
          assert.equal(map.progress().pending, 0);
        },
      );
    });
  });

  describe("one run", function () {
    it("stops after 200 requests within a source, without an error, and goes on at its cursor", async function () {
      await exploring(many(500), async (map) => {
        const { exploration, session } = map;
        await exploration.start();
        assert.lengthOf(map.requests, 200);
        assert.equal(session.state.phase, "paused");
        assert.isUndefined(session.state.error);
        assert.isFalse(exploration.reading);
        assert.deepEqual(map.progress(), {
          completeLevel: 0,
          pending: 1,
          failed: 0,
        });
        assert.lengthOf(map.shown(), 200, "what was read is shown");
        await exploration.continueByUser();
        assert.lengthOf(map.requests, 400);
        assert.equal(map.requests[200], "citing W1 199");
        await exploration.continueByUser();
        assert.lengthOf(map.requests, 501);
        assert.equal(new Set(map.requests).size, 501, "nothing twice");
        assert.equal(session.state.phase, "ready");
        assert.equal(map.progress().pending, 0);
      });
    });

    it("leaves nothing to continue when the last allowed request ends the work", async function () {
      await exploring(many(199), async (map) => {
        await map.exploration.start();
        assert.lengthOf(map.requests, 200);
        assert.equal(map.session.state.phase, "ready");
        assert.deepEqual(map.progress(), {
          completeLevel: 1,
          pending: 0,
          failed: 0,
        });
      });
    });

    it("counts what leaves the computer, not what the cache answers", async function () {
      await exploring(
        explore({
          W1: Array.from({ length: 300 }, (_, index) => `W${1000 + index}`),
        }),
        async (map) => {
          const { exploration } = map;
          exploration.setLevel(2);
          await exploration.start();
          assert.lengthOf(
            map.requests,
            4,
            "the paper and three batches; 300 lists were in them",
          );
          assert.deepEqual(map.progress(), {
            completeLevel: 2,
            pending: 0,
            failed: 0,
          });
        },
      );
    });

    it("is renewed by a higher Level, a sub-core, Continue and Refresh, not by the rest", async function () {
      await exploring(many(1500), async (map) => {
        const { exploration } = map;
        const sent = () => map.requests.splice(0).length;
        await exploration.start();
        assert.equal(sent(), 200, "opening the Map");

        await exploration.start();
        assert.equal(sent(), 0, "a redraw");
        exploration.pause();
        await exploration.start();
        assert.equal(sent(), 0, "navigation away and back");
        exploration.setYear(5);
        await exploration.start();
        assert.equal(sent(), 0, "a filter");

        exploration.setLevel(3);
        await exploration.start();
        assert.equal(sent(), 200, "a higher Level");
        exploration.setLevel(2);
        await exploration.start();
        assert.equal(sent(), 0, "a lower Level");

        exploration.addSubCore("W1000");
        await exploration.start();
        assert.equal(sent(), 200, "a new sub-core");
        exploration.removeSubCore("W1000");
        await exploration.start();
        assert.equal(sent(), 0, "a role taken back");

        await exploration.continueByUser();
        assert.equal(sent(), 200, "Continue");
        await exploration.refresh();
        assert.equal(sent(), 200, "Refresh");
        assert.isFalse(exploration.reading);
      });
    });

    it("keeps its allowance through navigation and through acts while it goes on, except Refresh", async function () {
      await exploring(many(1500), async (map) => {
        const { exploration } = map;
        const at = async (count: number) => {
          let release!: () => void;
          const held = new Promise<void>((resolve) => (release = resolve));
          await new Promise<void>((resolve) => {
            map.hooks.before = () => {
              if (map.requests.length < count) return undefined;
              map.hooks.before = undefined;
              resolve();
              return held;
            };
          });
          return release;
        };
        void exploration.start();
        const first = await at(50);
        assert.isTrue(exploration.reading);
        exploration.setLevel(2);
        exploration.addSubCore("W1000");
        void exploration.continueByUser();
        first();
        const second = await at(120);
        exploration.pause();
        second();
        await exploration.start();
        assert.lengthOf(map.requests, 200);
        assert.isFalse(exploration.reading);

        map.requests.splice(0);
        void exploration.continueByUser();
        const third = await at(50);
        const refreshed = exploration.refresh();
        third();
        await refreshed;
        assert.lengthOf(map.requests, 250, "a run of its own");
      });
    });

    it("reads on after a Pause by the user only at Continue or Refresh", async function () {
      await exploring(
        explore(
          {
            W1: [],
            W2: ["W1"],
            W3: ["W1"],
            W4: ["W2"],
            W5: ["W3"],
            W6: ["W4"],
          },
          "citing",
        ),
        async (map) => {
          const { exploration } = map;
          await exploration.start();
          exploration.pauseByUser();
          map.requests.splice(0);
          exploration.setLevel(2);
          exploration.addSubCore("W3");
          await exploration.start();
          exploration.pause();
          await exploration.start();
          assert.isEmpty(map.requests);
          assert.isFalse(exploration.reading);
          assert.equal(map.progress().pending, 2);
          await exploration.continueByUser();
          assert.deepEqual(map.sources(), ["W3", "W2"]);
          exploration.pauseByUser();
          await exploration.refresh();
          assert.deepEqual(map.sources(), ["W1", "W3", "W2"]);
          exploration.setLevel(3);
          await exploration.start();
          assert.deepEqual(map.sources(), ["W4", "W5"], "Refresh ends it");
        },
      );
    });

    it("goes past a source that failed and repeats it only at Continue", async function () {
      await exploring(
        explore(
          { W1: [], W2: ["W1"], W3: ["W1"], W4: ["W2"], W5: ["W3"] },
          "citing",
        ),
        async (map) => {
          const { exploration } = map;
          map.hooks.before = (request) => {
            if (request.startsWith("citing W2")) throw new Error("offline");
          };
          exploration.setLevel(2);
          await exploration.start();
          assert.deepEqual(map.sources(), ["W1", "W2", "W3"]);
          assert.deepEqual(map.progress(), {
            completeLevel: 1,
            pending: 0,
            failed: 1,
          });
          map.hooks.before = undefined;
          exploration.setLevel(3);
          await exploration.start();
          assert.deepEqual(map.sources(), ["W5"], "a new run does not");
          await exploration.continueByUser();
          assert.deepEqual(map.sources(), ["W2", "W4"]);
          assert.deepEqual(map.progress(), {
            completeLevel: 3,
            pending: 0,
            failed: 0,
          });
        },
      );
    });

    it("reads the work first whose card asks to go on", async function () {
      await exploring(
        explore({ W1: [], W2: ["W1"], W3: ["W1"], W4: ["W1"] }, "citing"),
        async (map) => {
          const { exploration } = map;
          await exploration.start();
          exploration.pauseByUser();
          exploration.setLevel(2);
          map.requests.splice(0);
          await exploration.continueByUser("W3");
          assert.deepEqual(map.sources(), ["W3", "W2", "W4"]);
        },
      );
    });

    it("stops at a base that failed; Continue repeats it", async function () {
      await exploring(
        explore({ W1: [], W2: ["W1"], W3: ["W2"] }, "citing"),
        async (map) => {
          const { exploration, session } = map;
          map.hooks.before = (request) => {
            if (request.startsWith("citing W1")) throw new Error("offline");
          };
          exploration.setLevel(2);
          await exploration.start();
          assert.equal(session.state.phase, "error");
          assert.deepEqual(map.progress(), {
            completeLevel: 0,
            pending: 0,
            failed: 1,
          });
          map.hooks.before = undefined;
          await exploration.start();
          assert.equal(session.state.phase, "error");
          map.requests.splice(0);
          await exploration.continueByUser();
          assert.deepEqual(map.sources(), ["W1", "W2"]);
        },
      );
    });

    it("asks again from the star's own card for a list that OpenAlex did not have, as from another card", async function () {
      await exploring(explore({ W1: null, W2: [] }), async (map) => {
        const { exploration, session, requests } = map;
        await exploration.start();
        assert.equal(session.state.basePhase, "unavailable");
        requests.splice(0);
        await exploration.continueByUser("W1");
        assert.deepEqual(requests, ["work W1"], "once");
        map.works.W1 = ["W2"];
        await exploration.continueByUser("W1");
        assert.equal(session.state.basePhase, "ready");
        assert.deepEqual(map.shown(), ["W1", "W2"]);
      });
    });

    it("does not ask again at Continue for a list that OpenAlex does not have; Refresh does", async function () {
      await exploring(
        explore({ W1: ["W2", "W3"], W2: null, W3: ["W4"], W4: [] }),
        async (map) => {
          const { exploration, session, requests } = map;
          await exploration.start();
          // The base says so too: W2 is one of its works.
          assert.equal(session.state.basePhase, "partial");
          exploration.setLevel(2);
          await exploration.start();
          assert.deepInclude(
            session.state.expansions.map(({ source, phase }) => [
              source,
              phase,
            ]),
            ["W2", "unavailable"],
          );
          requests.splice(0);
          await exploration.continueByUser();
          assert.deepEqual(requests, ["batch W2"], "the works of the base");
          map.works.W2 = ["W5"];
          await exploration.continueByUser();
          assert.equal(session.state.basePhase, "ready");
          assert.isFalse(
            exploration.canContinue(session.state),
            "nothing that Continue could change",
          );
          assert.equal(map.progress().failed, 1);
          await exploration.refresh();
          assert.deepEqual(map.progress(), {
            completeLevel: 2,
            pending: 0,
            failed: 0,
          });
        },
      );
    });
  });

  it("counts each required source once, a sub-core in a layer too", async function () {
    await exploring(
      explore(
        { W1: [], W2: ["W1"], W3: ["W1"], W4: ["W2"], W5: ["W4"] },
        "citing",
      ),
      async (map) => {
        const { exploration } = map;
        exploration.setLevel(2);
        await exploration.start();
        exploration.pauseByUser();
        exploration.addSubCore("W2");
        assert.deepEqual(map.progress(), {
          completeLevel: 2,
          pending: 0,
          failed: 0,
        });
        exploration.addSubCore("W4");
        assert.deepEqual(
          map.progress(),
          { completeLevel: 2, pending: 1, failed: 0 },
          "a sub-core beyond Level does not change how far Level was read",
        );
        exploration.setLevel(3);
        assert.deepEqual(map.progress(), {
          completeLevel: 2,
          pending: 1,
          failed: 0,
        });
      },
    );
  });

  it("finishes the read of a sub-core and reports its real page count", async function () {
    const map = explore(
      {
        W1: [],
        W2: ["W1"],
        ...Object.fromEntries(
          Array.from({ length: 120 }, (_, index) => [`W${index + 3}`, ["W2"]]),
        ),
      },
      "citing",
    );
    const { exploration, session } = map;
    try {
      await exploration.start();
      const page = hold(map, "citing W2 100");
      assert.isTrue(exploration.addSubCore("W2"));
      await page.started;
      assert.equal(session.state.phase, "loading");
      assert.deepEqual(session.state.readProgress, {
        stage: "neighborhood",
        completed: 100,
        total: 120,
      });
      assert.equal(map.progress().pending, 1);
      page.release();
      await exploration.start();
      assert.equal(session.state.phase, "ready");
      assert.isUndefined(session.state.readProgress);
      assert.equal(map.progress().pending, 0);
      assert.lengthOf(
        map.requests.filter((request) => request.startsWith("citing W2")),
        2,
        "the source is not read again",
      );
      assert.include(
        projectCitationGraph(session.state.graph!).nodes.map((n) => n.id),
        "W122",
      );
    } finally {
      await map.dispose();
    }
  });

  it("counts the base as unfinished before the first answer, and as failed when that fails", async function () {
    await exploring(chain(), async (map) => {
      const { exploration, session } = map;
      const unread = { completeLevel: 0, pending: 1, failed: 0 };
      const more = () => exploration.canContinue(session.state);
      assert.deepEqual(map.progress(), unread);
      assert.isFalse(more(), "the first run has not begun");
      const lookup = hold(map, "work W1");
      const reading = exploration.start();
      await lookup.started;
      assert.isFalse(more(), "it reads by itself");
      exploration.pauseByUser();
      lookup.release();
      await reading;
      assert.isUndefined(session.state.graph);
      assert.deepEqual(map.progress(), unread);
      assert.isTrue(more());
      map.hooks.before = () => {
        throw new Error("offline");
      };
      await exploration.continueByUser();
      assert.isUndefined(session.state.graph);
      assert.deepEqual(map.progress(), { ...unread, pending: 0, failed: 1 });
      assert.isTrue(more());
      map.hooks.before = undefined;
      await exploration.continueByUser();
      assert.deepEqual(map.progress(), {
        completeLevel: 1,
        pending: 0,
        failed: 0,
      });
      assert.isFalse(more(), "nothing is left");
    });
  });

  describe("both relations of the star", function () {
    const ids = (from: number, count: number) =>
      Array.from({ length: count }, (_, index) => `W${from + index}`);
    /** W1 cites `references` and is cited by `citing`, a page of 100 each. */
    const both = (
      references: string[] | null,
      citing: string[],
      pageSize = 100,
    ) => {
      const works: Record<string, string[] | null> = {
        ...Object.fromEntries((references ?? []).map((id) => [id, []])),
        ...Object.fromEntries(citing.map((id) => [id, ["W1"]])),
        W1: references,
      };
      return explore(works, "both", pageSize);
    };
    const kinds = (map: Explored) =>
      map.requests
        .splice(0)
        .map((request) =>
          request.startsWith("batch")
            ? `batch ${request.split(" ").length - 1}`
            : request,
        );
    const sides = (map: Explored) =>
      (["references", "citing"] as const).map((side) =>
        map.exploration.sideState(map.session.state, side),
      );
    const listed = (map: Explored, key: "base" | "expand:W1:citing") =>
      map.session.state.graph?.neighborhoods.find((n) => n.key === key)?.ids;
    const fail = (map: Explored, text: string) => {
      map.hooks.before = (request) => {
        if (request.startsWith(text)) throw new Error("offline");
      };
    };

    it("shows the first batch of references and the first page of citing works before the rest of either, and looks the star up once", async function () {
      await exploring(both(ids(1000, 250), ids(5000, 250)), async (map) => {
        await map.exploration.start();
        const order = [
          "work W1",
          "batch 100",
          "citing W1 *",
          "batch 100",
          "batch 50",
          "citing W1 100",
          "citing W1 200",
        ];
        assert.deepEqual(kinds(map), order);
        assert.lengthOf(map.shown(), 501);
        assert.deepEqual(sides(map), ["complete", "complete"]);
        assert.deepEqual(map.progress(), {
          completeLevel: 1,
          pending: 0,
          failed: 0,
        });
        await map.exploration.refresh();
        assert.deepEqual(kinds(map), order, "a Refresh looks it up once too");
        assert.deepEqual(sides(map), ["complete", "complete"]);
      });
    });

    it("spends one allowance on both lists", async function () {
      await exploring(both(ids(1000, 1), ids(5000, 250), 1), async (map) => {
        await map.exploration.start();
        assert.lengthOf(map.requests, 200);
        assert.deepEqual(sides(map), ["complete", "paused"]);
        assert.isTrue(map.exploration.canContinue(map.session.state));
        map.requests.splice(0);
        await map.exploration.continueByUser();
        assert.equal(map.requests[0], "citing W1 198", "where it stopped");
        assert.lengthOf(map.requests, 52);
        assert.deepEqual(sides(map), ["complete", "complete"]);
      });
    });

    for (const [side, text, again, states] of [
      ["references", "batch", ["batch 2"], ["failed", "complete"]],
      ["citing", "citing", ["citing W1 *"], ["complete", "failed"]],
    ] as const)
      it(`finishes the other list when the ${side} fail, and repeats these alone at Continue`, async function () {
        await exploring(both(["W2", "W3"], ["W4", "W5"]), async (map) => {
          fail(map, text);
          await map.exploration.start();
          assert.deepEqual(sides(map), [...states]);
          assert.deepEqual(map.progress(), {
            completeLevel: 0,
            pending: 0,
            failed: 1,
          });
          assert.includeMembers(
            map.shown(),
            side === "references" ? ["W2", "W3", "W4", "W5"] : ["W2", "W3"],
            "what was accepted stays",
          );
          kinds(map);
          await map.exploration.continueByUser();
          assert.deepEqual(kinds(map), [...again], "once for each press");
          map.hooks.before = undefined;
          await map.exploration.continueByUser("W1");
          assert.deepEqual(
            kinds(map),
            [...again],
            "the star's card does the same",
          );
          assert.deepEqual(sides(map), ["complete", "complete"]);
          assert.deepEqual(map.shown(), ["W1", "W2", "W3", "W4", "W5"]);
        });
      });

    it("goes on with both lists from the star's card", async function () {
      await exploring(both(["W2"], ["W3"]), async (map) => {
        map.hooks.before = (request) => {
          if (!request.startsWith("work")) throw new Error("offline");
        };
        await map.exploration.start();
        assert.deepEqual(sides(map), ["failed", "failed"]);
        map.hooks.before = undefined;
        kinds(map);
        await map.exploration.continueByUser("W1");
        assert.deepEqual(kinds(map), ["batch 1", "citing W1 *"]);
        assert.deepEqual(sides(map), ["complete", "complete"]);
      });
    });

    it("stops both lists when the star is not found, and continues both", async function () {
      await exploring(both(["W2"], ["W3"]), async (map) => {
        fail(map, "work");
        await map.exploration.start();
        assert.deepEqual(kinds(map), ["work W1"]);
        assert.deepEqual(sides(map), ["failed", "failed"]);
        map.hooks.before = undefined;
        await map.exploration.continueByUser();
        assert.deepEqual(kinds(map), ["work W1", "batch 1", "citing W1 *"]);
        assert.deepEqual(sides(map), ["complete", "complete"]);
      });
    });

    it("goes on after a Pause between the lists with what is pending alone", async function () {
      await exploring(both(["W2"], ["W3", "W4"], 1), async (map) => {
        const page = hold(map, "citing W1 1");
        const reading = map.exploration.start();
        await page.started;
        assert.deepEqual(sides(map), ["complete", "loading"]);
        map.exploration.pauseByUser();
        page.release();
        await reading;
        assert.deepEqual(sides(map), ["complete", "paused"]);
        assert.deepEqual(map.shown(), ["W1", "W2", "W3"]);
        kinds(map);
        await map.exploration.continueByUser();
        assert.deepEqual(kinds(map), ["citing W1 1"]);
        assert.deepEqual(map.shown(), ["W1", "W2", "W3", "W4"]);
      });
    });

    it("tells an empty list from one that OpenAlex does not have, which Refresh alone asks for", async function () {
      await exploring(both([], []), async (map) => {
        await map.exploration.start();
        assert.deepEqual(sides(map), ["complete", "complete"]);
        assert.deepEqual(map.shown(), ["W1"]);
      });
      await exploring(both(null, ["W3"]), async (map) => {
        await map.exploration.start();
        assert.deepEqual(sides(map), ["unavailable", "complete"]);
        assert.deepEqual(map.shown(), ["W1", "W3"]);
        assert.isFalse(map.exploration.canContinue(map.session.state));
        kinds(map);
        await map.exploration.continueByUser("W1");
        assert.isEmpty(kinds(map));
        map.works.W1 = ["W2"];
        await map.exploration.refresh();
        assert.deepEqual(sides(map), ["complete", "complete"]);
        assert.deepEqual(map.shown(), ["W1", "W2", "W3"]);
        map.works.W1 = null;
        map.works.W4 = ["W1"];
        await map.exploration.refresh();
        assert.deepEqual(sides(map), ["unavailable", "complete"]);
        assert.deepEqual(listed(map, "base"), ["W2"], "the last list stands");
        assert.deepEqual(map.shown(), ["W1", "W2", "W3", "W4"]);
      });
    });

    it("keeps each list until its replacement is complete, and uses no late answer", async function () {
      await exploring(both(["W2"], ["W3", "W4"], 1), async (map) => {
        await map.exploration.start();
        delete map.works.W3;
        delete map.works.W4;
        map.works.W1 = ["W6"];
        map.works.W7 = ["W1"];
        map.works.W8 = ["W1"];
        const late = hold(map, "citing W1 1");
        const first = map.exploration.refresh();
        await late.started;
        assert.deepEqual(listed(map, "base"), ["W6"]);
        assert.deepEqual(listed(map, "expand:W1:citing"), ["W3", "W4"]);
        assert.deepEqual(sides(map), ["complete", "loading"]);
        map.works.W1 = ["W9"];
        delete map.works.W7;
        const second = map.exploration.refresh();
        late.release();
        await Promise.all([first, second]);
        assert.deepEqual(listed(map, "base"), ["W9"]);
        assert.deepEqual(listed(map, "expand:W1:citing"), ["W8"]);
        fail(map, "citing W1");
        await map.exploration.refresh();
        assert.deepEqual(sides(map), ["complete", "failed"]);
        assert.deepEqual(listed(map, "expand:W1:citing"), ["W8"]);
      });
    });

    it("shows accepted works without their details and asks for these alone", async function () {
      await exploring(both(["W2", "W3"], ["W4"]), async (map) => {
        map.missing.add("W3");
        await map.exploration.start();
        assert.deepEqual(sides(map), ["incomplete", "complete"]);
        assert.deepEqual(map.shown(), ["W1", "W2", "W3", "W4"]);
        assert.isTrue(map.exploration.canContinue(map.session.state));
        map.missing.clear();
        map.requests.splice(0);
        await map.exploration.continueByUser();
        assert.deepEqual(map.requests, ["batch W3"]);
        assert.deepEqual(sides(map), ["complete", "complete"]);
      });
    });

    it("keeps to one level and has no planets", async function () {
      await exploring(both(["W2"], ["W3"]), async (map) => {
        map.works.W2 = ["W8"];
        await map.exploration.start();
        kinds(map);
        map.exploration.setLevel(2);
        assert.isFalse(map.exploration.addSubCore("W2"));
        await map.exploration.start();
        assert.equal(map.exploration.level, 1);
        assert.isEmpty(map.subCores());
        assert.isEmpty(kinds(map));
        assert.deepEqual(map.shown(), ["W1", "W2", "W3"]);
      });
    });
  });

  describe("overview", function () {
    /** Works as `[id, layer, citations]`, lines as pairs of ids. */
    const graph = (
      works: readonly (readonly [string, number, number?])[],
      lines: readonly (readonly [string, string])[],
    ): GraphProjection => ({
      nodes: works.map(([id, depth, citedByCount]) => ({
        id,
        depth,
        metadata:
          citedByCount === undefined
            ? null
            : {
                id,
                title: null,
                doi: null,
                publicationDate: null,
                venue: null,
                landingPageUrl: null,
                pdfUrl: null,
                authors: [],
                citedByCount,
                references: { status: "not-requested" as const },
              },
      })),
      edges: lines.map(([citing, referenced]) => ({
        citing,
        referenced,
        evidence: [],
        disputed: false,
      })),
      contextRoot: null,
      scopeCount: works.length,
    });
    const named = (prefix: string, count: number) =>
      Array.from(
        { length: count },
        (_, index) => `${prefix}${String(index).padStart(3, "0")}`,
      );
    const drawn = (overview: ReturnType<typeof mapDrawingOverview>) =>
      overview.visible.nodes.map((node) => node.id).sort();
    const starting = (ids: readonly string[], prefix: string) =>
      ids.filter((id) => id.startsWith(prefix));

    it("draws everything up to 200 works and 2000 lines", function () {
      const all = graph(
        [["R", 0], ...named("a", 199).map((id) => [id, 1] as const)],
        [],
      );
      const overview = mapDrawingOverview(all, { root: "R" });
      assert.isFalse(overview.limited);
      assert.strictEqual(overview.visible, all);
    });

    it("takes the Main Core, the selected work and the sub-cores, the last chosen first", function () {
      // The other works have more lines and citations than any chosen one.
      const cores = named("c", 250);
      const others = named("x", 100);
      const all = graph(
        [
          ["R", 0],
          ["s", 3],
          ...cores.map((id) => [id, 2] as const),
          ...others.map((id) => [id, 1, 9] as const),
        ],
        others.map((id) => [id, "R"] as const),
      );
      const subCores = new Set(cores);
      const overview = mapDrawingOverview(all, {
        root: "R",
        selected: "s",
        subCores,
      });
      assert.isTrue(overview.limited);
      assert.deepEqual(
        drawn(overview),
        ["R", "s", ...cores.slice(-198)].sort(),
        "the 52 chosen first have no place",
      );
      // One role fewer and nothing selected: two places open.
      subCores.delete("c249");
      assert.deepEqual(
        drawn(mapDrawingOverview(all, { root: "R", subCores })),
        ["R", ...cores.slice(50, 249)].sort(),
        "the last chosen of those without a place return first",
      );
    });

    it("then takes the way to each of these, whole or not at all", function () {
      // The paper, s, t and 196 others leave one place: too few for the way of s.
      const cores = named("c", 196);
      const works = [
        ["R", 0],
        ["p1", 1],
        ["p2", 2],
        ["s", 3],
        ["q1", 1],
        ["t", 2],
        ...cores.map((id) => [id, 1] as const),
        ...named("x", 50).map((id) => [id, 1, 9] as const),
      ] as const;
      const all = graph(
        works,
        named("x", 50).map((id) => [id, "R"] as const),
      );
      const parents = new Map([
        ["s", "p2"],
        ["p2", "p1"],
        ["t", "q1"],
      ]);
      const tight = drawn(
        mapDrawingOverview(all, {
          root: "R",
          selected: "s",
          subCores: ["t", ...cores],
          parents,
        }),
      );
      assert.include(tight, "q1", "the way of t fits");
      assert.notIncludeMembers(tight, ["p1"]);
      assert.notInclude(tight, "p2", "a way of two works does not fit in one");
      const room = drawn(
        mapDrawingOverview(all, {
          root: "R",
          selected: "s",
          subCores: ["t", ...cores.slice(10)],
          parents,
        }),
      );
      assert.includeMembers(room, ["p1", "p2", "q1"]);
      // A work that Year or the list hides is not brought back as a way.
      const hidden = drawn(
        mapDrawingOverview(
          graph(
            works.filter(([id]) => id !== "p2"),
            [],
          ),
          { root: "R", selected: "s", subCores: ["t"], parents },
        ),
      );
      assert.includeMembers(hidden, ["s", "p1"]);
      assert.notInclude(hidden, "p2");
    });

    it("then takes neighbours in turn, one for the selected work and one for each sub-core", function () {
      const all = graph(
        [
          ["R", 0],
          ["s", 1],
          ["c", 1],
          ...named("n", 150).map((id) => [id, 2, 5] as const),
          ...named("m", 150).map((id) => [id, 2] as const),
          ["both", 2],
          ...named("x", 100).map((id) => [id, 1, 99] as const),
        ],
        [
          ...named("n", 150).map((id) => [id, "s"] as const),
          ...named("m", 150).map((id) => [id, "c"] as const),
          ["both", "s"],
          ["both", "c"],
          ...named("x", 100).map((id) => [id, "R"] as const),
        ],
      );
      const ids = drawn(
        mapDrawingOverview(all, { root: "R", selected: "s", subCores: ["c"] }),
      );
      assert.lengthOf(ids, 200);
      assert.include(ids, "both", "it has lines to two works already taken");
      // 197 places: the common one is taken in the turn of s and skipped for c.
      assert.lengthOf(starting(ids, "n"), 98);
      assert.lengthOf(starting(ids, "m"), 98);
      assert.isEmpty(starting(ids, "x"));
    });

    it("then takes layer 1 before the deeper works, each time the one with the most lines to those taken", function () {
      const first = named("a", 150);
      const deep = named("d", 100);
      const all = graph(
        [
          ["R", 0],
          ...first.map((id) => [id, 1] as const),
          ...deep.map((id) => [id, 2] as const),
          ["hub", 2, 1],
          ["next", 2],
          ["cited", 2, 70],
        ],
        [
          ...first.map((id) => [id, "R"] as const),
          ...deep.map((id) => [id, "a000"] as const),
          ...first.slice(0, 40).map((id) => ["hub", id] as const),
          // Their count is renewed when hub has been taken.
          ["next", "hub"],
          ["next", "a001"],
          ["cited", "a002"],
        ],
      );
      const overview = mapDrawingOverview(all, { root: "R" });
      const ids = drawn(overview);
      assert.lengthOf(ids, 200);
      assert.lengthOf(starting(ids, "a"), 150, "layer 1 is complete");
      assert.includeMembers(ids, ["hub", "next", "cited"]);
      assert.deepEqual(
        starting(ids, "d"),
        deep.slice(0, 46),
        "equal ones go by ID",
      );

      const full = named("a", 199);
      const crowded = graph(
        [["R", 0], ...full.map((id) => [id, 1] as const), ["hub", 2, 1]],
        [
          ...full.map((id) => [id, "R"] as const),
          ...full.slice(0, 40).map((id) => ["hub", id] as const),
        ],
      );
      assert.notInclude(
        drawn(mapDrawingOverview(crowded, { root: "R" })),
        "hub",
        "no deeper work comes before the last of layer 1",
      );
    });

    it("ranks by lines, then by citations, then by ID, and counts anew after each work", function () {
      // Every work of layer 1 has a line to the paper. z1 has the most citations
      // and is taken first; then y has two lines, then w, which cites y, two.
      const others = named("a", 230);
      const all = graph(
        [
          ["R", 0],
          ...others.map((id, index) => [id, 1, index < 200 ? 1 : 2] as const),
          ["z1", 1, 50],
          ["y", 1],
          ["w", 1],
        ],
        [
          ...[...others, "z1", "y", "w"].map((id) => [id, "R"] as const),
          ["y", "z1"],
          ["w", "y"],
        ],
      );
      const ids = drawn(mapDrawingOverview(all, { root: "R" }));
      assert.includeMembers(ids, ["z1", "y", "w"]);
      assert.deepEqual(
        starting(ids, "a"),
        [...others.slice(0, 166), ...others.slice(200)].sort(),
        "30 with more citations, then 166 by ID",
      );
    });

    it("takes a work without the one that led to it", function () {
      // hub cites the paper's whole first layer that is drawn; its parent has no
      // line to anything but the paper and the fewest citations.
      const first = named("a", 210);
      const all = graph(
        [
          ["R", 0],
          ...first.map((id) => [id, 1, 3] as const),
          ["zparent", 1, 1],
          ["hub", 2],
        ],
        [
          ...first.map((id) => [id, "R"] as const),
          ["zparent", "R"],
          ["hub", "zparent"],
        ],
      );
      const ids = drawn(
        mapDrawingOverview(all, {
          root: "R",
          subCores: ["hub"],
          parents: new Map([["hub", "gone"]]),
        }),
      );
      assert.include(ids, "hub");
      const without = graph(
        [
          ["R", 0],
          ["s", 1],
          ...named("n", 250).map((id) => [id, 3] as const),
          ["parent", 2],
        ],
        named("n", 250).map((id) => [id, "s"] as const),
      );
      const near = drawn(
        mapDrawingOverview(without, {
          root: "R",
          selected: "s",
          parents: new Map(named("n", 250).map((id) => [id, "parent"])),
        }),
      );
      assert.lengthOf(starting(near, "n"), 198);
      assert.notInclude(near, "parent");
    });

    it("gives no place to what Year or the list hides", function () {
      const all = graph(
        [["R", 0], ...named("a", 250).map((id) => [id, 1] as const)],
        [],
      );
      const ids = drawn(
        mapDrawingOverview(all, {
          root: "R",
          selected: "hidden",
          subCores: ["hidden-too"],
        }),
      );
      assert.lengthOf(ids, 200);
      assert.deepEqual(ids, ["R", ...named("a", 199)]);
    });

    it("draws the same for the same graph in any order", function () {
      const a = named("a", 180);
      const b = named("b", 180);
      const all = graph(
        [
          ["R", 0],
          ...a.map((id, index) => [id, 1, index % 7] as const),
          ...b.map((id, index) => [id, 2, index % 5] as const),
        ],
        [
          ...a.map((id) => [id, "R"] as const),
          ...a.flatMap((_, index) =>
            [1, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47].map(
              (step) => [b[(index * step) % 180], a[index]] as const,
            ),
          ),
        ].filter(
          ([citing, referenced], index, lines) =>
            lines.findIndex(
              (line) => line[0] === citing && line[1] === referenced,
            ) === index,
        ),
      );
      const chosen = {
        root: "R",
        selected: "b090",
        subCores: ["a010", "b020"],
        parents: new Map(b.map((id, index) => [id, a[index]])),
      };
      const lines = (overview: ReturnType<typeof mapDrawingOverview>) =>
        overview.visible.edges
          .map((edge) => `${edge.citing}>${edge.referenced}`)
          .sort();
      const once = mapDrawingOverview(all, chosen);
      const again = mapDrawingOverview(
        {
          ...all,
          nodes: [...all.nodes].reverse(),
          edges: [...all.edges].reverse(),
        },
        chosen,
      );
      assert.deepEqual(drawn(once), drawn(again));
      assert.deepEqual(lines(once), lines(again));
    });

    it("draws 2000 lines: the selected work's, those to a parent, the sub-cores', then by ID", function () {
      // 199 works that all cite one another in one direction: 19 701 lines.
      const ids = named("a", 199);
      const all = graph(
        [
          ["R", 0],
          ...ids.map((id, index) => [id, index < 100 ? 1 : 2] as const),
        ],
        [
          ...ids.flatMap((citing, index) =>
            ids
              .slice(0, index)
              .map((referenced) => [citing, referenced] as const),
          ),
          ...ids.slice(0, 100).map((id) => [id, "R"] as const),
        ],
      );
      const parents = new Map(
        ids.slice(100).map((id, index) => [id, ids[index]]),
      );
      const overview = mapDrawingOverview(all, {
        root: "R",
        selected: "a198",
        subCores: ["a150"],
        parents,
      });
      assert.isTrue(overview.limited);
      assert.lengthOf(overview.visible.nodes, 200, "every work has its place");
      const { edges } = overview.visible;
      assert.lengthOf(edges, 2000);
      const pairs = new Set(
        edges.map((edge) => `${edge.citing}>${edge.referenced}`),
      );
      for (const id of ids.slice(0, 198))
        assert.isTrue(pairs.has(`a198>${id}`), `the selected work and ${id}`);
      for (const [id, parent] of parents)
        assert.isTrue(pairs.has(`${id}>${parent}`), `${id} and its parent`);
      for (const id of ids.slice(0, 100))
        assert.isTrue(pairs.has(`${id}>R`), `${id} and the paper`);
      for (const id of ids.slice(0, 150))
        assert.isTrue(pairs.has(`a150>${id}`), `the sub-core and ${id}`);
      for (const id of ids.slice(151))
        assert.isTrue(pairs.has(`${id}>a150`), `${id} and the sub-core`);
      // What is left goes by ID: the works at the start have all their lines.
      assert.isTrue(pairs.has("a040>a039"));
      assert.isFalse(pairs.has("a197>a196"));
      assert.lengthOf(all.edges, 19801, "the accepted graph is unchanged");
    });

    /** `left` works that the star cites, `right` that cite it. */
    const halves = (
      left: number,
      right: number,
      shared: number,
      lines: readonly (readonly [string, string])[] = [],
    ) => {
      const l = named("l", left),
        s = named("s", shared),
        r = named("r", right);
      const visible = graph(
        [["R", 0], ...[...l, ...s, ...r].map((id) => [id, 1] as const)],
        [
          ...[...l, ...s].map((id) => ["R", id] as const),
          ...[...s, ...r].map((id) => [id, "R"] as const),
          ...lines,
        ],
      );
      return {
        visible,
        options: {
          root: "R",
          sides: {
            references: new Set([...l, ...s]),
            citing: new Set([...s, ...r]),
          },
        },
      };
    };
    const shares = (overview: ReturnType<typeof mapDrawingOverview>) =>
      ["R", "l", "s", "r"].map(
        (prefix) => starting(drawn(overview), prefix).length,
      );

    for (const [left, right, shared, expected] of [
      [40, 3000, 0, [1, 40, 0, 159]],
      [3000, 40, 0, [1, 159, 0, 40]],
      [500, 500, 0, [1, 100, 0, 99]],
      [150, 60, 0, [1, 139, 0, 60]],
    ] as const)
      it(`shares the 200 places among ${left} references and ${right} citing works`, function () {
        const { visible, options } = halves(left, right, shared);
        assert.deepEqual(shares(mapDrawingOverview(visible, options)), [
          ...expected,
        ]);
      });

    it("charges a shared work to the references alone, and the selected work to its own side", function () {
      const { visible, options } = halves(60, 300, 60);
      const overview = mapDrawingOverview(visible, {
        ...options,
        selected: "r299",
      });
      const [star, left, shared, right] = shares(overview);
      assert.deepEqual([star, left, shared, right], [1, 60, 40, 99]);
      assert.include(drawn(overview), "r299");
    });

    it("draws the star's own lines before all others", function () {
      const l = named("l", 99),
        r = named("r", 99);
      const others = r.flatMap((citing, i) =>
        Array.from(
          { length: 22 },
          (_, j) => [citing, l[(i + j) % 99]] as const,
        ),
      );
      const { visible, options } = halves(99, 99, 0, others);
      const { edges } = mapDrawingOverview(visible, {
        ...options,
        selected: "r000",
      }).visible;
      assert.lengthOf(edges, 2000);
      const star = (edge: { citing: string; referenced: string }) =>
        edge.citing === "R" || edge.referenced === "R";
      assert.lengthOf(edges.filter(star), 198);
      assert.isTrue(edges.slice(0, 198).every(star));
    });
  });
});

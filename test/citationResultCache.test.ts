import { assert } from "chai";
import {
  CitationResultCacheStore,
  CitationResultCacheValidationError,
  createCitationResultCacheEntry,
  parseCitationResultCacheEntry,
  persistCitationResultCacheWrites,
  readCurrentCitationResultCache,
  readCitationResultCache,
  type CitationResultCacheIO,
} from "../src/modules/citationResultCache";
import type { OpenAlexCitingWork } from "../src/modules/openalex";

const target = { libraryID: 1, key: "ABC123" };

const work: OpenAlexCitingWork = {
  id: "https://openalex.org/W123",
  title: "A citing work",
  publication_date: "2026-08-31",
  doi: "https://doi.org/10.1000/example",
  primary_location: {
    landing_page_url: "https://example.test/work",
    pdf_url: null,
    source: { display_name: "Example Journal" },
  },
  best_oa_location: null,
};

function write(seedOpenAlexId = "https://openalex.org/W999") {
  return {
    checkedAt: "2026-09-01T12:00:00.000Z",
    seedOpenAlexId,
    totalCount: 1,
    libraryID: 1,
    itemKey: "ABC123",
    itemTitle: "Tracked paper",
    doi: "10.1000/tracked",
    works: [work],
  };
}

function memoryIO() {
  const files = new Map<string, string>();
  const directories: string[] = [];
  const io: CitationResultCacheIO = {
    joinPath: (directory, filename) =>
      `${directory.replace(/[\\/]+$/, "")}/${filename}`,
    ensureDirectory: async (path) => {
      directories.push(path);
    },
    exists: async (path) => files.has(path),
    read: async (path) => files.get(path) || "",
    writeAtomic: async (path, content) => {
      files.set(path, content);
    },
  };
  return { directories, files, io };
}

describe("citation result cache", function () {
  it("keeps two targets with the same seed and timestamp in separate cache slots", async function () {
    const memory = memoryIO();
    const store = new CitationResultCacheStore("profile/cache", memory.io);
    await persistCitationResultCacheWrites(
      [
        write(),
        {
          ...write(),
          itemKey: "OTHER123",
          works: [{ ...work, title: "Other target" }],
        },
      ],
      store,
    );
    assert.equal(memory.files.size, 2);
    assert.equal(
      (await store.read("W999", target))?.works[0].title,
      "A citing work",
    );
    assert.equal(
      (await store.read("W999", { libraryID: 1, key: "OTHER123" }))?.works[0]
        .title,
      "Other target",
    );
    assert.isNull(await store.read("W999", { libraryID: 2, key: "OTHER123" }));
  });

  it("round-trips a versioned entry through one target and normalized seed file", async function () {
    const memory = memoryIO();
    const store = new CitationResultCacheStore("profile/cache", memory.io);
    const entry = createCitationResultCacheEntry(write());

    await store.write(entry);

    assert.deepEqual(await store.read("W999", target), entry);
    assert.deepEqual(memory.directories, ["profile/cache"]);
    assert.isTrue(memory.files.has("profile/cache/L1-ABC123-W999.json"));
  });

  it("uses the platform path joiner for Windows cache files", async function () {
    const memory = memoryIO();
    memory.io.joinPath = (directory, filename) =>
      `${directory.replace(/[\\/]+$/, "")}\\${filename}`;
    const store = new CitationResultCacheStore(
      "C:\\profile\\citation-tracker\\openalex-results-v1",
      memory.io,
    );

    await store.write(createCitationResultCacheEntry(write()));

    assert.isTrue(
      memory.files.has(
        "C:\\profile\\citation-tracker\\openalex-results-v1\\L1-ABC123-W999.json",
      ),
    );
  });

  it("returns null when no cache exists", async function () {
    const memory = memoryIO();
    const store = new CitationResultCacheStore("profile/cache", memory.io);

    assert.isNull(await store.read("W999", target));
  });

  it("treats a damaged cache as a safe miss", async function () {
    const memory = memoryIO();
    memory.files.set("profile/cache/L1-ABC123-W999.json", "not-json");
    const store = new CitationResultCacheStore("profile/cache", memory.io);

    assert.isNull(await readCitationResultCache("W999", target, store));
  });

  it("returns cache metadata only for the exact canonical check", async function () {
    const memory = memoryIO();
    const store = new CitationResultCacheStore("profile/cache", memory.io);
    const entry = createCitationResultCacheEntry(write());
    await store.write(entry);

    assert.deepEqual(
      await readCurrentCitationResultCache(
        "W999",
        entry.checkedAt,
        target,
        store,
      ),
      entry,
    );
    assert.isNull(
      await readCurrentCitationResultCache(
        "W999",
        "2026-09-01T12:00:01.000Z",
        target,
        store,
      ),
    );
  });

  it("rejects unknown versions and malformed work metadata", function () {
    assert.throws(
      () =>
        parseCitationResultCacheEntry(
          JSON.stringify({
            ...createCitationResultCacheEntry(write()),
            version: 2,
          }),
        ),
      CitationResultCacheValidationError,
    );
    assert.throws(
      () =>
        parseCitationResultCacheEntry(
          JSON.stringify({
            ...createCitationResultCacheEntry(write()),
            works: [{ ...work, primary_location: {} }],
          }),
        ),
      CitationResultCacheValidationError,
    );
  });

  // Rule 9: a result names its authors and its count. Faults: an older entry thrown
  // away for lacking them; hundreds of authors kept in every entry.
  it("keeps the count and as many authors as a result needs, and takes an entry without them", function () {
    const read = (extras: object) => {
      const { authorships, cited_by_count } = parseCitationResultCacheEntry(
        JSON.stringify({
          ...createCitationResultCacheEntry(write()),
          works: [{ ...work, ...extras }],
        }),
      ).works[0];
      return [
        authorships?.map((entry) => entry.author?.display_name),
        cited_by_count,
      ];
    };
    const authorships = Array.from({ length: 300 }, (_, n) => ({
      author: { display_name: `Author ${n}` },
    }));
    assert.deepEqual(read({ authorships, cited_by_count: 0 }), [
      [0, 1, 2, 3, 4, 5, 6].map((n) => `Author ${n}`),
      0,
    ]);
    for (const extras of [
      {},
      { authorships: null, cited_by_count: null },
      { authorships: [{ author: null }], cited_by_count: -1 },
    ])
      assert.deepEqual(read(extras), [undefined, undefined]);
  });

  it("deduplicates writes for the same normalized seed", async function () {
    const memory = memoryIO();
    const store = new CitationResultCacheStore("profile/cache", memory.io);

    await persistCitationResultCacheWrites(
      [write("W999"), write("https://openalex.org/W999")],
      store,
    );

    assert.equal(memory.files.size, 1);
  });

  it("serializes concurrent writes for one seed", async function () {
    const memory = memoryIO();
    let activeWrites = 0;
    let maximumActiveWrites = 0;
    memory.io.writeAtomic = async (path, content) => {
      activeWrites += 1;
      maximumActiveWrites = Math.max(maximumActiveWrites, activeWrites);
      await new Promise((resolve) => setTimeout(resolve, 1));
      memory.files.set(path, content);
      activeWrites -= 1;
    };
    const store = new CitationResultCacheStore("profile/cache", memory.io);

    await Promise.all([
      persistCitationResultCacheWrites([write("W999")], store),
      persistCitationResultCacheWrites([write("W999")], store),
    ]);

    assert.equal(maximumActiveWrites, 1);
  });

  it("treats local write failures as non-blocking diagnostics", async function () {
    const memory = memoryIO();
    memory.io.writeAtomic = async () => {
      throw new Error("disk unavailable");
    };
    const store = new CitationResultCacheStore("profile/cache", memory.io);

    await persistCitationResultCacheWrites([write()], store);
  });
});

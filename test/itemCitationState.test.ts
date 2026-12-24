import { assert } from "chai";
import {
  parseItemCitationState,
  validateCitationStateComponent,
  migrateCitationStateV1,
} from "../src/modules/itemCitationState";
const seed = {
  seenWorkIds: ["W456"],
  unreadWorkIds: ["W456"],
  initializedAt: "2026-09-15T00:00:00.000Z",
  lastCheckedAt: "2026-09-15T00:00:00.000Z",
};
const item = {
  libraryID: 1,
  key: "AAAA2222",
  title: "fixture",
  doi: "10.1000/test",
};

describe("item citation state format", function () {
  it("migrates and detaches nested state without a structuredClone global", function () {
    const descriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "structuredClone",
    );
    Object.defineProperty(globalThis, "structuredClone", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      const original = {
        version: 1 as const,
        seeds: {
          W123: {
            ...seed,
            seenWorkIds: [...seed.seenWorkIds],
            unreadWorkIds: [...seed.unreadWorkIds],
            zoteroItem: { ...item },
          },
          W789: {
            ...seed,
            seenWorkIds: [...seed.seenWorkIds],
            unreadWorkIds: [...seed.unreadWorkIds],
          },
        },
      };
      const migrated = migrateCitationStateV1(original);
      migrated.items["1:AAAA2222"].seenWorkIds.push("W999");
      migrated.items["1:AAAA2222"].zoteroItem.title = "Changed";
      migrated.unboundLegacySeeds.W789.unreadWorkIds!.length = 0;
      assert.deepEqual(original.seeds.W123.seenWorkIds, ["W456"]);
      assert.equal(original.seeds.W123.zoteroItem.title, "fixture");
      assert.deepEqual(original.seeds.W789.unreadWorkIds, ["W456"]);
    } finally {
      if (descriptor)
        Object.defineProperty(globalThis, "structuredClone", descriptor);
      else Reflect.deleteProperty(globalThis, "structuredClone");
    }
  });

  it("migrates bound history and preserves unbound history without aliasing", function () {
    const legacy = {
      version: 1,
      seeds: { W123: { ...seed, zoteroItem: item }, W789: seed },
    };
    const serialized = JSON.stringify(legacy);
    const migrated = parseItemCitationState(serialized);
    assert.equal(migrated.items["1:AAAA2222"].seedOpenAlexId, "W123");
    assert.deepEqual(migrated.unboundLegacySeeds.W789.unreadWorkIds, ["W456"]);
    assert.deepEqual(
      parseItemCitationState(JSON.stringify(migrated)),
      migrated,
    );
    assert.equal(JSON.stringify(legacy), serialized);
  });

  it("validates old bytes but refuses ambiguous migration of two seeds into one item", function () {
    const legacy = JSON.stringify({
      version: 1,
      seeds: {
        W123: { ...seed, zoteroItem: item },
        W789: { ...seed, zoteroItem: item },
      },
    });
    assert.equal(validateCitationStateComponent(legacy), 2);
    assert.throws(
      () => parseItemCitationState(legacy),
      "Multiple legacy seeds",
    );
  });

  it("rejects identity mismatch and bound records hidden in unbound history", function () {
    const state = parseItemCitationState(
      JSON.stringify({
        version: 1,
        seeds: { W123: { ...seed, zoteroItem: item } },
      }),
    );
    state.items["1:AAAA2222"].zoteroItem.key = "BBBB2222";
    assert.throws(
      () => parseItemCitationState(JSON.stringify(state)),
      "identity",
    );
    state.items = {};
    state.unboundLegacySeeds.W123 = { ...seed, zoteroItem: item };
    assert.throws(
      () => parseItemCitationState(JSON.stringify(state)),
      "Unbound history",
    );
  });
});

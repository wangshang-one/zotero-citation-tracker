import { assert } from "chai";
import {
  measureLocalStateDiskUsage,
  type LocalStateDiskUsageIo,
} from "../src/modules/localStateDiskUsage";

describe("local state disk usage", function () {
  it("counts state generations and migration backups recursively", async function () {
    const entries = new Map<string, { type: string; size?: number }>([
      ["/state", { type: "directory" }],
      ["/state/current.json", { type: "regular", size: 120 }],
      ["/state/generations", { type: "directory" }],
      ["/state/generations/a", { type: "directory" }],
      ["/state/generations/a/state.json", { type: "regular", size: 880 }],
      ["/state/migration", { type: "directory" }],
      ["/state/migration/source.json", { type: "regular", size: 500 }],
    ]);
    const children = new Map<string, string[]>([
      [
        "/state",
        ["/state/current.json", "/state/generations", "/state/migration"],
      ],
      ["/state/generations", ["/state/generations/a"]],
      ["/state/generations/a", ["/state/generations/a/state.json"]],
      ["/state/migration", ["/state/migration/source.json"]],
    ]);
    const io: LocalStateDiskUsageIo = {
      exists: async (path) => entries.has(path),
      listDirectory: async (path) => children.get(path) || [],
      stat: async (path) => entries.get(path)!,
      availableBytes: async () => 10_000,
    };

    assert.deepEqual(await measureLocalStateDiskUsage("/state", io), {
      storedBytes: 1500,
      availableBytes: 10_000,
    });
  });

  it("reports an empty new-install directory without inventing capacity", async function () {
    const io: LocalStateDiskUsageIo = {
      exists: async () => false,
      listDirectory: async () => [],
      stat: async () => ({ type: "directory" }),
      availableBytes: async () => undefined,
    };
    assert.deepEqual(await measureLocalStateDiskUsage("/state", io), {
      storedBytes: 0,
      availableBytes: undefined,
    });
  });
});

/**
 * An old state on the disk as the plugin of before writes it: a verified generation and
 * its pointer, read by the loader and the worker of the product.
 */
import { assert } from "chai";
import { zoteroLocalStateGenerationIo } from "../../src/modules/localStateGenerationIo";
import {
  LOCAL_STATE_GENERATIONS_DIRECTORY,
  publishLocalStateGeneration,
} from "../../src/modules/localStateGenerationStore";
import {
  LocalStateWorkerClient,
  type LocalStateWorkerWindow,
} from "../../src/modules/localStateWorkerClient";
import type { LegacyState } from "../../src/modules/trackerStore/legacyImportContract";
import { loadTrackerLegacyState } from "../../src/modules/trackerStore/runtime";
import { importTest } from "../legacyImportFixtures";
import { filesOf } from "../trackerStoreFixtures";
import { importFixture, type ImportFixture } from "./importFixture";

export const GENERATION = "11111111-1111-4111-8111-111111111111";

export class OldGeneration {
  private readonly join = PathUtils.join;
  private before!: Map<string, Uint8Array>;
  f!: ImportFixture;

  private constructor(
    readonly worker: LocalStateWorkerClient,
    readonly root: string,
  ) {
    // The old service knows only the folder of the profile.
    const { join } = this;
    PathUtils.join = ((...parts: string[]) =>
      parts[1] === "citation-tracker" && parts[2] === "local-state-v1"
        ? join(root, ...parts.slice(3))
        : join(...parts)) as typeof join;
  }

  static async create(state: LegacyState): Promise<OldGeneration> {
    const files = await importTest(new Map());
    const old = new OldGeneration(
      new LocalStateWorkerClient(
        Zotero.getMainWindow() as unknown as LocalStateWorkerWindow,
      ),
      files.old,
    );
    const { components } = await old.worker.prepare(state.payload);
    await publishLocalStateGeneration(
      {
        root: files.old,
        generationId: GENERATION,
        revision: 1,
        committedAt: "2026-09-01T00:00:00.000Z",
        parentGenerationId: null,
        migrationSourceHash: "a".repeat(64),
        components,
      },
      {
        ...zoteroLocalStateGenerationIo,
        availableBytes: async () => undefined,
      },
      old.worker.componentVerifier(),
    );
    old.f = await importFixture(state, files);
    old.f.environment.importer.worker = old.worker.legacyImport();
    old.f.environment.loadLegacyState = () => {
      old.f.loads++;
      return loadTrackerLegacyState(files.old, old.worker);
    };
    await old.remember();
    return old;
  }

  /** The files as they are now are those that nobody may change. */
  async remember(): Promise<void> {
    this.before = await filesOf(this.root);
  }

  /** Every file is as it was, byte for byte; the receipt may stand beside them. */
  async assertUntouched(what: string): Promise<void> {
    const plain = (files: Map<string, Uint8Array>) =>
      [...files].sort().map(([name, bytes]) => [name, [...bytes]]);
    const now = await filesOf(this.root);
    now.delete(PathUtils.filename(this.f.files.receipt));
    assert.deepEqual(plain(now), plain(this.before), what);
  }

  /** A file of the generation. */
  file(name: string, generation = GENERATION): string {
    return this.join(
      this.root,
      LOCAL_STATE_GENERATIONS_DIRECTORY,
      generation,
      name,
    );
  }

  end(): void {
    PathUtils.join = this.join;
    this.worker.close();
  }
}

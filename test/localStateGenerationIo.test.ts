import { assert } from "chai";
import { LOCAL_STATE_COMPONENT_FILES } from "../src/modules/localStateFiles";
import {
  LOCAL_STATE_CURRENT_FILE,
  LOCAL_STATE_GENERATIONS_DIRECTORY,
  LOCAL_STATE_PREVIOUS_POINTER_FILE,
  publishLocalStateGeneration,
  readLocalStateGenerationFromPointerFile,
  type PreparedLocalStateComponents,
} from "../src/modules/localStateGenerationStore";
import { zoteroLocalStateGenerationIo } from "../src/modules/localStateGenerationIo";
import { sha256Hex } from "../src/modules/syncHash";

const FIRST = "11111111-1111-4111-8111-111111111111";
const SECOND = "22222222-2222-4222-8222-222222222222";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function components(suffix: string): PreparedLocalStateComponents {
  return Object.fromEntries(
    Object.keys(LOCAL_STATE_COMPONENT_FILES).map((key) => {
      const bytes = encoder.encode(`${key}:${suffix}`);
      return [key, { bytes, sha256: sha256Hex(decoder.decode(bytes)) }];
    }),
  ) as PreparedLocalStateComponents;
}

function verifier() {
  return {
    async verify(
      _key: keyof typeof LOCAL_STATE_COMPONENT_FILES,
      bytes: Uint8Array<ArrayBuffer>,
      expected: { sha256: string },
    ) {
      assert.equal(sha256Hex(decoder.decode(bytes)), expected.sha256);
    },
  };
}

describe("native local state generation IO", function () {
  it("publishes and reloads two generations only in the scaffold profile", async function () {
    const profile = Services.dirsvc.get("ProfD", Ci.nsIFile);
    assert.equal(profile.leafName, "profile");
    assert.equal(profile.parent!.leafName, "test");
    assert.equal(profile.parent!.parent!.leafName, ".scaffold");
    const root = PathUtils.join(
      profile.path,
      `citationtracker-generation-${Date.now()}`,
    );
    const first = await publishLocalStateGeneration(
      {
        root,
        generationId: FIRST,
        revision: 1,
        committedAt: "2026-09-06T00:00:01.000Z",
        parentGenerationId: null,
        migrationSourceHash: "a".repeat(64),
        components: components("first"),
      },
      zoteroLocalStateGenerationIo,
      verifier(),
    );
    assert.equal(first.pointer.currentGenerationId, FIRST);

    const second = await publishLocalStateGeneration(
      {
        root,
        generationId: SECOND,
        revision: 2,
        committedAt: "2026-09-06T00:00:02.000Z",
        parentGenerationId: FIRST,
        migrationSourceHash: null,
        components: components("second"),
      },
      zoteroLocalStateGenerationIo,
      verifier(),
    );
    assert.equal(second.pointer.previousGenerationId, FIRST);
    assert.isTrue(
      await IOUtils.exists(PathUtils.join(root, LOCAL_STATE_CURRENT_FILE)),
    );
    assert.isTrue(
      await IOUtils.exists(
        PathUtils.join(root, LOCAL_STATE_PREVIOUS_POINTER_FILE),
      ),
    );
    for (const generation of [FIRST, SECOND]) {
      assert.isTrue(
        await IOUtils.exists(
          PathUtils.join(
            root,
            LOCAL_STATE_GENERATIONS_DIRECTORY,
            generation,
            "manifest.json",
          ),
        ),
      );
    }

    const loaded = await readLocalStateGenerationFromPointerFile(
      root,
      LOCAL_STATE_CURRENT_FILE,
      zoteroLocalStateGenerationIo,
      verifier(),
    );
    assert.equal(loaded.manifest.generationId, SECOND);
    assert.equal(loaded.manifest.parentGenerationId, FIRST);
    assert.equal(loaded.manifest.revision, 2);
  });
});

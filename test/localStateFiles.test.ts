import { assert } from "chai";
import {
  LOCAL_STATE_COMPONENT_FILES,
  LOCAL_STATE_MANIFEST_FORMAT,
  LOCAL_STATE_POINTER_FORMAT,
  LOCAL_STATE_STORAGE_VERSION,
  LocalStateFileValidationError,
  parseLocalStateManifest,
  parseLocalStatePointer,
  serializeLocalStateManifest,
  serializeLocalStatePointer,
  type LocalStateComponentKey,
} from "../src/modules/localStateFiles";

const CURRENT = "11111111-1111-4111-8111-111111111111";
const PREVIOUS = "22222222-2222-4222-8222-222222222222";
const HASH = "a".repeat(64);

function components() {
  return Object.fromEntries(
    Object.entries(LOCAL_STATE_COMPONENT_FILES).map(([key, file], index) => [
      key,
      { file, bytes: index, sha256: HASH },
    ]),
  ) as Record<
    LocalStateComponentKey,
    { file: string; bytes: number; sha256: string }
  >;
}

function manifest(revision = 2) {
  return {
    format: LOCAL_STATE_MANIFEST_FORMAT,
    storageVersion: LOCAL_STATE_STORAGE_VERSION,
    generationId: CURRENT,
    revision,
    committedAt: "2026-09-06T00:00:00.000Z",
    parentGenerationId: revision === 1 ? null : PREVIOUS,
    migrationSourceHash: HASH,
    components: components(),
  };
}

function pointer(revision = 2) {
  return {
    format: LOCAL_STATE_POINTER_FORMAT,
    storageVersion: LOCAL_STATE_STORAGE_VERSION,
    currentGenerationId: CURRENT,
    previousGenerationId: revision === 1 ? null : PREVIOUS,
    currentRevision: revision,
  };
}

describe("local state generation files", function () {
  it("strictly round-trips a manifest and pointer", function () {
    const manifestText = serializeLocalStateManifest(manifest());
    const pointerText = serializeLocalStatePointer(pointer());
    assert.deepEqual(
      parseLocalStateManifest(manifestText),
      JSON.parse(manifestText),
    );
    assert.deepEqual(
      parseLocalStatePointer(pointerText),
      JSON.parse(pointerText),
    );
  });

  it("rejects component aliases and path traversal", function () {
    for (const file of ["citation-state-copy.json", "../citation-state.json"]) {
      const value = manifest();
      value.components.citationState.file = file;
      assert.throws(
        () => serializeLocalStateManifest(value),
        "expected 'citation-state.json'",
      );
    }
  });

  it("rejects unknown fields and changed checksummed data", function () {
    const text = serializeLocalStateManifest(manifest());
    const unknown = JSON.parse(text);
    unknown.extra = true;
    assert.throws(
      () => parseLocalStateManifest(JSON.stringify(unknown)),
      "missing or unknown fields",
    );

    const changed = JSON.parse(text);
    changed.components.citationState.bytes += 1;
    assert.throws(
      () => parseLocalStateManifest(JSON.stringify(changed)),
      "checksum: does not match",
    );
  });

  it("requires an unbroken revision parent shape", function () {
    const firstWithParent = manifest(1);
    firstWithParent.parentGenerationId = PREVIOUS;
    assert.throws(
      () => serializeLocalStateManifest(firstWithParent),
      "must be null only for revision 1",
    );
    const laterWithoutPrevious = pointer(2);
    laterWithoutPrevious.previousGenerationId = null;
    assert.throws(
      () => serializeLocalStatePointer(laterWithoutPrevious),
      "must be null only for revision 1",
    );
  });

  it("rejects noncanonical generation IDs and unsupported versions", function () {
    const id = manifest();
    id.generationId = "ABCDEFAB-1111-4111-8111-111111111111";
    assert.throws(
      () => serializeLocalStateManifest(id),
      "canonical lowercase UUID",
    );
    const text = JSON.parse(serializeLocalStatePointer(pointer()));
    text.storageVersion = 2;
    text.futureField = true;
    assert.throws(
      () => parseLocalStatePointer(JSON.stringify(text)),
      "unsupported format",
    );
    try {
      parseLocalStatePointer(JSON.stringify(text));
      assert.fail("Expected a future pointer to be rejected.");
    } catch (error) {
      assert.instanceOf(error, LocalStateFileValidationError);
      assert.equal(
        (error as LocalStateFileValidationError).code,
        "unsupported-version",
      );
    }
  });
});

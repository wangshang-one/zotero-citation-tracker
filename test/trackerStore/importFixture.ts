/**
 * A computer with an old state that is not taken over yet, for the tests of the import
 * itself. Step 3 of doc/design/ONE_STATE_DESIGN.md deletes it with them.
 */
import type { LegacyState } from "../../src/modules/trackerStore/legacyImportContract";
import { importTest, type ImportTest, oldState } from "../legacyImportFixtures";
import { type Fixture, fixture } from "./fixtures";
import { initialParts } from "./records";

/** The old state of the papers that `initialRows` gives a store. */
export const initialState = () => oldState(initialParts());

export interface ImportFixture extends Fixture {
  files: ImportTest;
  /** How often the old state was read. */
  loads: number;
}

export async function importFixture(
  state: LegacyState = initialState(),
  files?: ImportTest,
): Promise<ImportFixture> {
  const env = files ?? (await importTest());
  const f: ImportFixture = Object.assign(await fixture({}, env), {
    files: env,
    loads: 0,
  });
  f.environment.importer = env;
  f.environment.loadLegacyState = async () => {
    f.loads++;
    return state;
  };
  return f;
}

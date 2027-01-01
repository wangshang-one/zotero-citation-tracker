import { assert } from "chai";
import type {
  CollectionPath,
  PaperLook,
  PaperPath,
  PaperPlaces,
  PaperStore,
} from "../src/modules/paperData/contract";
import { here } from "./paperC1bFixtures";
import { A, DATASET, acts, environment, open } from "./paperDataFixtures";

export const root = "users/7/collections/LINK0001";
export const otherRoot = "users/7/collections/LINK0002";

/** Authored library answers. The store uses its real database and log. */
export function look(
  papers: readonly PaperPath[] | null = [A],
  places: PaperPlaces = new Map((papers ?? []).map((paper) => [paper, here])),
): PaperLook {
  return { places, linked: new Map([[root, papers]]) };
}

export async function linkedDataset(
  store: PaperStore,
  collections: CollectionPath[] = [root],
) {
  const dataset = await store.saveDataset(null, { ...DATASET, collections });
  const port = store.readings("Claude");
  assert.deepEqual(port.links(dataset), [...new Set(collections)]);
  return dataset;
}

export async function setupLinks() {
  const env = await environment();
  const store = await open(env);
  const dataset = await linkedDataset(store);
  return { env, store, dataset, port: store.readings("Claude") };
}

export async function keptEntries(env: Parameters<typeof acts>[0], after = 0) {
  return (await acts(env))
    .slice(after)
    .flatMap(({ entries }) =>
      entries.filter(
        (entry) =>
          entry.kind === "member" &&
          (entry.body as { kept?: unknown }).kept === true,
      ),
    );
}

export async function expectOneAct(
  env: Parameters<typeof acts>[0],
  before: number,
  dataset: string,
  addresses: PaperPath[],
  kinds: string[],
) {
  const appended = (await acts(env)).slice(before);
  assert.lengthOf(appended, 1, "result and kept membership share one act");
  assert.sameMembers(
    appended[0].entries
      .filter(({ kind }) => kind !== "member")
      .map(({ kind }) => kind),
    kinds,
  );
  assert.sameDeepMembers(
    appended[0].entries
      .filter(({ kind }) => kind === "member")
      .map(({ object, body }) => ({ object, body })),
    addresses.map((of) => ({
      object: dataset + " " + of,
      body: { state: "in", kept: true },
    })),
  );
}

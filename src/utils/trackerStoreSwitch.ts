import { config } from "../../package.json";

/**
 * The build switch of stage 1, package 3 (doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md,
 * "Stage 1: local store"): with it on, the plugin keeps its state in the local
 * tracker store instead of the JSON local state, and hosted v2 sync is off.
 *
 * esbuild defines `__trackerStore__` in every plugin bundle; `zotero-plugin.config.ts`
 * makes it true everywhere but in the named tests of the old state, and
 * `scripts/check-production-bundle.mjs` refuses a build for users without the store.
 * Code that must not reach a build without it tests the define itself, so that esbuild
 * removes it there (`hooks.ts`); everything else asks this function.
 */
export function trackerStoreEnabled(): boolean {
  if (typeof __trackerStore__ === "boolean") return __trackerStore__;
  // The scaffold bundles test files without the build's defines. A test bundle
  // follows the plugin build it runs beside, which records its own value.
  return Boolean(
    (
      Zotero as unknown as Record<
        string,
        { data?: { trackerStore?: boolean } } | undefined
      >
    )[config.addonInstance]?.data?.trackerStore,
  );
}

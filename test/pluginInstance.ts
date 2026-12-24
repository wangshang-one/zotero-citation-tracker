import { config } from "../package.json";

/**
 * `config.addonInstance` widens to `string` through the JSON import, so it
 * cannot index `typeof Zotero`. Tests reach the running plugin through this
 * one typed accessor instead of casting at every call site.
 *
 * This file is deliberately not named `*.test.ts`: the Zotero test runner
 * only collects `**\/*.{spec,test}.[jt]s`, so it is type-checked and
 * importable without being executed as a suite.
 */
export function pluginInstance(): typeof addon | undefined {
  return (Zotero as unknown as Record<string, typeof addon | undefined>)[
    config.addonInstance
  ];
}

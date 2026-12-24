/**
 * Constructors exposed by a Zotero bootstrap sandbox are not guaranteed to be
 * the same globals that are available in ordinary browser or Node contexts.
 * Resolve DOM constructors from Zotero's main-window global at call time when
 * the scope lacks them, matching the locale bootstrap's Localization pattern:
 * privileged test scopes have the constructor but no `ztoolkit` global.
 */
export function createZoteroAbortController(): AbortController {
  const AbortControllerConstructor =
    typeof AbortController === "undefined"
      ? (ztoolkit.getGlobal("AbortController") as typeof AbortController)
      : AbortController;
  return new AbortControllerConstructor();
}

/**
 * The message an error carries, if it carries one.
 *
 * Three places asked this question with the same eight lines and three
 * different fallbacks: a UI action, an import, and an import's collection
 * filing. A thrown value reaches here from Zotero's own compartments, so it
 * is `unknown`: only an object with a non-empty string `message` counts,
 * which is why a bare `String(error)` is not used — it would put
 * `[object Object]` in front of the user.
 *
 * It reports rather than substitutes so the caller's fallback stays unread
 * until it is needed: each one is a localized string, and reading a string
 * is not free.
 */
export function errorMessage(error: unknown): string | undefined {
  return error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message.trim()
    ? error.message
    : undefined;
}

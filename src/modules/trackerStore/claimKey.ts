/** Process-local identity for a target that may not exist yet. */
export function claimKey(path: string): string {
  let root = "";
  let rest = path;
  if (Zotero.isWin) {
    // The Windows device namespace has different path parsing rules.
    if (/^\\\\[?.]\\/.test(path)) return path.toLowerCase();

    rest = path.replace(/\\/g, "/").toLowerCase();
    const share = /^\/\/([^/]+)\/+([^/]+)(?:\/+|$)/.exec(rest);
    if (share) {
      root = `//${share[1]}/${share[2]}/`;
      rest = rest.slice(share[0].length);
    } else {
      root = /^[a-z]:/.exec(rest)?.[0] ?? "";
      rest = rest.slice(root.length);
    }
  }
  if (rest.startsWith("/")) root += "/";

  const rooted = root.endsWith("/");
  const parts: string[] = [];
  for (const part of rest.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      const previous = parts.at(-1);
      if (previous && previous !== "..") parts.pop();
      else if (!rooted) parts.push(part);
    } else {
      parts.push(part);
    }
  }
  return root + parts.join("/") || ".";
}

import type { TextBlock, TextBlocks } from "./contract";

const TYPES: ReadonlySet<string> = new Set<TextBlock["type"]>([
  "heading",
  "paragraph",
  "list",
  "caption",
  "table",
  "image",
  "math",
]);
const SUPERSCRIPT: Record<string, string> = {
  "+": "\u207a",
  "-": "\u207b",
  "\u2212": "\u207b",
  "\u2013": "\u207b",
  "0": "\u2070",
  "1": "\u00b9",
  "2": "\u00b2",
  "3": "\u00b3",
  "4": "\u2074",
  "5": "\u2075",
  "6": "\u2076",
  "7": "\u2077",
  "8": "\u2078",
  "9": "\u2079",
};

interface Raw {
  type?: unknown;
  text?: unknown;
  content?: unknown;
  style?: { sup?: unknown } | null;
}

// Zotero can cut "-8" into a sign and a digit, so each run stands for itself.
function runText(run: Raw): string {
  const text = String(run.text);
  return run.style?.sup && /^\s*[+\-\u2212\u2013]?\d*\s*$/.test(text)
    ? text.replace(/\S/g, (character) => SUPERSCRIPT[character])
    : text;
}

function textOf(block: Raw): string {
  let text = "";
  let ended = true;
  for (const part of Array.isArray(block.content) ? block.content : []) {
    if (!part || typeof part !== "object") continue;
    const inner = typeof (part as Raw).text !== "string";
    if ((inner || !ended) && text && !text.endsWith("\n")) text += "\n";
    text += inner ? textOf(part) : runText(part);
    ended = !inner;
  }
  return text;
}

export const textBlocks: TextBlocks = (blocks) =>
  blocks
    .filter((block): block is Raw => !!block && typeof block === "object")
    .map((block) => ({
      type: TYPES.has(String(block.type))
        ? (block.type as TextBlock["type"])
        : "paragraph",
      text: textOf(block),
    }));

import type { WorkFacts } from "./contract";

// Increment when the title normalization, version rule or unread calculation changes.
export const VERSION_RULE = "2";

function normalize(value: string): string {
  return value
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:#\w+|\w+);/g, " ")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function titleKey(facts: WorkFacts): string | null {
  const title = normalize(facts.title ?? "");
  const letters = title.match(/\p{L}/gu)?.length ?? 0;
  const unspaced =
    title.match(
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/gu,
    )?.length ?? 0;
  return (title.split(" ").length >= 3 && letters >= 15) || unspaced >= 8
    ? title
    : null;
}

function author(value: string): { family: string; given: string[] } {
  const comma = value.indexOf(",");
  if (comma >= 0)
    return {
      family: normalize(value.slice(0, comma)),
      given: normalize(value.slice(comma + 1))
        .split(" ")
        .filter(Boolean),
    };
  const words = normalize(value).split(" ");
  return { family: words.pop() ?? "", given: words.filter(Boolean) };
}

function namesAgree(first: string, second: string): boolean {
  const a = author(first);
  const b = author(second);
  if (!a.family || a.family !== b.family || !a.given.length || !b.given.length)
    return false;
  const initial = (x: string, y: string) =>
    [...x].length === 1 && y.startsWith(x);
  if (a.given.length !== b.given.length) {
    return (
      (a.given.length === 1 && initial(a.given[0], b.given[0])) ||
      (b.given.length === 1 && initial(b.given[0], a.given[0]))
    );
  }
  return a.given.every(
    (x, i) =>
      x === b.given[i] || initial(x, b.given[i]) || initial(b.given[i], x),
  );
}

function date(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) &&
    new Date(time).toISOString().slice(0, 10) === value
    ? value
    : null;
}

export function areVersions(first: WorkFacts, second: WorkFacts): boolean {
  const key = titleKey(first);
  if (
    !key ||
    key !== titleKey(second) ||
    !namesAgree(first.firstAuthor ?? "", second.firstAuthor ?? "")
  )
    return false;
  const a = date(first.publicationDate);
  const b = date(second.publicationDate);
  if (!a || !b) return false;
  const [early, late] = [a, b].sort();
  const year = Number(early.slice(0, 4)) + 3;
  const end = `${String(year).padStart(4, "0")}${early.slice(4)}`;
  const limit =
    end.endsWith("-02-29") && !date(end) ? end.slice(0, -2) + "28" : end;
  if (late > limit) return false;
  if (a.slice(0, 4) !== b.slice(0, 4)) return true;
  if (first.sourceId && second.sourceId)
    return first.sourceId !== second.sourceId;
  const sourceA = normalize(first.sourceName ?? "");
  const sourceB = normalize(second.sourceName ?? "");
  return !!sourceA && !!sourceB && sourceA !== sourceB;
}

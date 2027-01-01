import type { ReadRule } from "./contract";

export function readBy(
  rule: ReadRule,
  paper: { kind: string | null; doi: string | null },
  always: boolean,
): boolean {
  return (
    always ||
    (!!paper.kind &&
      rule.kinds.includes(paper.kind) &&
      (!rule.withDoi || !!paper.doi?.trim()))
  );
}

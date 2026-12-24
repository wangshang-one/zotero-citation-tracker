export interface CitationCheckTarget {
  libraryID: number;
  key: string;
}

const targetTails = new Map<string, Promise<void>>();

function targetId(target: CitationCheckTarget): string {
  return `${target.libraryID}:${target.key}`;
}

/**
 * Serializes complete citation-check transactions for the same Zotero paper.
 * Callers reserve all targets synchronously and in canonical order, so a
 * multi-paper refresh cannot deadlock with a single-paper/background check.
 */
export async function runExclusiveCitationChecks<T>(
  targets: readonly CitationCheckTarget[],
  operation: () => Promise<T>,
): Promise<T> {
  const ids = [...new Set(targets.map(targetId))].sort();
  if (!ids.length) return operation();

  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reservations = ids.map((id) => {
    const predecessor = targetTails.get(id) || Promise.resolve();
    const tail = predecessor.then(() => gate);
    targetTails.set(id, tail);
    return { id, predecessor, tail };
  });

  await Promise.all(reservations.map(({ predecessor }) => predecessor));
  try {
    return await operation();
  } finally {
    release();
    for (const { id, tail } of reservations) {
      if (targetTails.get(id) === tail) targetTails.delete(id);
    }
  }
}

export function normalizeOpenAlexWorkIds(workIds: string[]): string[] {
  const normalizedIds = workIds.map((workId) => {
    const normalized = workId.trim().split("/").pop() || "";
    if (!/^W\d+$/i.test(normalized)) {
      throw new Error(`Invalid OpenAlex work ID: ${workId}`);
    }
    return normalized.toUpperCase();
  });

  return Array.from(new Set(normalizedIds));
}

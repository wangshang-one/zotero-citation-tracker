export function normalizeCitationDoi(doi: string | null | undefined): string {
  return (doi || "")
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .trim()
    .toLowerCase();
}

export function normalizeOpenAlexWorkId(workId: string): string {
  return (workId.split("/").pop() || workId).toUpperCase();
}

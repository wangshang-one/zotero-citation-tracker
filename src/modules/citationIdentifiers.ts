import { normalizePublicHttpUrl } from "./externalUrl";
import { relationshipDoi } from "./relationshipData";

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

/** The official page of a work, the same wherever one is offered: its landing page
 * or, where that is no address of the web, the page of its DOI. */
export function officialPage(
  landingPage: string | null | undefined,
  doi: string | null | undefined,
): string | null {
  const page = normalizePublicHttpUrl(landingPage);
  if (page) return page;
  try {
    // A DOI may hold the two signs that end the path of an address.
    const path = relationshipDoi(doi ?? "").replace(
      /[?#]/g,
      encodeURIComponent,
    );
    return normalizePublicHttpUrl(`https://doi.org/${path}`);
  } catch {
    return null;
  }
}

/** The page of a work at OpenAlex; none for what is no id of a work. */
export function openAlexPage(workId: string): string | null {
  const id = normalizeOpenAlexWorkId(workId);
  return /^W\d+$/.test(id) ? `https://openalex.org/${id}` : null;
}

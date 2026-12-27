export interface CitationItemIdentity {
  libraryID: number;
  key: string;
}
export function citationStateItemIdentity(
  libraryID: number,
  key: string,
): string {
  return `${libraryID}:${key}`;
}

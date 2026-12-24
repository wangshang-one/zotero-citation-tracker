import type { OpenAlexCitingWork } from "./openalex";
import { getString } from "../utils/locale";
import { normalizeOpenAlexWorkId } from "./citationIdentifiers";
import type { RelationshipWork } from "./relationshipData";
import { referenceWorkDoi } from "./referenceCenterModel";
import type { LocalCitationLibraryIndex } from "./citationLibrary";
import type { CitationDestination } from "./citationDestination";
import type {
  CitationImportOperations,
  CitationImportOperation,
} from "./citationImportOperations";

export function referenceImportWork(
  work: RelationshipWork,
): OpenAlexCitingWork {
  return {
    id: `https://openalex.org/${work.id}`,
    title: work.title,
    doi: referenceWorkDoi(work),
    publication_date: work.publicationDate,
    primary_location: {
      landing_page_url: work.landingPageUrl,
      pdf_url: null,
      source: work.venue ? { display_name: work.venue } : null,
    },
    best_oa_location: work.pdfUrl
      ? {
          landing_page_url: work.landingPageUrl,
          pdf_url: work.pdfUrl,
          source: null,
        }
      : null,
  };
}

export function referenceImportLibraries(
  work: RelationshipWork,
  index: LocalCitationLibraryIndex | undefined,
  writable: readonly number[],
): number[] {
  const doi = referenceWorkDoi(work);
  if (!doi || !index) return [];
  const present = new Set(
    (index.get(doi) ?? []).map((match) => match.libraryID),
  );
  return writable.filter((id) => !present.has(id));
}

interface ReferenceImportAdapter {
  choose(preferredLibraryID?: number): Promise<CitationDestination | undefined>;
  index(): Promise<LocalCitationLibraryIndex>;
  writable(): readonly number[];
  existing(work: RelationshipWork, itemIDs: readonly number[]): void;
  changed(): void;
}

/** Captures outcomes while the shared service publishes them, before it drops
 * settled records. Closing this view only detaches presentation; accepted saves
 * continue under the import service's guard, never under a read-session signal. */
export class ReferenceImports {
  readonly choosing = new Set<string>();
  private readonly unsubscribe: () => void;
  private closed = false;
  outcome?: CitationImportOperation;

  constructor(
    private readonly service: CitationImportOperations,
    private readonly owner: string,
    private readonly adapter: ReferenceImportAdapter,
  ) {
    this.unsubscribe = service.subscribe(() => {
      if (this.closed) return;
      for (const operation of this.operations()) {
        if (operation.phase === "complete" || operation.phase === "failed")
          this.outcome = operation;
      }
      adapter.changed();
    });
  }

  operations(): readonly CitationImportOperation[] {
    return this.service
      .snapshot()
      .filter((operation) => operation.owners.has(this.owner));
  }

  phase(id: string): "choosing" | "importing" | "finding-pdf" | undefined {
    if (this.choosing.has(id)) return "choosing";
    const operation = this.operations().find(
      (record) =>
        normalizeOpenAlexWorkId(record.work.id) === id &&
        (record.phase === "importing" || record.phase === "finding-pdf"),
    );
    return operation?.phase as "importing" | "finding-pdf" | undefined;
  }

  async start(
    work: RelationshipWork,
    parent: string,
    preferredLibraryID?: number,
  ): Promise<void> {
    if (this.closed || this.phase(work.id) || !referenceWorkDoi(work)) return;
    const guard = this.service.captureGuard();
    this.choosing.add(work.id);
    this.adapter.changed();
    try {
      const index = await this.adapter.index();
      if (this.closed) return;
      guard();
      const libraries = referenceImportLibraries(
        work,
        index,
        this.adapter.writable(),
      );
      if (!libraries.length) return;
      const destination = await this.adapter.choose(
        libraries.includes(preferredLibraryID!)
          ? preferredLibraryID
          : libraries[0],
      );
      if (!destination || this.closed) return;
      guard();
      // Permissions and duplicate copies can change while the native chooser is open.
      const current = await this.adapter.index();
      // A confirmed request outlives its view, but never a stopped service.
      guard();
      if (!this.adapter.writable().includes(destination.libraryID))
        throw new Error(getString("add-to-zotero-library-unavailable"));
      const matches = (current.get(referenceWorkDoi(work)) ?? []).filter(
        (match) => match.libraryID === destination.libraryID,
      );
      if (matches.length) {
        if (!this.closed)
          this.adapter.existing(
            work,
            matches.map((match) => match.itemID),
          );
        return;
      }
      this.service.start(
        referenceImportWork(work),
        destination,
        this.owner,
        parent,
      );
    } finally {
      this.choosing.delete(work.id);
      if (!this.closed) this.adapter.changed();
    }
  }

  dismiss(): void {
    this.outcome = undefined;
    this.adapter.changed();
  }
  close(): void {
    this.closed = true;
    this.unsubscribe();
    this.choosing.clear();
    this.outcome = undefined;
  }
}

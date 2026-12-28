import type { OpenAlexCitingWork } from "./openalex";
import { getString } from "../utils/locale";
import { normalizeOpenAlexWorkId } from "./citationIdentifiers";
import {
  parseRelationshipWork,
  type RelationshipWork,
} from "./relationshipData";
import { referenceWorkDoi } from "./referenceCenterModel";
import type { LocalCitationLibraryIndex } from "./citationLibrary";
import type { CitationDestination } from "./citationDestination";
import {
  type CitationImportOperations,
  type CitationImportOperation,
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

/** The libraries that a work can be added to. */
export function writableLibraries(): number[] {
  return Zotero.Libraries.getAll()
    .filter((library) => library.libraryType !== "feed" && library.editable)
    .map((library) => library.libraryID);
}

interface ReferenceImportAdapter {
  choose(preferredLibraryID?: number): Promise<CitationDestination | undefined>;
  index(): Promise<LocalCitationLibraryIndex>;
  writable(): readonly number[];
  existing(work: RelationshipWork, itemIDs: readonly number[]): void;
  changed(outcome?: CitationImportOperation): void;
}

/** Captures outcomes while the shared service publishes them, before it drops
 * settled records. Closing this view only detaches presentation; accepted saves
 * continue under the import service's guard, never under a read-session signal. */
export class ReferenceImports {
  private readonly unsubscribe: () => void;
  private closed = false;

  constructor(
    private readonly service: CitationImportOperations,
    private readonly owner: string,
    private readonly adapter: ReferenceImportAdapter,
  ) {
    this.unsubscribe = service.subscribe((settled) => {
      if (this.closed) return;
      if (settled?.owners.has(this.owner) && settled.existingItemIDs) {
        adapter.existing(
          parseRelationshipWork(settled.work, "metadata"),
          settled.existingItemIDs,
        );
        adapter.changed();
      } else
        adapter.changed(settled?.owners.has(this.owner) ? settled : undefined);
    });
  }

  /** The card and both lists ask the same window about a work. */
  phase(id: string): "choosing" | "importing" | "finding-pdf" | undefined {
    if (this.service.choosing(this.owner, id)) return "choosing";
    const operation = this.service
      .snapshot()
      .find(
        (record) =>
          record.owners.has(this.owner) &&
          normalizeOpenAlexWorkId(record.work.id) === id &&
          (record.phase === "importing" || record.phase === "finding-pdf"),
      );
    return operation?.phase as "importing" | "finding-pdf" | undefined;
  }

  async start(
    work: RelationshipWork,
    parent: string,
    preferredLibraryID?: number,
    feedback: "caller" | "footer" = "caller",
  ): Promise<void> {
    if (this.closed || this.phase(work.id) || !referenceWorkDoi(work)) return;
    const guard = this.service.captureGuard();
    const chosen = this.service.choose(this.owner, work.id);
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
      // The operation owns the final lookup even when the view closes.
      const verify = async () => {
        const current = await this.adapter.index();
        guard();
        if (!this.adapter.writable().includes(destination.libraryID))
          throw new Error(getString("add-to-zotero-library-unavailable"));
        return (current.get(referenceWorkDoi(work)) ?? [])
          .filter((match) => match.libraryID === destination.libraryID)
          .map((match) => match.itemID);
      };
      let verification: Promise<readonly number[]> | undefined;
      this.service.start(
        referenceImportWork(work),
        destination,
        this.owner,
        parent,
        () => (verification = verify()),
      );
      // A caller awaiting admission can observe refusal. UI actions return
      // at confirmation so their generic error handler never tells it again.
      if (feedback === "caller") await verification;
    } finally {
      chosen();
    }
  }

  close(): void {
    this.closed = true;
    this.unsubscribe();
  }
}

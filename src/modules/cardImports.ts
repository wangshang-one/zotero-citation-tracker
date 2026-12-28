/**
 * Add to Library on the card of a work, over the Map and in Paper Info: the same
 * way of adding, the same questions and the same states as in the lists
 * (referenceImports.ts). What became of it is told at the foot of the shown
 * pane.
 */
import { getString } from "../utils/locale";
import { chooseCitationDestination } from "./citationDestination";
import {
  type CitationImportOperation,
  citationImportOwner,
  citationImportOperations,
} from "./citationImportOperations";
import type { LocalCitationLibraryIndex } from "./citationLibrary";
import {
  ReferenceImports,
  referenceImportLibraries,
  writableLibraries,
} from "./referenceImports";
import type { RelationshipWork } from "./relationshipData";
import { settledTrackerCitationIndex } from "./trackerStoreAccess";
import type { WorkCardContent } from "./workCard";

export interface CardImportsHost {
  readonly window: Window;
  readonly document: Document;
  /** Which items hold a work; none while they are searched. */
  index(): LocalCitationLibraryIndex | undefined;
  /** The open work and its library, which is offered first. */
  parent(): { key: string; libraryID?: number };
  existing(work: RelationshipWork, ids: readonly number[]): void;
  settled(outcome: CitationImportOperation): void;
  /** An open card may say another thing now. */
  changed(): void;
}

/** One subscription for the lists and the cards of a window. */
export class CardImports {
  readonly imports: ReferenceImports;

  constructor(private readonly host: CardImportsHost) {
    this.imports = new ReferenceImports(
      citationImportOperations,
      citationImportOwner(host.document),
      {
        choose: (preferred) =>
          chooseCitationDestination(preferred, undefined, {
            window: host.window,
          }),
        index: settledTrackerCitationIndex,
        writable: writableLibraries,
        existing: host.existing,
        changed: (outcome) => {
          if (outcome) host.settled(outcome);
          host.changed();
        },
      },
    );
  }

  /** What the card offers for a work that is in no library; nothing for one
   * without a DOI or where no library can take it. */
  adding(work: RelationshipWork): WorkCardContent["add"] {
    const phase = this.imports.phase(work.id);
    if (
      !phase &&
      !referenceImportLibraries(work, this.host.index(), writableLibraries())
        .length
    )
      return undefined;
    return {
      label: getString(
        phase === "finding-pdf"
          ? "add-to-zotero-finding-pdf"
          : phase
            ? "add-to-zotero-adding"
            : "citation-action-add-to-library",
      ),
      busy: Boolean(phase),
      run: () => {
        const { key, libraryID } = this.host.parent();
        return this.imports.start(work, key, libraryID, "footer");
      },
    };
  }

  dispose(): void {
    this.imports.close();
  }
}

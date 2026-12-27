/**
 * Add to Library on the card of a work, over the Map and in Paper Info: the same
 * way of adding, the same questions and the same states as in the lists
 * (referenceImports.ts). What became of it is told at the foot of the shown
 * pane.
 */
import { getString } from "../utils/locale";
import { chooseCitationDestination } from "./citationDestination";
import {
  citationImportCardOwner,
  citationImportOperations,
} from "./citationImportOperations";
import { citationImportOutcomeText } from "./citationImportPresentation";
import type { LocalCitationLibraryIndex } from "./citationLibrary";
import type { PaneFooter } from "./paneFooter";
import {
  ReferenceImports,
  referenceImportLibraries,
  writableLibraries,
} from "./referenceImports";
import type { RelationshipWork } from "./relationshipData";
import { titleText } from "./richTitle";
import {
  settledTrackerCitationIndex,
  trackerCitationLibraryIndex,
  trackerStoreEnabled,
} from "./trackerStoreAccess";
import type { WorkCardContent } from "./workCard";

export interface CardImportsHost {
  readonly window: Window;
  readonly document: Document;
  /** Which items hold a work; none while they are searched. */
  index(): LocalCitationLibraryIndex | undefined;
  /** The open work and its library, which is offered first. */
  parent(): { key: string; libraryID?: number };
  /** The footer of the shown pane. */
  footer(): PaneFooter | undefined;
  /** An open card may say another thing now. */
  changed(): void;
}

export class CardImports {
  private readonly imports: ReferenceImports;

  constructor(private readonly host: CardImportsHost) {
    this.imports = new ReferenceImports(
      citationImportOperations,
      citationImportCardOwner(host.document),
      {
        choose: (preferred) =>
          chooseCitationDestination(preferred, undefined, {
            window: host.window,
          }),
        index: trackerStoreEnabled()
          ? settledTrackerCitationIndex
          : trackerCitationLibraryIndex,
        writable: writableLibraries,
        existing: (work) =>
          host.footer()?.addMessage({
            text: getString("reference-center-already-local", {
              args: { title: titleText(work.title || work.id) },
            }),
            role: "status",
          }),
        changed: () => {
          this.tell();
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
        return this.imports.start(work, key, libraryID);
      },
    };
  }

  dispose(): void {
    this.imports.close();
  }

  /** Each outcome is told once. */
  private tell(): void {
    const { outcome } = this.imports;
    if (!outcome) return;
    this.imports.outcome = undefined;
    const footer = this.host.footer();
    // The same failure again is said again.
    footer?.announce("card-import", null);
    footer?.announce("card-import", {
      text: citationImportOutcomeText(outcome),
      role: outcome.phase === "failed" ? "alert" : "status",
    });
  }
}

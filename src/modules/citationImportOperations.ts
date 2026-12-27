import type { OpenAlexCitingWork } from "./openalex";
import type { CitationDestination } from "./citationDestination";
import {
  addCitingWorkToDestination,
  normalizeCitingWorkDoi,
  type AddCitingWorkDestinationResult,
} from "./addToZotero";

const owners = new WeakMap<Document, string>();
let nextOwner = 0;

/** A stable id for one view, so an operation knows which views asked for it. */
export function citationImportOwner(document: Document): string {
  let id = owners.get(document);
  if (!id) {
    id = `view-${++nextOwner}`;
    owners.set(document, id);
  }
  return id;
}

const CARD = "-card";

/** The card of a view is an owner of its own: it tells its outcomes itself. */
export function citationImportCardOwner(document: Document): string {
  return citationImportOwner(document) + CARD;
}

/** Whether two owners are in one window, which offers a work once. */
export function sameImportWindow(one: string, other: string): boolean {
  const [a, b] = [one, other].map((owner) =>
    owner.endsWith(CARD) ? owner.slice(0, -CARD.length) : owner,
  );
  return a === b;
}

// Plugin sandboxes do not necessarily expose window.structuredClone.
// This DTO contains scalars and two locations with one nested source object.
function copyLocation(
  location: OpenAlexCitingWork["primary_location"],
): OpenAlexCitingWork["primary_location"] {
  return location
    ? { ...location, source: location.source ? { ...location.source } : null }
    : null;
}

export interface CitationImportOperation {
  id: number;
  work: OpenAlexCitingWork;
  destination: CitationDestination;
  parents: Set<string>;
  owners: Set<string>;
  phase: "importing" | "finding-pdf" | "complete" | "failed";
  result?: AddCitingWorkDestinationResult;
  error?: unknown;
}

export interface CitationImportExecutor {
  import(
    work: OpenAlexCitingWork,
    destination: CitationDestination,
    progress: () => void,
    guard: () => void,
  ): Promise<AddCitingWorkDestinationResult>;
}

/** Owns operation outcomes independently from any card or window. */
export class CitationImportOperations {
  private records = new Map<number, CitationImportOperation>();
  private active = new Map<string, number>();
  /** The works whose destination is being chosen, each with who asks. */
  private choices = new Set<{
    readonly owner: string;
    readonly work: string;
  }>();
  private listeners = new Set<() => void>();
  private sequence = 0;
  private generation = 0;
  private stopped = false;
  constructor(private executor: CitationImportExecutor) {}
  snapshot(): readonly CitationImportOperation[] {
    return [...this.records.values()].map((r) => this.copy(r));
  }
  private copy(record: CitationImportOperation): CitationImportOperation {
    return {
      ...record,
      owners: new Set(record.owners),
      parents: new Set(record.parents),
      destination: { ...record.destination },
    };
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private emit(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        try {
          Zotero.logError(error as Error);
        } catch {
          /* Preserve operation. */
        }
      }
    }
  }
  /** Tells every view that `owner` asks where a work goes, until the returned
   * end is called. */
  choose(owner: string, work: string): () => void {
    const choice = { owner, work };
    this.choices.add(choice);
    this.emit();
    return () => {
      if (this.choices.delete(choice)) this.emit();
    };
  }
  /** Whether the window of `owner` is asking where a work goes. */
  choosing(owner: string, work: string): boolean {
    return [...this.choices].some(
      (choice) => choice.work === work && sameImportWindow(choice.owner, owner),
    );
  }
  /** Bind preflight and execution to one service lifetime, independently of views. */
  captureGuard(): () => void {
    const generation = this.generation;
    const guard = () => {
      if (this.stopped || generation !== this.generation)
        throw new Error("Citation import service is closed.");
    };
    guard();
    return guard;
  }
  start(
    work: OpenAlexCitingWork,
    destination: CitationDestination,
    owner: string,
    parent: string,
  ): CitationImportOperation {
    const guard = this.captureGuard();
    const generation = this.generation;
    const key = `${destination.libraryID}:${normalizeCitingWorkDoi(work.doi)}:${destination.collectionID ?? "root"}`;
    const prior = this.records.get(this.active.get(key) ?? -1);
    if (prior) {
      prior.owners.add(owner);
      prior.parents.add(parent);
      this.emit();
      return prior;
    }
    const record: CitationImportOperation = {
      id: ++this.sequence,
      work: {
        ...work,
        primary_location: copyLocation(work.primary_location),
        best_oa_location: copyLocation(work.best_oa_location),
      },
      destination: { ...destination },
      owners: new Set([owner]),
      parents: new Set([parent]),
      phase: "importing",
    };
    this.records.set(record.id, record);
    this.active.set(key, record.id);
    this.emit();
    void Promise.resolve()
      .then(() => {
        guard();
        return this.executor.import(
          record.work,
          record.destination,
          () => {
            guard();
            record.phase = "finding-pdf";
            this.emit();
          },
          guard,
        );
      })
      .then(
        (result) => {
          record.result = result;
          record.phase =
            result.collectionStatus === "failed" ? "failed" : "complete";
          record.error = result.collectionError;
        },
        (error) => {
          record.phase = "failed";
          record.error = error;
        },
      )
      .finally(() => {
        if (this.active.get(key) === record.id) this.active.delete(key);
        if (generation !== this.generation || this.stopped) return;
        this.emit();
        // The emit above carried the settled record to every subscriber, which
        // is how the Add button learns its outcome. Nothing is kept past that
        // point, so records never accumulate and a reopened window cannot
        // resurface an outcome the user has already seen.
        this.records.delete(record.id);
        this.emit();
      });
    return record;
  }
  restart(): void {
    this.stopped = false;
  }
  stop(): void {
    this.stopped = true;
    this.generation++;
    this.listeners.clear();
    this.records.clear();
    this.active.clear();
    this.choices.clear();
  }
}

export const citationImportOperations = new CitationImportOperations({
  import: (work, destination, progress, guard) =>
    addCitingWorkToDestination(work, destination, progress, guard),
});

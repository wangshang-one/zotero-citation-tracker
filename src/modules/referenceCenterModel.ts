import type { LocalCitationLibraryIndex } from "./citationLibrary";
import {
  relationshipDoi,
  relationshipWorkId,
  type RelationshipWork,
  type RelationshipIdentity,
} from "./relationshipData";
import {
  ReferenceReadSession,
  type ReferenceViewState,
} from "./referenceReadSession";
import type { RelationshipService } from "./relationshipService";

export interface ReferenceLocalSource {
  readonly kind?: "local";
  readonly key: string;
  readonly itemID: number;
  readonly libraryID: number;
  readonly itemKey: string;
  readonly title: string;
  readonly doi: string;
  readonly available: boolean;
}

export interface ReferenceRemoteSource {
  readonly kind: "remote";
  readonly key: string;
  readonly title: string;
  readonly doi: string;
  readonly available: true;
  readonly identity: RelationshipIdentity;
}
export type ReferenceSource = ReferenceLocalSource | ReferenceRemoteSource;

export function remoteReferenceSource(work: {
  id?: string;
  title?: string | null;
  doi?: string | null;
}): ReferenceRemoteSource | undefined {
  let doi = "";
  try {
    doi = relationshipDoi(work.doi ?? "");
  } catch {
    /* ID may still resolve this work. */
  }
  let identity: RelationshipIdentity;
  try {
    identity = { kind: "id", value: relationshipWorkId(work.id ?? "") };
  } catch {
    if (!doi) return undefined;
    identity = { kind: "doi", value: doi };
  }
  return Object.freeze({
    kind: "remote",
    key: `remote:${identity.kind}:${identity.value}`,
    title: work.title || identity.value,
    doi,
    available: true,
    identity: Object.freeze(identity),
  });
}

export function referenceSourceIdentity(
  source: ReferenceSource,
): RelationshipIdentity | undefined {
  return source.kind === "remote"
    ? source.identity
    : source.doi
      ? { kind: "doi", value: source.doi }
      : undefined;
}

export interface ReferenceEntry {
  source: ReferenceSource;
  session?: ReferenceReadSession;
  stale: boolean;
  limit: number;
  error?: unknown;
}

/** Confirmed remote identity may reuse one local context, never guess between copies. */
export function matchingReferenceSource(
  entries: readonly Pick<ReferenceEntry, "source" | "stale" | "session">[],
  source: ReferenceSource,
): ReferenceSource | undefined {
  const eligible = entries.filter(
    (entry) => !entry.stale && entry.source.available,
  );
  const exact = eligible.find((entry) => entry.source.key === source.key);
  const id =
    source.kind === "remote" && source.identity.kind === "id"
      ? source.identity.value
      : undefined;
  const matches = eligible.filter(
    (entry) => id && entry.session?.state.source?.value.id === id,
  );
  if (exact) return exact.source;
  return matches.length === 1 ? matches[0].source : undefined;
}

export type ReferenceMembership = "local" | "absent" | "unknown";
export interface ReferenceRow {
  id: string;
  work?: RelationshipWork;
  membership: ReferenceMembership;
}

export function referenceWorkDoi(work?: RelationshipWork): string {
  try {
    return relationshipDoi(work?.doi ?? "");
  } catch {
    return "";
  }
}

/** Missing metadata, absent DOI and an unavailable local index are all unknown,
 * never evidence that a work is absent from the user's libraries. */
export function referenceRows(
  entry: ReferenceEntry,
  index?: LocalCitationLibraryIndex,
): ReferenceRow[] {
  const state = entry.session?.state;
  const references = state?.source?.value.references;
  if (!state || references?.status !== "complete") return [];
  const works = new Map(state.works.map(({ value }) => [value.id, value]));
  return references.ids.map((id) => {
    const work = works.get(id);
    const doi = referenceWorkDoi(work);
    return {
      id,
      work,
      membership:
        !index || !doi
          ? "unknown"
          : index.get(doi)?.length
            ? "local"
            : "absent",
    };
  });
}

export function visibleReferenceRows(
  rows: readonly ReferenceRow[],
  view: ReferenceViewState,
): ReferenceRow[] {
  const search = view.search.trim().toLocaleLowerCase();
  return rows
    .filter(
      (row) =>
        (view.filter === "all" || view.filter === row.membership) &&
        (!search ||
          [
            row.id,
            row.work?.title,
            row.work?.doi,
            row.work?.venue,
            ...(row.work?.authors ?? []),
          ].some((text) => text?.toLocaleLowerCase().includes(search))),
    )
    .sort((a, b) => {
      // Keep unresolved placeholders at the end without losing source membership.
      if (Boolean(a.work) !== Boolean(b.work)) return a.work ? -1 : 1;
      const difference =
        view.sort === "year"
          ? (b.work?.publicationDate ?? "").localeCompare(
              a.work?.publicationDate ?? "",
            )
          : (a.work?.title ?? a.id).localeCompare(b.work?.title ?? b.id);
      return difference || a.id.localeCompare(b.id);
    });
}

/** Window-local navigation; only the selected entry may start a read. This is
 * separate from monitoring/unread controllers. */
export class ReferenceCenterModel {
  readonly entries = new Map<string, ReferenceEntry>();
  selectedKey?: string;
  private closed = false;

  constructor(
    private readonly service: RelationshipService,
    private readonly changed: () => void,
  ) {}

  get selected(): ReferenceEntry | undefined {
    return this.entries.get(this.selectedKey ?? "");
  }

  get visibleEntries(): ReferenceEntry[] {
    // Most recently opened first; reopening an existing paper keeps its place.
    return [...this.entries.values()].reverse();
  }

  open(
    sources: readonly ReferenceSource[],
    selectedKey = sources[0]?.key,
  ): void {
    if (this.closed) return;
    for (const source of sources) {
      if (this.entries.has(source.key)) this.update(source);
      else this.entries.set(source.key, { source, stale: false, limit: 100 });
    }
    if (selectedKey) this.select(selectedKey);
  }

  select(key: string): void {
    if (this.closed || !this.entries.has(key)) return;
    if (this.selectedKey !== key) this.selected?.session?.suspend();
    this.selectedKey = key;
    const entry = this.selected!;
    if (
      !entry.stale &&
      entry.source.available &&
      referenceSourceIdentity(entry.source)
    ) {
      try {
        entry.error = undefined;
        this.ensureSession(entry);
        void entry.session!.load().catch((error) => this.fail(entry, error));
      } catch (error) {
        this.fail(entry, error);
      }
    }
    this.changed();
  }

  update(source: ReferenceSource): void {
    const entry = this.entries.get(source.key);
    if (!entry || this.closed) return;
    const previousIdentity = referenceSourceIdentity(entry.source);
    const nextIdentity = referenceSourceIdentity(source);
    if (
      previousIdentity?.kind !== nextIdentity?.kind ||
      previousIdentity?.value !== nextIdentity?.value
    ) {
      entry.stale = true;
      entry.session?.suspend();
    }
    if (!source.available) entry.session?.suspend();
    const known =
      source.kind === "remote" ? entry.session?.state.source?.value : undefined;
    entry.source = known
      ? {
          ...source,
          title: known.title || source.title,
          doi: referenceWorkDoi(known) || source.doi,
        }
      : source;
    this.changed();
  }

  async refresh(): Promise<void> {
    const entry = this.selected;
    if (
      !entry ||
      this.closed ||
      !entry.source.available ||
      !referenceSourceIdentity(entry.source)
    )
      return;
    try {
      entry.error = undefined;
      this.ensureSession(entry);
      const session = entry.session!;
      const identity = referenceSourceIdentity(entry.source)!;
      if (session.state.target.identityRevision !== identity.value) {
        session.invalidateIdentity({
          key: entry.source.key,
          identityRevision: identity.value,
          identity,
        });
      }
      await session.refresh();
    } catch (error) {
      this.fail(entry, error);
    }
  }

  async resume(): Promise<void> {
    const entry = this.selected;
    if (entry && !entry.stale && entry.source.available && !this.closed)
      await entry.session?.resume();
  }

  /** Stops the selected paper's running read, keeping every accepted fact;
   * `resume` continues from the unresolved remainder. */
  pause(): void {
    if (!this.closed) this.selected?.session?.cancel();
  }

  /** Leaving the view keeps facts but releases active-read ownership. */
  suspend(): void {
    if (!this.closed) this.selected?.session?.suspend();
  }

  /** Reset the visible target without discarding its retained read/history. */
  clearSelection(): void {
    if (this.closed) return;
    const session = this.selected?.session;
    this.selectedKey = undefined;
    session?.suspend();
    this.changed();
  }

  close(): void {
    this.closed = true;
    for (const entry of this.entries.values()) entry.session?.dispose();
    this.entries.clear();
  }

  private fail(entry: ReferenceEntry, error: unknown): void {
    if (this.closed) return;
    entry.error = error;
    if (this.selected === entry) this.changed();
  }

  private ensureSession(entry: ReferenceEntry): void {
    if (entry.session) return;
    const identity = referenceSourceIdentity(entry.source)!;
    entry.session = new ReferenceReadSession(
      this.service,
      {
        key: entry.source.key,
        identityRevision: identity.value,
        identity,
      },
      (state) => {
        if (this.closed) return;
        if (
          entry.source.kind === "remote" &&
          state.source &&
          !state.replacementTarget
        ) {
          entry.source = Object.freeze({
            ...entry.source,
            title: state.source.value.title || entry.source.title,
            doi: referenceWorkDoi(state.source.value) || entry.source.doi,
          });
        }
        if (
          state.source &&
          !state.replacementTarget &&
          state.target.identityRevision ===
            referenceSourceIdentity(entry.source)?.value
        )
          entry.stale = false;
        if (this.selected === entry) this.changed();
      },
    );
  }
}

/** A navigator source for a local item; the DOI is the remote identity. */
export function localReferenceSource(item: Zotero.Item): ReferenceLocalSource {
  let doi = "";
  try {
    doi = relationshipDoi(String(item.getField("DOI") || ""));
  } catch {
    /* No usable remote identity; local navigation remains available. */
  }
  return Object.freeze({
    key: `${item.libraryID}:${item.key}`,
    itemID: item.id,
    libraryID: item.libraryID,
    itemKey: item.key,
    title: String(item.getField("title") || item.key),
    doi,
    available: !item.deleted && item.isRegularItem(),
  });
}

/** The live Zotero item behind a local source, or undefined once it is gone
 * or no longer the same item. */
export function currentReferenceItem(
  source: ReferenceSource,
): Zotero.Item | undefined {
  if (source.kind === "remote") return undefined;
  const item = Zotero.Items.get(source.itemID);
  return item &&
    !item.deleted &&
    item.isRegularItem() &&
    item.key === source.itemKey &&
    item.libraryID === source.libraryID
    ? item
    : undefined;
}

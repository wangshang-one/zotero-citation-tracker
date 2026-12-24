import type {
  RelationshipProfile,
  RelationshipSnapshot,
  RelationshipWork,
} from "./relationshipData";

export type WorkSnapshot = RelationshipSnapshot<RelationshipWork>;

/** Conservative serialized UTF-16 units, not a claim about actual JS heap bytes. */
export function relationshipSize(value: unknown): number {
  return JSON.stringify(value).length;
}

/** Separate profiles preserve reference revisions when newer metadata arrives. */
export class RelationshipFactCache {
  private readonly entries = new Map<
    string,
    { snapshot: WorkSnapshot; units: number }
  >();
  private units = 0;

  constructor(
    private readonly maxEntries = 500,
    private readonly maxUnits = 2_000_000,
  ) {}

  get(id: string, profile: RelationshipProfile): WorkSnapshot | undefined {
    const keys =
      profile === "references"
        ? [`${id}:references`]
        : [`${id}:metadata`, `${id}:references`];
    const candidates = keys.flatMap((key) =>
      this.entries.has(key) ? [{ key, entry: this.entries.get(key)! }] : [],
    );
    candidates.sort(
      (a, b) => b.entry.snapshot.revision - a.entry.snapshot.revision,
    );
    const found = candidates[0];
    if (!found) return undefined;
    this.entries.delete(found.key);
    this.entries.set(found.key, found.entry);
    return found.entry.snapshot;
  }

  put(snapshot: WorkSnapshot, profile: RelationshipProfile): void {
    if (
      profile === "references" &&
      snapshot.value.references.status === "not-requested"
    )
      return;
    const key = `${snapshot.value.id}:${profile}`;
    const prior = this.entries.get(key);
    if (prior && prior.snapshot.revision > snapshot.revision) return;
    const units = relationshipSize(snapshot);
    if (units > this.maxUnits || this.maxEntries < 1) return;
    if (prior) {
      this.units -= prior.units;
      this.entries.delete(key);
    }
    while (
      this.entries.size &&
      (this.entries.size >= this.maxEntries ||
        this.units + units > this.maxUnits)
    ) {
      const oldest = this.entries.keys().next().value!;
      this.units -= this.entries.get(oldest)!.units;
      this.entries.delete(oldest);
    }
    this.entries.set(key, { snapshot, units });
    this.units += units;
  }

  clear(): void {
    this.entries.clear();
    this.units = 0;
  }
}

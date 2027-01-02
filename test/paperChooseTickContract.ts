// Move these types beside the implementation in ticks.ts when that module exists.
import type {
  Asks,
  ObjectId,
  PaperMember,
  PaperPath,
  Row,
} from "../src/modules/paperData/contract";
import type {
  LibraryTree,
  ListedPaper,
  ShownPaper,
} from "../src/modules/paperData/viewContract";

export type Tick = "true" | "mixed" | "false";
export interface PaperTicks {
  links: ReadonlySet<string>;
  own: ReadonlySet<PaperPath>;
  out: ReadonlySet<PaperPath>;
}
export type SetTick = (
  ticks: PaperTicks,
  target: { collection: string } | { papers: readonly PaperPath[] },
  on: boolean,
) => PaperTicks;
type Member = Pick<PaperMember, "paper" | "by" | "always">;

/** Tree row addresses: library ID, library ID/key, and library ID/unfiled. */
export type TicksOf = (
  tree: readonly LibraryTree[],
  ticks: PaperTicks,
  members?: readonly Member[],
  index?: undefined,
  able?: ReadonlySet<PaperPath>,
) => {
  papers: ReadonlySet<PaperPath>;
  rows: ReadonlyMap<string, { tick: Tick; ticked: number; all: number }>;
};

type Choices = Required<Pick<Asks, "reads" | "extract">>;
export type CountTicks = (
  papers: readonly ListedPaper[],
  ticked: ReadonlySet<PaperPath>,
  before: Choices,
  changes: Asks,
  members: readonly Member[],
  coverage?: {
    rows: readonly Pick<Row, "paper" | "known">[];
    papers: readonly Pick<ShownPaper, "paper" | "state">[];
  },
  duplicates?: ReadonlySet<PaperPath>,
) => {
  ticked: number;
  known: number;
  opened: number;
  data: { more: number; toRead: number; covered: number };
};

export type GroupTick = (
  fields: readonly ObjectId[],
  extract: readonly ObjectId[],
) => Tick;

import { assert } from "chai";
import type {
  OperatingPoint,
  PaperPath,
  PaperPlace,
  PaperPlaceLook,
  PaperPlaces,
  PaperStore,
  PaperNow,
  PdfFile,
  Row,
} from "../src/modules/paperData/contract";
import type { PaperLibrary } from "../src/modules/paperData/serviceContract";
import { A, B, PDF, PDF2, SNAPSHOT, num } from "./paperDataFixtures";
import { current, input, laser, power, setup, taken } from "./paperC1Fixtures";

export const here = { kind: "here" } as const;
export const gone = { kind: "gone" } as const;
export const unknown = { kind: "unknown" } as const;
export const into = (paper: PaperPath): PaperPlace => ({
  kind: "merged",
  into: paper,
});
export const merged: PaperPlaces = new Map([
  [A, here],
  [B, into(A)],
]);

export function withPdf(point: OperatingPoint, pdf: PdfFile) {
  const copy = structuredClone(point);
  for (const held of Object.values(copy.values)) {
    if (held.place) held.place.pdf = pdf;
  }
  return copy;
}

/** Synthetic PDF identity and page blocks. Storage and replay use their real files. */
export function pages(...pdfs: PdfFile[]): PaperNow {
  const base = current();
  return {
    ...base,
    pdfs,
    pages: pdfs.map((pdf) => ({ ...structuredClone(base.pages[0]), pdf })),
  };
}

export async function pair({
  a = laser(),
  b = laser(),
  members = [A, B],
  extract = [power],
}: {
  a?: OperatingPoint;
  b?: OperatingPoint;
  members?: PaperPath[];
  extract?: string[];
} = {}) {
  const f = await setup(extract, [A, B]);
  const rows: Row[] = [];
  for (const [paper, point, pdf] of [
    [A, a, PDF],
    [B, b, PDF2],
  ] as const) {
    const result = taken(
      await f.port.submit(
        input(f.dataset, {
          paper,
          seen: [pdf],
          sources: [{ ...pdf, version: "published" }],
          points: [withPdf(point, pdf)],
        }),
        { ...pages(pdf), snapshot: { ...SNAPSHOT, title: paper } },
      ),
    );
    const view = await f.store.paper(paper);
    const row = view.rows.find(
      ({ object }) => object === result.readings[0].object,
    );
    assert.isDefined(row, "fixture first submission entered");
    rows.push(row!);
  }
  const out = [A, B].filter((paper) => !members.includes(paper));
  if (out.length)
    await f.store.setMembers(
      f.dataset,
      out.map((of) => ({ of, body: { state: "out" } })),
    );
  return { ...f, a: rows[0], b: rows[1] };
}

export function corrected(row: Row, number: string): OperatingPoint {
  const point = structuredClone(row.point);
  point.values[power].value = num(number, "mW");
  return point;
}

export function saveAt(
  store: PaperStore,
  paper: PaperPath,
  row: Row,
  state: string,
  point: OperatingPoint | "removed",
  places?: PaperPlaceLook,
) {
  return store.saveResult(
    { paper, object: row.object, snapshot: row.snapshot, state, point },
    places,
  );
}

export function locationCalls(library: PaperLibrary) {
  const { places } = library;
  if (!places) throw new Error("not built");
  return { places: places.bind(library) };
}

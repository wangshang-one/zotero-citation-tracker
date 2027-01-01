import type { PdfFile, Source } from "../src/modules/paperData/contract";
import type {
  GuideAnswer,
  PaperText,
  PapersAnswer,
  SubmitInput,
} from "../src/modules/paperData/serviceContract";
import { medium, mode, power } from "./paperC1Fixtures";
import { liveFixtures, pathOf } from "./paperC1LiveFixtures";
import { tool } from "./paperServiceFixtures";

export const live = liveFixtures();
export const textOf = (number: string) =>
  `Output power ${number} mW. Nd:YAG. CW.`;
export const shape = ({ key, md5 }: PdfFile) => ({ key, md5 });

export function point(
  file: PdfFile,
  number = "102",
): SubmitInput["points"][number] {
  const place = { pdf: shape(file), page: 1, source: "text" } as const;
  return {
    name: "Test result",
    why: "highest-power",
    values: {
      [mode]: { value: { kind: "choice", choice: "CW" }, place },
      [medium]: { value: { kind: "text", text: "Nd:YAG" }, place },
      [power]: { value: { kind: "number", number, unit: "mW" }, place },
    },
  };
}

export async function scenario(
  observePort?: Parameters<typeof live.service>[2],
  text?: PaperText,
) {
  const f = await live.service(undefined, text, observePort);
  const item = await live.item("journalArticle", "Item inventory fixture");
  const of = pathOf(item);
  await f.store.setMembers(f.dataset, [{ of, body: { state: "in" } }]);
  const guide = tool<GuideAnswer>(
    await f.send("get_guide", { dataset: f.dataset }),
  ).version;
  const list = async () =>
    tool<PapersAnswer>(
      await f.send("list_papers", { dataset: f.dataset }),
    ).papers.find(({ paper }) => paper === item.key)!;
  const read = (pdf: string, token = f.key) =>
    f.send(
      "read_paper",
      {
        dataset: f.dataset,
        paper: item.key,
        pdf,
        pages: [1],
      },
      token,
    );
  const form = (
    seen: PdfFile[],
    sources: Source[],
    points: SubmitInput["points"],
    run = "first",
  ): SubmitInput => ({
    dataset: f.dataset,
    paper: item.key,
    guide,
    run,
    seen: seen.map(shape),
    sources: sources.map(({ version, ...file }) => ({
      ...shape(file),
      version,
    })),
    points,
  });
  return { ...f, item, of, list, read, form };
}

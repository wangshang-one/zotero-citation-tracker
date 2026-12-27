export class LookFailure extends Error {
  constructor(readonly original: unknown) {
    super("Cannot inspect file", { cause: original });
  }
}

/** Only an explicit absence is safe evidence that we may start empty. */
export async function look(path: string) {
  try {
    return await IOUtils.stat(path);
  } catch (error) {
    if ((error as Error)?.name === "NotFoundError") return undefined;
    throw new LookFailure(error);
  }
}

export async function lookWindowsAttributes(path: string) {
  try {
    return await IOUtils.getWindowsAttributes(path);
  } catch (error) {
    throw new LookFailure(error);
  }
}

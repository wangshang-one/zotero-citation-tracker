/** One limit for an ending; what it waits for goes on, and a rejection ends it too. */
export async function withinLimit(
  ending: Promise<unknown>,
  limit: number,
): Promise<"closed" | "given-up"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const given = new Promise<"given-up">((resolve) => {
    timer = setTimeout(() => resolve("given-up"), limit);
  });
  try {
    return await Promise.race([
      ending.then(
        () => "closed" as const,
        () => "closed" as const,
      ),
      given,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

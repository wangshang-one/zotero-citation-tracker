import { config } from "../../../package.json";

/**
 * A question to the user, with the number of the button as the answer. Button 1 is the
 * default and the answer of a window that is closed, so it must be the one that changes
 * nothing. A button without a label is not there.
 */
export function askUser(
  text: string,
  [first, second, third]: [first: string, second: string, third?: string],
  window: Window = Zotero.getMainWindow(),
): number {
  const prompt = Services.prompt;
  const string = prompt.BUTTON_TITLE_IS_STRING!;
  return prompt.confirmEx(
    window as unknown as mozIDOMWindowProxy,
    config.addonName,
    text,
    (first ? prompt.BUTTON_POS_0! * string : 0) |
      (prompt.BUTTON_POS_1! * string) |
      (third ? prompt.BUTTON_POS_2! * string : 0) |
      prompt.BUTTON_POS_1_DEFAULT!,
    first,
    second,
    third ?? "",
    "",
    { value: false },
  );
}

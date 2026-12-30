import { config } from "../../../package.json";

/**
 * A question to the user, with the number of the button as the answer. Button 1 is the
 * default and the answer of a window that is closed, so it must be the one that changes
 * nothing. A button without a label is not there.
 *
 * Zotero shows no label and no text at all when its own button 0 has none, so a third
 * answer without a first one takes that place there and keeps its number here.
 */
export function askUser(
  text: string,
  [first, second, third]: [first: string, second: string, third?: string],
  window: Window = Zotero.getMainWindow(),
): number {
  if (!window || window.closed) return 1;
  const prompt = Services.prompt;
  const string = prompt.BUTTON_TITLE_IS_STRING!;
  const [shown, last] = first ? [first, third ?? ""] : [third ?? "", ""];
  const button = prompt.confirmEx(
    window as unknown as mozIDOMWindowProxy,
    config.addonName,
    text,
    (prompt.BUTTON_POS_0! * string) |
      (prompt.BUTTON_POS_1! * string) |
      (last ? prompt.BUTTON_POS_2! * string : 0) |
      prompt.BUTTON_POS_1_DEFAULT!,
    shown,
    second,
    last,
    "",
    { value: false },
  );
  return !first && button === 0 ? 2 : button;
}

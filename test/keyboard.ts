import { assert } from "chai";

/** Presses real keys in the window, as the keyboard does. */
export function keyboard(
  win: Window,
): (key: string, keyCode: number, shift?: boolean) => void {
  const typing = Cc["@mozilla.org/text-input-processor;1"].createInstance(
    Ci.nsITextInputProcessor,
  );
  assert.isTrue(
    typing.beginInputTransactionForTests(win as unknown as mozIDOMWindow),
  );
  return (key, keyCode, shift = false) => {
    const code = key === " " ? "Space" : key;
    const event = new win.KeyboardEvent("", { key, code, keyCode });
    const held = new win.KeyboardEvent("", {
      key: "Shift",
      code: "ShiftLeft",
      keyCode: win.KeyEvent.DOM_VK_SHIFT,
    });
    if (shift) typing.keydown(held);
    typing.keydown(event);
    typing.keyup(event);
    if (shift) typing.keyup(held);
  };
}

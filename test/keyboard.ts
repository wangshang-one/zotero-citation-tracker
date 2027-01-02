import { assert } from "chai";

/** Presses real keys in the window, as the keyboard does. */
export function keyboard(
  win: Window,
): (key: string, keyCode: number, shift?: boolean, ctrl?: boolean) => void {
  const typing = Cc["@mozilla.org/text-input-processor;1"].createInstance(
    Ci.nsITextInputProcessor,
  );
  // At each press: another keyboard of the window takes this one's turn away.
  const begin = () =>
    assert.isTrue(
      typing.beginInputTransactionForTests(win as unknown as mozIDOMWindow),
    );
  return (key, keyCode, shift = false, ctrl = false) => {
    begin();
    const code =
      key === " "
        ? "Space"
        : /^[a-z]$/i.test(key)
          ? `Key${key.toUpperCase()}`
          : key;
    const event = new win.KeyboardEvent("", { key, code, keyCode });
    const held = new win.KeyboardEvent("", {
      key: "Shift",
      code: "ShiftLeft",
      keyCode: win.KeyEvent.DOM_VK_SHIFT,
    });
    const control = new win.KeyboardEvent("", {
      key: "Control",
      code: "ControlLeft",
      keyCode: win.KeyEvent.DOM_VK_CONTROL,
    });
    if (shift) typing.keydown(held);
    if (ctrl) typing.keydown(control);
    typing.keydown(event);
    typing.keyup(event);
    if (ctrl) typing.keyup(control);
    if (shift) typing.keyup(held);
  };
}

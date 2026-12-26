import assert from "node:assert/strict";
import test from "node:test";
import {
  checkWindowCode,
  checkWindowStyles,
  windowStyleFiles,
} from "./check-window-styles.mjs";

const values = `:root {
  --ct-teal: #006b62;
  --ct-type-control: 13px;
  --ct-corner-control: 4px;
}`;
const check = (css, exceptions = []) =>
  checkWindowStyles(
    { "windowValues.css": values, "window.css": css },
    exceptions,
  );

test("the named values pass, in the file that defines them and by name", () => {
  assert.deepEqual(
    check(`/* #fff */
      .a:not([data-x="{red}"]) {
        color: var(--ct-teal);
        background: transparent url("chrome://x/red.svg");
        font-size: var(--ct-type-control);
        font: inherit;
        border-radius: 0 var(--ct-corner-control);
        --own: 1px;
        white-space: nowrap;
        fill: currentColor;
        transition: background 1s;
        border-color: color-mix(in srgb, var(--ct-teal) 50%, transparent);
        outline-color: rgb(from var(--ct-teal) r g b / 0.5);
        FONT-SIZE: VAR(--ct-type-control);
      }`),
    [],
  );
});

for (const [name, declaration, message] of [
  ["a hex colour", "color: #0B7", /raw colour/],
  [
    "a colour in a longer value",
    "border: 1px solid rgba(0, 0, 0, 0.1)",
    /raw colour/,
  ],
  ["a named colour", "background: White !important", /raw colour/],
  ["a colour of the system", "outline: 2px solid AccentColor", /raw colour/],
  ["a colour behind a name", "color: var(--ct-teal, #fff)", /raw colour/],
  ["a colour in a local property", "--own: hsl(1 2% 3%)", /raw colour/],
  ["a size of type", "font-size: 13px", /raw size of type/],
  ["a size in the short form", "font: 600 13px/18px serif", /raw size of type/],
  ["a corner", "border-top-left-radius: 6px", /raw corner/],
  ["a size of type in capitals", "FONT-SIZE: 19px", /raw size of type/],
  ["a corner in capitals", "BORDER-RADIUS: 9px", /raw corner/],
  ["an older colour of the system", "color: ButtonHighlight", /raw colour/],
  ["a colour of Gecko", "color: -moz-DialogText", /raw colour/],
  [
    "a colour of the system in a function",
    "color: light-dark(Canvas, CanvasText)",
    /raw colour/,
  ],
  ["a colour space", "color: oklab(50% 0 0)", /raw colour/],
  [
    "a name that nothing defines",
    "color: var(--ct-teel)",
    /--ct-teel is not defined/,
  ],
])
  test(`${name} is refused with its place`, () => {
    // In a block of a media query too, with the closing sign left out.
    const errors = check(
      `@media (forced-colors) {\n  .a {\n    ${declaration}\n  }\n}`,
    );
    assert.equal(errors.length, 1, errors.join("\n"));
    assert.match(errors[0], message);
    assert.match(errors[0], /^window\.css:3: /);
  });

test("the file of values has the system's colours in forced colours alone", () => {
  const inValues = (css) => checkWindowStyles({ "windowValues.css": css }, []);
  const line = ":root { --ct-text: var(--fill-primary, canvastext); }";
  assert.deepEqual(inValues(`@media (forced-colors) { ${line} }`), []);
  for (const css of [line, `@media (not (forced-colors)) { ${line} }`])
    assert.match(inValues(css).join(), /^windowValues\.css:1: a colour of the/);
});

test("an exception covers its one place and is refused once it has no use", () => {
  const exception = {
    file: "window.css",
    selector: ".a",
    value: "font-size: 75%",
    reason: "test",
  };
  assert.deepEqual(check(".a { font-size: 75%; }", [exception]), []);
  assert.match(check(".b { font-size: 75%; }", [exception])[0], /raw size/);
  assert.match(check(".a { margin: 0; }", [exception])[0], /no use/);
});

test("the files are those that the window's document links", () => {
  assert.deepEqual(
    windowStyleFiles(
      '<?xml-stylesheet href="chrome://global/skin/" type="text/css"?> <?xml-stylesheet\nhref="a.css" type="text/css"?>',
    ),
    ["a.css"],
  );
});

const checkCode = (source, exceptions = []) =>
  checkWindowCode(
    { "modules/a.ts": source },
    { "windowValues.css": values },
    exceptions,
  );

test("code without a colour of its own passes", () => {
  assert.deepEqual(
    checkCode(`/* #ffffff */
      // It was rgb(1, 2, 3) once.
      const color = "aurora", fill = "none"; // #fff
      document.querySelector("#add-panel, #citation-center-map");
      stop.setAttribute("stop-color", "var(--ct-teal)");
      stop.style.stroke = "currentColor";
      const style = { color: "var(--ct-teal)" }, red = "red";
      if (color === "red") fetch("https://example.org/a#x");`),
    [],
  );
});

for (const [name, line, message] of [
  ["a hex colour", 'const tint = "#0B7a6f";', /raw colour.*#0B7a6f/],
  ["a function", "a.style.color = `rgba(0, 0, 0, ${o})`;", /raw colour/],
  ["a colour behind a name", '"var(--ct-teal, #fff)"', /raw colour.*#fff/],
  ["a named colour", 'a.setAttribute("fill", "white");', /raw colour.*white/],
  ["a named colour of a style", 'a.style.color = "Red";', /raw colour.*Red/],
  ["an unknown name", '"var(--ct-teel)"', /--ct-teel is not defined/],
])
  test(`${name} in the code is refused with its place`, () => {
    const errors = checkCode(`// A line.\n${line}`);
    assert.equal(errors.length, 1, errors.join("\n"));
    assert.match(errors[0], message);
    assert.match(errors[0], /^src\/modules\/a\.ts:2: /);
  });

test("an exception for code covers its values and is refused without a use", () => {
  const exception = {
    file: "modules/a.ts",
    values: ["#ffffff"],
    reason: "test",
  };
  assert.deepEqual(checkCode('"#ffffff"', [exception]), []);
  assert.match(checkCode('"#fffffe"', [exception])[0], /raw colour/);
  assert.match(checkCode('""', [exception])[0], /no use/);
});

// The style files of the main window take their colours, sizes of type and
// corners from the named values of one file (doc/design/MAIN_WINDOW_DESIGN.md,
// rule 12). This check refuses such a value written out anywhere else, and a
// name that no file defines, which a browser would drop without a word.
import { readFileSync } from "node:fs";
import path from "node:path";
import console from "node:console";
import process from "node:process";
import { fileURLToPath } from "node:url";

const VALUES = "windowValues.css";

/** Values that stay where they are, each with its reason. */
export const EXCEPTIONS = [
  {
    file: "sharedWindow.css",
    selector: ":where(#citation-center-host) [data-rich-title] :is(sub, sup)",
    value: "font-size: 75%",
    reason: "a script in a title is a part of whatever size the title has",
  },
  {
    file: "citationCenter.css",
    selector: "#citation-center-map [data-map-side] > *",
    value: "font-size: min(var(--ct-type-control), 3.2cqi)",
    reason: "the captions of a combined Map shrink with a narrow Map",
  },
  {
    file: "citationCenter.css",
    selector: "#citation-center-map [data-map-side] > span",
    value: "font-size: min(var(--ct-type-detail), 2.8cqi)",
    reason: "the captions of a combined Map shrink with a narrow Map",
  },
];

/** Names that citationGraphSvg.ts writes on the Map while it draws. */
const SET_BY_CODE = new Set(["--map-glow-low", "--map-edge-blur"]);

// The colours that CSS Color 4 names; CSS reads every name below in any case.
const NAMED = new Set(
  `aliceblue antiquewhite aqua aquamarine azure beige bisque black
  blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate
  coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod
  darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange
  darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray
  darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey
  dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold
  goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory
  khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral
  lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink
  lightsalmon lightseagreen lightskyblue lightslategray lightslategrey
  lightsteelblue lightyellow lime limegreen linen magenta maroon
  mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen
  mediumslateblue mediumspringgreen mediumturquoise mediumvioletred
  midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive
  olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise
  palevioletred papayawhip peachpuff peru pink plum powderblue purple
  rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen
  seashell sienna silver skyblue slateblue slategray slategrey snow springgreen
  steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke
  yellow yellowgreen`.split(/\s+/),
);
/** The system's colours, the older names included, and Gecko's own ones. */
const SYSTEM = new Set(
  `accentcolor accentcolortext activetext buttonborder buttonface buttontext
  canvas canvastext field fieldtext graytext highlight highlighttext linktext
  mark marktext selecteditem selecteditemtext visitedtext
  activeborder activecaption appworkspace background buttonhighlight
  buttonshadow captiontext inactiveborder inactivecaption inactivecaptiontext
  infobackground infotext menu menutext scrollbar threeddarkshadow threedface
  threedhighlight threedlightshadow threedshadow window windowframe
  windowtext`.split(/\s+/),
);
const GECKO_COLOUR =
  /^-moz-(?:.*(?:text|color|hover|face|highlight|row|dialog|field|bar)|menuhoverdisabled|combobox|sidebar.*)$/;
/** Here a word names a property or an animation, not a colour. */
const NAMES_NO_COLOUR =
  /^(?:transition|animation|will-change|grid|-moz-default)/;
// A colour made from a named role (`rgb(from var(--ct-…) …)`) is none of its
// own; `color-mix()` and `light-dark()` count by what stands in them.
const COLOR_CALL =
  /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\((?!\s*from\s+var\(\s*--(?:ct|map)-)/i;
const HEX = /#[0-9a-f]{3,8}\b/i;

const FORCED = /^ ?@media \(forced-colors(?:: ?active)?\) ?$/i;

/** Every declaration with the selector that it stands under. */
function declarations(css) {
  const text = css
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
    .replace(/url\([^)]*\)|"[^"\n]*"/g, (part) => {
      // A colour in an address or a string is none; its braces are no block.
      return part.replace(/[^\n]/g, "_");
    });
  const found = [];
  const open = [];
  let start = 0;
  const take = (end) => {
    const raw = text.slice(start, end);
    const colon = raw.indexOf(":");
    if (open.length && colon > 0 && raw.trim() && !raw.trim().startsWith("@"))
      found.push({
        // The original text: a selector may hold a quoted attribute.
        selector: css
          .slice(...open.at(-1))
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\s+/g, " ")
          .trim(),
        // Names of properties have no case, those of our own do.
        property: raw
          .slice(0, colon)
          .trim()
          .replace(/^(?!--).*$/s, (name) => name.toLowerCase()),
        forced: open.some((block) =>
          FORCED.test(text.slice(...block).replace(/\s+/g, " ")),
        ),
        value: raw
          .slice(colon + 1)
          .replace(/\s+/g, " ")
          .trim(),
        line: text.slice(0, start + raw.search(/\S/)).split("\n").length,
      });
  };
  for (let at = 0; at < text.length; at++) {
    const sign = text[at];
    if (sign === "{") open.push([start, at]);
    else if (sign === "}") {
      take(at);
      open.pop();
    } else if (sign === ";") take(at);
    else continue;
    start = at + 1;
  }
  return found;
}

/** The words of a value: `var(--ct-teal)` has none that names a colour. */
const words = (value) =>
  value
    .toLowerCase()
    .replace(/--[\w-]+/g, " ")
    .split(/[^\w-]+/);
const systemColour = ({ property, value }) =>
  !NAMES_NO_COLOUR.test(property) &&
  words(value).some((word) => SYSTEM.has(word) || GECKO_COLOUR.test(word));
const rawColour = ({ property, value }) =>
  HEX.test(value) ||
  COLOR_CALL.test(value) ||
  (!NAMES_NO_COLOUR.test(property) &&
    words(value).some((word) => NAMED.has(word))) ||
  systemColour({ property, value });

const lengthless = (value) =>
  !/\d/.test(value.replace(/--[\w-]+/g, "")) || value === "0";

function fault({ property, value }) {
  const plain = value.replace(/\s*!\s*important$/i, "");
  if (rawColour({ property, value: plain })) return "a raw colour";
  // A role may be set in proportion to another: calc(var(--ct-type-…) * 2).
  if (
    property === "font-size" &&
    !/^(?:inherit|var\(--ct-type-[\w-]+\))$/i.test(plain)
  )
    return "a raw size of type";
  if (property === "font" && !lengthless(plain)) return "a raw size of type";
  if (
    /^border-(?:[a-z-]+-)?radius$/.test(property) &&
    !plain
      .split(/\s+/)
      .every((part) => /^(?:0|inherit|var\(--ct-corner-[\w-]+\))$/i.test(part))
  )
    return "a raw corner";
  return undefined;
}

/** `files` maps the name of each style file to its text. */
export function checkWindowStyles(files, exceptions = EXCEPTIONS) {
  const errors = [];
  const values = new Set(
    declarations(files[VALUES] ?? "").map(({ property }) => property),
  );
  const unused = new Set(exceptions);
  for (const [name, css] of Object.entries(files)) {
    const all = declarations(css);
    const own = new Set(all.map(({ property }) => property));
    for (const entry of all) {
      const { selector, property, value, line } = entry;
      for (const [, used] of value.matchAll(/var\(\s*(--(?:ct|map)-[\w-]+)/gi))
        if (!values.has(used) && !own.has(used) && !SET_BY_CODE.has(used))
          errors.push(`${name}:${line}: ${used} is not defined`);
      if (name === VALUES) {
        // The system's colours are for forced colours; elsewhere they would
        // follow the computer and not the two tones.
        if (!entry.forced && systemColour(entry))
          errors.push(
            `${name}:${line}: a colour of the system outside forced colours: ${property}: ${value}`,
          );
        continue;
      }
      const why = fault(entry);
      if (!why) continue;
      const exception = exceptions.find(
        (known) =>
          known.file === name &&
          known.selector === selector &&
          known.value === `${property}: ${value}`,
      );
      if (exception) unused.delete(exception);
      else
        errors.push(
          `${name}:${line}: ${why}, take a name of ${VALUES}: ${property}: ${value}`,
        );
    }
  }
  for (const { file, value } of unused)
    errors.push(`${file}: the exception for "${value}" has no use any more`);
  return errors;
}

/** The style files of the plugin that the window's document links. */
export function windowStyleFiles(document) {
  return [
    ...document.matchAll(/<\?xml-stylesheet\s+href="([^":/]+\.css)"/g),
  ].map(([, name]) => name);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "../addon/content",
  );
  const read = (name) => readFileSync(path.join(folder, name), "utf8");
  const names = windowStyleFiles(read("citationCenter.xhtml"));
  if (!names.includes(VALUES)) {
    console.error(`citationCenter.xhtml does not load ${VALUES}`);
    process.exit(1);
  }
  const errors = checkWindowStyles(
    Object.fromEntries(names.map((name) => [name, read(name)])),
  );
  for (const error of errors) console.error(error);
  if (errors.length) process.exit(1);
  console.log(`Window styles: ${names.length} files take the named values.`);
}

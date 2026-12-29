// The plugin's name until 0.25.0 stands nowhere in what is built, installed or run: with a
// hyphen, an underscore, a space or nothing between its two words, in any case, in the text
// or the name of a file. The README, the documents, the changelog and the tests, which speak
// of the past, are left out.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import console from "node:console";
import process from "node:process";

const FOLDERS = ["src", "addon", "supabase", "scripts"];
const FORMER = /citation[-_ ]?tracker/i;

/** Every place with the name, as `file: line`, or the file alone for its own name. */
export function formerNames(root) {
  const found = [];
  for (const folder of FOLDERS)
    for (const entry of readdirSync(join(root, folder), {
      recursive: true,
      withFileTypes: true,
    })) {
      const path = join(entry.parentPath, entry.name);
      const name = relative(root, path).replaceAll("\\", "/");
      if (FORMER.test(entry.name)) found.push(name);
      if (!entry.isFile()) continue;
      for (const [index, line] of readFileSync(path, "utf8")
        .split("\n")
        .entries())
        if (FORMER.test(line)) found.push(`${name}: ${index + 1}`);
    }
  return found.sort();
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const found = formerNames(join(import.meta.dirname, ".."));
  if (found.length) {
    console.error(`The former name of the plugin:\n${found.join("\n")}`);
    process.exitCode = 1;
  } else console.log(`No former name in ${FOLDERS.join(", ")}.`);
}

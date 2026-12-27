import { look } from "./look";
import { STORE_FILES, type StoreEnvironment } from "./contract";
import {
  connect,
  validateDatabase,
  step,
  getMeta,
  type Connection,
} from "./database";
import { newLog, pathOf } from "./changeLog";

export async function aside(
  env: StoreEnvironment,
  paths: string[],
): Promise<void> {
  const present = new Set<string>();
  for (const path of paths) if (await look(path)) present.add(path);
  const dir = pathOf(env, "aside");
  await IOUtils.makeDirectory(dir, { ignoreExisting: true });
  const batch = await IOUtils.createUniqueDirectory(dir, "preserved");
  const copied = new Set<string>();
  const destination = (path: string) =>
    PathUtils.join(batch, PathUtils.filename(path));
  for (const path of paths) {
    if (!present.has(path)) continue;
    // Keep a complete pair on at least one side of the database move.
    for (const suffix of ["-wal", "-journal"]) {
      const side = path + suffix;
      if (!present.has(side)) continue;
      try {
        await IOUtils.copy(side, destination(side));
        copied.add(side);
      } catch {
        await IOUtils.remove(destination(side), { ignoreAbsent: true });
      }
    }
    await IOUtils.move(path, destination(path), {
      noOverwrite: !copied.has(path),
    });
  }
}

export const companions = (path: string) => [
  path,
  path + "-wal",
  path + "-shm",
  path + "-journal",
];

export async function removeScratch(path: string): Promise<void> {
  for (const file of companions(path))
    await IOUtils.remove(file, { ignoreAbsent: true }).catch(() => {});
}

const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const sqliteTemporary = `(?:examine|rebuild)-${uuid}\\.sqlite|previous\\.sqlite\\.${uuid}\\.tmp`;
const temporaryDatabase = new RegExp(`^(?:${sqliteTemporary})$`);
const temporaryOther = new RegExp(
  `^(?:${sqliteTemporary})\\.flushed$|^changes\\.log\\.${uuid}\\.new$`,
);
const temporaryCopy = new RegExp(`^previous\\.sqlite\\.${uuid}\\.tmp$`);

/** Only complete names created by this store are eligible for cleanup. */
export async function tidy(env: StoreEnvironment): Promise<void> {
  const paths = await IOUtils.getChildren(env.directory).catch(() => []);
  const bases = new Set(
    paths.map((path) => {
      const name = PathUtils.filename(path);
      const base = name.replace(/-(?:wal|shm|journal)$/, "");
      return temporaryDatabase.test(base) ? base : name;
    }),
  );
  for (const name of bases) {
    const path = PathUtils.join(env.directory, name);
    if (temporaryCopy.test(name))
      await aside(env, companions(path)).catch(() => {});
    else if (temporaryDatabase.test(name)) await removeScratch(path);
    else if (temporaryOther.test(name))
      await IOUtils.remove(path, { ignoreAbsent: true }).catch(() => {});
  }
}
/** Flush a closed SQLite snapshot using bounded IOUtils writes. The final
 * nonempty write flushes the entire file before its replacement is placed.
 */
export async function flushSQLite(path: string): Promise<void> {
  const target = path + ".flushed";
  const stat = await look(path);
  if (!stat) throw new Error("SQLite snapshot disappeared");
  const size = stat.size!;
  if (!size) throw new Error("Empty SQLite snapshot");
  try {
    for (let offset = 0; offset < size;) {
      const bytes = await IOUtils.read(path, {
        offset,
        maxBytes: Math.min(1024 * 1024, size - offset),
      });
      if (!bytes.length) throw new Error("Incomplete SQLite snapshot");
      const first = offset === 0;
      offset += bytes.length;
      await IOUtils.write(target, bytes, {
        mode: first ? "create" : "append",
        flush: offset === size,
      });
    }
    await IOUtils.move(target, path);
  } finally {
    await IOUtils.remove(target, { ignoreAbsent: true }).catch(() => {});
  }
}

export async function renewCopy(
  db: Connection,
  env: StoreEnvironment,
  opening?: { preserveCopy: boolean; preserveLog: boolean },
): Promise<void> {
  await step(env, "before-copy");
  const target = pathOf(env, "copy");
  const temp = PathUtils.join(
    env.directory,
    STORE_FILES.copy + "." + env.randomId() + ".tmp",
  );
  try {
    // VACUUM INTO builds an independent SQLite snapshot via SQLite itself.
    // An explicit file flush precedes placement, including on SQLite versions
    // that do not sync the output of VACUUM INTO themselves.
    await db.execute("VACUUM INTO ?", [temp]);
    const copy = await connect(temp);
    try {
      await validateDatabase(copy);
    } finally {
      await copy.close();
    }
    await flushSQLite(temp);
    await step(env, "before-copy-placed");
    let preserve = opening?.preserveCopy;
    for (const file of companions(target)) {
      const found = await look(file);
      if (file !== target && found) preserve = true;
    }
    if (preserve) await aside(env, companions(target));
    await IOUtils.move(temp, target);
    await step(env, "before-new-log");
    if (opening?.preserveLog) await aside(env, [pathOf(env, "log")]);
    await newLog(
      env,
      (await getMeta(db, "store"))!,
      Number(await getMeta(db, "counter")),
    );
  } finally {
    await removeScratch(temp);
  }
}

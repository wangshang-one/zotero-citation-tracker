import { claimKey } from "./claimKey";
import { look } from "./look";
import type { RuntimeEnvironment } from "./runtimeContract";
import { storeClaimed } from "./startupGate";
import { useProfileFolder } from "../trackerStoreAccess";

export { profileFolderInUse } from "../trackerStoreAccess";

export function formerFolders(directory: string, marker: string) {
  const name = "citation-tracker";
  return {
    store: PathUtils.join(PathUtils.parent(directory)!, name),
    profile: PathUtils.join(PathUtils.profileDir, name),
    device: PathUtils.join(
      PathUtils.parent(PathUtils.parent(marker)!)!,
      "Citation Tracker",
    ),
  };
}

async function chooseName(
  old: string,
  now: string,
  /** The file that tells which of two folders counts, for all but the store. */
  marker?: string[],
): Promise<string> {
  const before = await look(old);
  const after = await look(now);
  if (!before) return now;
  if (after) {
    if (!marker) throw new Error("Two tracker stores: " + old + " and " + now);
    const previous = await look(PathUtils.join(old, ...marker));
    const current = await look(PathUtils.join(now, ...marker));
    return previous && !current ? old : now;
  }
  const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  file.initWithPath(old);
  // No wait between the question and the single native rename. IOUtils.move
  // may fall back to moving the contents one file at a time on Windows.
  if (!marker && storeClaimed(claimKey(old))) return old;
  try {
    file.renameTo(null as never, PathUtils.filename(now));
  } catch {
    // A refused rename is fine if the folder is still there.
  }
  const left = await look(old);
  const arrived = await look(now);
  if (!!left === !!arrived)
    throw new Error(
      "Cannot determine the folder in use: " + old + " and " + now,
    );
  return left ? old : now;
}

export async function settleNames(
  env: RuntimeEnvironment,
  stopping: () => boolean,
): Promise<void> {
  const { former, store, firstStart } = env;
  const root = PathUtils.parent(firstStart.oldFolder)!;
  useProfileFolder(root);
  if (!former) return;
  await firstStart.step?.("before-names");
  if (stopping()) return;
  const together = claimKey(root) === claimKey(store.directory);
  store.directory = await chooseName(former.store, store.directory);
  if (
    store.directory === former.store &&
    storeClaimed(claimKey(former.store))
  ) {
    useProfileFolder(former.profile);
    store.deviceMarker = PathUtils.join(
      former.device,
      PathUtils.filename(store.deviceMarker),
    );
    return;
  }
  await firstStart.step?.("store-named");
  if (stopping()) return;
  const receipt = [
    PathUtils.filename(firstStart.oldFolder),
    PathUtils.filename(firstStart.receipt),
  ];
  const profile = together
    ? store.directory
    : await chooseName(former.profile, root, receipt);
  useProfileFolder(profile);
  firstStart.oldFolder = PathUtils.join(profile, receipt[0]);
  firstStart.receipt = PathUtils.join(profile, ...receipt);
  await firstStart.step?.("profile-named");
  if (stopping()) return;
  const marker = PathUtils.filename(store.deviceMarker);
  const device = await chooseName(
    former.device,
    PathUtils.parent(store.deviceMarker)!,
    [marker],
  );
  store.deviceMarker = PathUtils.join(device, marker);
  await firstStart.step?.("names-settled");
}

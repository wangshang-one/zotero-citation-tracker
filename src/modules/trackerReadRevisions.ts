// Passive counters: producers advance them; MCP never starts a business refresh.
let cacheRevision = 0;
let cacheWrites = 0;
export function trackerCacheRevision(): number {
  return cacheRevision;
}
export function trackerCacheWriteInProgress(): boolean {
  return cacheWrites > 0;
}
export function beginTrackerCacheWrite(): () => void {
  cacheRevision++;
  cacheWrites++;
  let live = true;
  return () => {
    if (live) {
      live = false;
      cacheWrites--;
      cacheRevision++;
    }
  };
}

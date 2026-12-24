const listeners = new Set<() => void>();

export function notifyLocalSyncStateChanged(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      Zotero.logError(error as Error);
    }
  }
}

export function subscribeLocalSyncStateChanges(
  listener: () => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

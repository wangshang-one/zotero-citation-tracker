export class SyncOperationCancelledError extends Error {
  constructor() {
    super("The Zotero Craft sync operation was cancelled.");
    this.name = "SyncOperationCancelledError";
  }
}

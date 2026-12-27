export class SyncOperationCancelledError extends Error {
  constructor() {
    super("The Citation Tracker sync operation was cancelled.");
    this.name = "SyncOperationCancelledError";
  }
}

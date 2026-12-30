import { LABEL_LENGTH, PaperInputError } from "./contract";
import type { CreatePaperKeys } from "./serviceContract";
import { sha256Hex } from "../syncHash";

/** The keys of the clients (`doc/design/PAPER_DATA_DESIGN.md`, decision 22). */
export const createPaperKeys: CreatePaperKeys = (storage) => {
  const read = () => understood(storage);
  const write = (clients: Map<string, string>) =>
    storage.write(JSON.stringify([...clients]));

  return {
    clients: () => [...read().keys()],
    async create(client) {
      if (typeof client !== "string" || !client || client.length > LABEL_LENGTH)
        throw new PaperInputError("Not a name for a client");
      const clients = read();
      if (clients.has(client))
        throw new PaperInputError("A client of this name has a key");
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const key = btoa(String.fromCharCode(...bytes))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replace(/=+$/, "");
      write(clients.set(client, sha256Hex(key)));
      return key;
    },
    revoke(client) {
      const clients = read();
      if (clients.delete(client)) write(clients);
    },
    clientOf(key) {
      const digest = sha256Hex(key);
      for (const [client, held] of read()) if (held === digest) return client;
      return null;
    },
  };
};

/** Name and SHA-256 of each client; whatever is not exactly that gives nobody access. */
function understood(storage: { read(): string }): Map<string, string> {
  try {
    const stored: unknown = JSON.parse(storage.read());
    if (
      Array.isArray(stored) &&
      stored.every(
        (pair) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          typeof pair[0] === "string" &&
          typeof pair[1] === "string" &&
          /^[0-9a-f]{64}$/.test(pair[1]),
      )
    )
      return new Map(stored as [string, string][]);
  } catch {
    // Nothing is stored yet, or it is damaged.
  }
  return new Map();
}

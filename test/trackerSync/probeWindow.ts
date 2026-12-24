/**
 * The window of `npm run measure:hosted`: the test's own window, which nobody else looks
 * at. It asks for the project and shows how far the measurement is. By hand, because it
 * belongs to no part of Zotero.
 */
import { SupabaseSyncError } from "../../src/modules/supabaseSyncTypes";
import type { Project } from "./probe";

/** The window in which the tests run. */
export const testWindow = globalThis as unknown as Window & typeof globalThis;
const { document } = testWindow;

/** What must not happen while it runs. */
export const KEEP =
  "Leave this window and Zotero's main window open, and do not minimise them. " +
  "The computer must not sleep. Closing this window ends the measurement.";

const FIELDS: [name: keyof Project, label: string, type: string][] = [
  ["url", "Project address (https://...supabase.co)", "text"],
  ["key", "Publishable key (sb_publishable_...)", "text"],
  ["email", "E-mail of the user", "text"],
  ["password", "Password of the user", "password"],
];

/** Why the measurement does not begin. */
export function refusalOf(error: unknown): string {
  if (!(error instanceof SupabaseSyncError)) return "Something else failed.";
  switch (error.kind) {
    case "configuration":
      return error.databaseCode
        ? "This project does not have the pasted SQL, so nothing is measured here. Is it the new project?"
        : "The address or the key is not that of a Supabase project.";
    case "authentication":
    case "authorization":
      return "Supabase refuses the e-mail, the password or the key.";
    case "network":
      return "The project does not answer. Is the address right?";
    default:
      return "The project answers with an error. Try again in a minute.";
  }
}

export class ProbeWindow {
  private readonly root = document.createElement("div");
  private readonly line = document.createElement("p");
  private readonly inputs = new Map<keyof Project, HTMLInputElement>();
  private readonly start = document.createElement("button");

  constructor() {
    const title = document.createElement("h2");
    title.textContent = "Measurement on a new Supabase project";
    this.root.append(title, this.line);
    this.root.style.cssText = "padding: 1em; white-space: pre-line";
    document.body!.prepend(this.root);
  }

  show(text: string): void {
    this.line.textContent = text;
  }

  /** Resolves with what `begin` gives for the fields. Until it does, the user can
   * correct them. */
  ask<T>(begin: (project: Project) => Promise<T>): Promise<T> {
    const form = document.createElement("form");
    for (const [name, label, type] of FIELDS) {
      const input = document.createElement("input");
      Object.assign(input, { type, size: 60, required: true });
      input.autocomplete = "off";
      const row = document.createElement("p");
      row.append(label, document.createElement("br"), input);
      this.inputs.set(name, input);
      form.append(row);
    }
    this.start.textContent = "Start";
    form.append(this.start);
    this.root.append(form);
    this.show(`Fill in the four fields. Nothing of them is stored.\n\n${KEEP}`);
    return new Promise((resolve) => {
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (this.start.disabled) return;
        this.start.disabled = true;
        this.show("Signing in ...");
        void begin(this.typed())
          .then((value) => {
            form.remove();
            this.show(`It runs.\n\n${KEEP}`);
            resolve(value);
          })
          .catch((error: unknown) => {
            this.start.disabled = false;
            this.show(refusalOf(error));
          });
      });
    });
  }

  private typed(): Project {
    const value = (name: keyof Project) => this.inputs.get(name)!.value;
    // The dashboard shows the address with a path in some places.
    const url = /^https:\/\/[^/]+/.exec(value("url").trim())?.[0];
    return {
      url: url ?? value("url"),
      key: value("key").trim(),
      email: value("email").trim(),
      password: value("password"),
    };
  }

  /** In place of the user's hands. */
  fill(project: Project): void {
    for (const [name, input] of this.inputs) input.value = project[name];
    this.start.click();
  }

  get text(): string {
    return this.line.textContent ?? "";
  }

  get waiting(): boolean {
    return this.start.isConnected && !this.start.disabled;
  }

  remove(): void {
    this.root.remove();
  }
}

import type { FluentMessageId } from "../../typings/i10n";
import { getString } from "../utils/locale";
import { openSettings, SYNC_SETTINGS } from "./settingsPane";
import { htmlElement } from "./windowDom";

/** What the rail says of the synchronization, one word each. `unsynced` is also
 * what stands while nothing is known: it promises nothing. */
export const RAIL_SYNC_STATES = [
  "synced",
  "syncing",
  "attention",
  "unsynced",
  "manual",
  "off",
] as const;
export type RailSyncState = (typeof RAIL_SYNC_STATES)[number];
export type CenterPart = "citations" | "data";
const rails = new WeakMap<Element, CenterRail>();

export function centerRailIn(document: Document): CenterRail | undefined {
  const element = document.getElementById("citation-center-rail");
  return element ? rails.get(element) : undefined;
}

const syncText = (state: RailSyncState) =>
  `center-rail-sync-${state}` as FluentMessageId;

/**
 * The rail at the leading edge of the window (doc/design/MAIN_WINDOW_DESIGN.md,
 * rule 7): the parts of the program at its top, the state of the
 * synchronization and the settings at its foot.
 */
export class CenterRail {
  readonly element: HTMLElement;
  private readonly sync: HTMLButtonElement;
  private readonly citations: HTMLButtonElement;
  private readonly data: HTMLButtonElement;
  private readonly hint: HTMLElement;
  private readonly choices = new Set<(part: CenterPart) => void>();

  constructor(private readonly document: Document) {
    this.element = this.html("nav", "cc-rail");
    this.element.id = "citation-center-rail";
    this.element.setAttribute("aria-label", getString("center-rail-label"));

    rails.set(this.element, this);
    const citations = (this.citations = this.entry("citations", [
      getString("center-rail-citations"),
    ]));
    citations.setAttribute("aria-current", "page");

    // Not `disabled`: the keys reach it and a screen reader reads its hint.
    const data = (this.data = this.entry("data", [
      getString("center-rail-data"),
    ]));
    const hint = (this.hint = this.html("div", "cc-rail-hint"));
    hint.id = "citation-center-rail-data-hint";
    hint.setAttribute("role", "tooltip");
    hint.textContent = getString("center-rail-data-later");
    this.allowData(false);
    citations.addEventListener("click", () => this.select("citations"));
    data.addEventListener("click", () => this.select("data"));
    const later = this.html("div");
    later.append(data, hint);

    // Every word has the one place, so that no state changes the width.
    this.sync = this.entry(
      "sync",
      RAIL_SYNC_STATES.map((state) => getString(syncText(state))),
    );
    const words = this.sync.querySelectorAll(".cc-words > *");
    for (const [index, state] of RAIL_SYNC_STATES.entries())
      words[index]!.setAttribute("data-word", state);
    this.sync.addEventListener("click", () => openSettings(SYNC_SETTINGS));

    const settings = this.entry("settings", [
      getString("center-rail-settings"),
    ]);
    settings.addEventListener("click", () => openSettings());

    const foot = this.html("div", "cc-rail-foot");
    foot.append(this.sync, settings);
    this.element.append(citations, later, foot);
    this.showSync("unsynced");
  }

  choose(listener: (part: CenterPart) => void): () => void {
    this.choices.add(listener);
    return () => {
      this.choices.delete(listener);
    };
  }

  allowData(on: boolean): void {
    this.hint.hidden = on;
    if (on) {
      this.data.removeAttribute("aria-disabled");
      this.data.removeAttribute("aria-describedby");
    } else {
      this.data.setAttribute("aria-disabled", "true");
      this.data.setAttribute("aria-describedby", this.hint.id);
      if (this.data.hasAttribute("aria-current")) this.select("citations");
    }
  }

  select(part: CenterPart): void {
    if (part === "data" && this.data.getAttribute("aria-disabled") === "true")
      return;
    const [current, other] =
      part === "data"
        ? [this.data, this.citations]
        : [this.citations, this.data];
    other.removeAttribute("aria-current");
    current.setAttribute("aria-current", "page");
    for (const listener of this.choices) listener(part);
  }

  showSync(state: RailSyncState): void {
    if (this.sync.getAttribute("data-sync") === state) return;
    this.sync.setAttribute("data-sync", state);
    this.sync.setAttribute(
      "aria-label",
      getString("center-rail-sync-label", {
        args: { state: getString(syncText(state)) },
      }),
    );
    this.sync.title = getString(syncText(state), "title");
  }

  private entry(name: string, words: string[]): HTMLButtonElement {
    const button = htmlElement(this.document, "button");
    button.type = "button";
    button.id = `citation-center-rail-${name}`;
    button.className = "cc-rail-entry";
    const sign = this.html("span", "cc-rail-sign");
    const label = this.html("span", "cc-words");
    for (const word of words) {
      const text = this.html("span");
      text.textContent = word;
      label.append(text);
    }
    button.append(sign, label);
    return button;
  }

  private html(tag: "nav" | "div" | "span", className?: string): HTMLElement {
    const element = htmlElement(this.document, tag);
    if (className) element.className = className;
    return element;
  }
}

/**
 * Paper Info: the card of the open work, over the content below its button
 * (doc/design/MAIN_WINDOW_DESIGN.md, "Paper Info"). It is the card that the
 * star of a Map has (workCard.ts), so that both say the same.
 */
import { getString, shownTime } from "../utils/locale";
import { runAsyncUiAction } from "./asyncUiAction";
import type { LocalCitationLibraryIndex } from "./citationLibrary";
import {
  zoteroNavigationDestinationsForItems,
  zoteroNavigationDestinationsForMatches,
  type ZoteroNavigationDestination,
} from "./citationNavigation";
import type { PaperMonitored } from "./effectiveMonitoring";
import { itemPublishedLine, workPublishedLine } from "./citationCenterView";
import { referenceWorkDoi } from "./referenceCenterModel";
import type { RelationshipWork } from "./relationshipData";
import { htmlElement } from "./windowDom";
import {
  fillWorkCard,
  focusWorkCard,
  workCardElement,
  workCardParts,
  workCardPlace,
  type WorkCardContent,
} from "./workCard";

/** The lines on the monitoring of a paper; none without a recorded check. The
 * last check is the last one that succeeded. */
export function monitoringDates(
  status: { initializedAt: string; lastCheckedAt: string } | undefined,
): string[] {
  if (!status?.initializedAt || !status.lastCheckedAt) return [];
  const time = (date: string) => ({ args: { time: shownTime(date) } });
  return [
    getString("result-baseline-established-at", time(status.initializedAt)),
    getString("result-last-successful-check-at", time(status.lastCheckedAt)),
  ];
}

/** As many names as the work has, its own creators first: the authors of an
 * article, not its editors. */
function itemAuthors(item: Zotero.Item): string[] {
  const creators = item.getCreators();
  const primary = Zotero.CreatorTypes.getPrimaryIDForType(item.itemTypeID);
  const authors = creators.filter((c) => c.creatorTypeID === primary);
  return (authors.length ? authors : creators)
    .map(({ firstName, lastName }) =>
      [firstName, lastName].filter(Boolean).join(" "),
    )
    .filter(Boolean);
}

/** The card of the open work where no Map has drawn it: what Zotero knows of
 * its item, and what a list has read of the work. */
export function listedWorkCard(paper: {
  title: string;
  item?: Zotero.Item;
  /** The work as OpenAlex has it, where a list has read it. */
  work?: RelationshipWork;
  doi: string;
  openAlexId: string;
  published: string;
  citedBy?: number;
  monitored: PaperMonitored;
  dates: readonly string[];
  /** Which items hold a work; none while they are searched. */
  index?: LocalCitationLibraryIndex;
  feedback(): Element | null;
  /** How the work is added to a library, where that is possible. */
  add?: WorkCardContent["add"];
}): WorkCardContent {
  const { item, work, index } = paper;
  const doi = item ? paper.doi : referenceWorkDoi(work) || paper.doi;
  const matches = !item && doi ? index?.get(doi) : undefined;
  const locations = (): ZoteroNavigationDestination[] => {
    if (!item)
      return matches?.length
        ? zoteroNavigationDestinationsForMatches(matches)
        : [];
    const current = Zotero.Items.getByLibraryAndKey(item.libraryID, item.key);
    return current && !current.deleted && current.id === item.id
      ? zoteroNavigationDestinationsForItems([current], current.libraryID)
      : [];
  };
  const destinations = locations();
  const published =
    (item && itemPublishedLine(item)) ||
    (work && workPublishedLine(work)) ||
    paper.published;
  const year = /\d{4}/.exec(published)?.[0];
  const citedBy = work?.citedByCount ?? paper.citedBy;
  return {
    title:
      work && !item && !work.title && paper.title === work.id
        ? ""
        : paper.title,
    authors: item ? itemAuthors(item) : (work?.authors ?? []),
    published,
    doi,
    figures: [
      ...(typeof citedBy === "number"
        ? [
            {
              value: citedBy.toLocaleString(Zotero.locale),
              label: getString("map-figure-cited-by"),
            },
          ]
        : []),
      ...(year
        ? [{ value: year, label: getString("map-figure-published") }]
        : []),
    ],
    states:
      paper.monitored === "unknown"
        ? [{ kind: "unknown", text: getString("unread-state-unavailable") }]
        : paper.monitored
          ? [{ kind: "monitored", text: getString("map-node-monitored") }]
          : [],
    membership: destinations.length
      ? "local"
      : work && !item && !doi
        ? "none"
        : item || (index && doi)
          ? "absent"
          : "unknown",
    destinations,
    locations,
    feedback: paper.feedback,
    add: paper.add,
    url: work?.landingPageUrl || (doi ? `https://doi.org/${doi}` : ""),
    openAlexId: /W\d+$/.exec(work?.id || paper.openAlexId)?.[0] ?? "",
    monitoring: paper.dates,
  };
}

export interface PaperInfoCardHost {
  readonly document: Document;
  /** What the card lies over. */
  readonly pane: HTMLElement;
  /** The first row, with the button. */
  readonly toolbar: HTMLElement;
  readonly button: HTMLButtonElement;
  readonly closed: boolean;
  /** What names the open work; nothing without one. */
  work(): string | undefined;
  /** What the card says of the open work; asked for while it is open. */
  content(): WorkCardContent;
  /** The card is about to open: another card closes. */
  opening(): void;
  report(error: unknown): void;
}

export class PaperInfoCard {
  readonly element: HTMLElement;
  private readonly placed: HTMLElement;
  /** The work of the open card, and what the card says of it. */
  private open?: { key: string; said: string };
  private readonly observer?: ResizeObserver;

  constructor(private readonly host: PaperInfoCardHost) {
    const { document, button } = host;
    this.element = workCardElement(document);
    this.element.id = "citation-center-paper-info";
    this.placed = workCardPlace(this.element);
    this.placed.classList.add("cc-paper-info");
    host.toolbar.after(this.placed);
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", this.element.id);
    button.addEventListener("click", this.press);
    document.addEventListener("keydown", this.escape);
    document.addEventListener("pointerdown", this.pressOutside, true);
    this.element.addEventListener("focusout", this.focusLeaves);
    const Observer = (
      document.defaultView as unknown as {
        ResizeObserver?: typeof ResizeObserver;
      }
    ).ResizeObserver;
    if (Observer) {
      this.observer = new Observer(() => this.place());
      this.observer.observe(host.toolbar);
      this.observer.observe(host.pane);
    }
  }

  get isOpen(): boolean {
    return Boolean(this.open);
  }

  /** Brings the button and an open card up to the present state. */
  update(): void {
    if (this.host.closed) return;
    const work = this.host.work();
    this.host.button.disabled = !work;
    if (!this.open) return;
    if (work !== this.open.key) this.close();
    else this.fill();
  }

  /** Closes the card; the focus goes back to the button only if asked. */
  close(focusButton = false): void {
    if (!this.open) return;
    this.open = undefined;
    this.host.button.setAttribute("aria-expanded", "false");
    if (focusButton) this.host.button.focus({ preventScroll: true });
    this.element.hidden = true;
    this.element.replaceChildren();
  }

  dispose(): void {
    const { document, button } = this.host;
    this.observer?.disconnect();
    button.removeEventListener("click", this.press);
    document.removeEventListener("keydown", this.escape);
    document.removeEventListener("pointerdown", this.pressOutside, true);
  }

  private readonly press = (event: Event): void => {
    if (this.open) {
      this.close(true);
      return;
    }
    const key = this.host.closed ? undefined : this.host.work();
    if (!key) return;
    this.host.opening();
    this.open = { key, said: "" };
    this.host.button.setAttribute("aria-expanded", "true");
    this.element.hidden = false;
    this.fill();
    this.element.scrollTop = 0;
    this.place();
    // A press of a key has no count of clicks.
    if ((event as MouseEvent).detail === 0) focusWorkCard(this.element, true);
  };

  private fill(): void {
    const card = this.host.content();
    const elements = (list: readonly HTMLElement[] = []) =>
      list.map(({ outerHTML }) => outerHTML);
    const said = JSON.stringify([
      card,
      elements(card.notes),
      elements(card.rows),
    ]);
    if (!this.open || this.open.said === said) return;
    this.open.said = said;
    const { document } = this.host;
    fillWorkCard(
      this.element,
      card.title,
      workCardParts(
        document,
        card,
        (label, action) => {
          const button = htmlElement(document, "button", label);
          button.type = "button";
          button.addEventListener("click", () => {
            void runAsyncUiAction(
              async () => {
                if (!this.host.closed) await action();
              },
              (error) => this.host.report(error),
            );
          });
          return button;
        },
        () => this.close(true),
      ),
    );
  }

  /** Below its button, wherever that stands in a toolbar of several lines. */
  private place(): void {
    if (!this.open) return;
    const { bottom } = this.host.button.getBoundingClientRect();
    const { top } = this.host.pane.getBoundingClientRect();
    this.placed.style.setProperty("--cc-info-top", `${bottom - top}px`);
  }

  private readonly escape = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || event.defaultPrevented || !this.open) return;
    event.preventDefault();
    this.close(true);
  };

  /** A press on something else closes the card, and does what it does. */
  private readonly pressOutside = (event: Event): void =>
    this.leave(event.target as Element | null);

  /** Without a target the window has lost the focus, not the card. */
  private readonly focusLeaves = (event: FocusEvent): void =>
    this.leave(event.relatedTarget as Element | null);

  private leave(target: Element | null): void {
    if (
      target &&
      !this.element.contains(target) &&
      !this.host.button.contains(target) &&
      // The chooser of the places is a menu of the card.
      !target.closest?.("popupset, menupopup")
    )
      this.close();
  }
}

/**
 * The card of a work, one build for its two places: over the Map, where every
 * work has it, and below Paper Info for the open work
 * (doc/design/MAIN_WINDOW_DESIGN.md, "Paper Info"). A line without content is
 * left out; the buttons of the row Open always stand, so that they keep their
 * places.
 */
import type { FluentMessageId } from "../../typings/i10n";
import { getString } from "../utils/locale";
import type { ZoteroNavigationDestination } from "./citationNavigation";
import { showPaperLocation } from "./citationCenterView";
import { normalizePublicHttpUrl } from "./externalUrl";
import { renderTitle, titleText } from "./richTitle";
import { htmlElement } from "./windowDom";

/** The card names this many places of a work; the chooser has all of them. */
const CARD_PLACES = 3;
/** As many authors a line of details names. */
const NAMED_AUTHORS = 6;

/** Marks what has the focus, so that it is found in a card filled anew. */
const FOCUS = "data-map-focus-action";

export function authorsLine(
  names: readonly string[],
  separator = " | ",
): string {
  return (
    names.slice(0, NAMED_AUTHORS).join(separator) +
    (names.length > NAMED_AUTHORS ? " et al." : "")
  );
}

export interface WorkCardContent {
  /** With Zotero's markup. */
  readonly title: string;
  readonly authors: readonly string[];
  /** "date · venue" */
  readonly published: string;
  readonly doi: string;
  /** In a Map of both relations: its relation to the star. */
  readonly relation?: string;
  readonly figures: readonly { value: string; label: string }[];
  /** What a Map has to say of the work: hidden, or what it was reached by. */
  readonly notes?: readonly HTMLElement[];
  readonly states: readonly {
    kind: "monitored" | "unread" | "unknown";
    text: string;
  }[];
  /** Only the identity of the work is known. */
  readonly unresolved?: boolean;
  readonly membership: "local" | "absent" | "unknown";
  readonly destinations: readonly ZoteroNavigationDestination[];
  /** The places as they are when the button is pressed. */
  locations(): readonly ZoteroNavigationDestination[];
  /** Where a failure to show a place is told. */
  feedback(): Element | null;
  readonly url: string;
  readonly openAlexId: string;
  /** The dates of a monitored work. */
  readonly monitoring: readonly string[];
  /** Rows that only a Map has. */
  readonly rows?: readonly HTMLElement[];
}

/** A button whose errors go to the window that shows the card. */
export type WorkCardButton = (
  label: string,
  action: () => unknown,
) => HTMLButtonElement;

/** A row of the card: a label, level with the first line of what stands beside
 * it. */
export function workCardRow(
  document: Document,
  name: "location" | "links" | "monitoring" | "position" | "read",
  label: FluentMessageId,
  ...content: HTMLElement[]
): HTMLElement {
  const row = htmlElement(document, "div");
  row.className = "map-card-row";
  row.dataset.mapActionRow = name;
  row.setAttribute("role", "group");
  const caption = htmlElement(document, "span", getString(label));
  caption.className = "map-card-label";
  caption.dataset.mapRowLabel = "true";
  caption.id = `citation-center-map-card-${name}`;
  row.setAttribute("aria-labelledby", caption.id);
  row.append(caption);
  if (content.length) {
    const cell = htmlElement(document, "div");
    cell.className = "map-card-content";
    cell.append(...content);
    row.append(cell);
  }
  return row;
}

/** What the card shows of a work, from its ✕ to its last row. */
export function workCardParts(
  document: Document,
  content: WorkCardContent,
  button: WorkCardButton,
  close: () => void,
): HTMLElement[] {
  const line = (
    text: string,
    className: string,
    tag: "div" | "p" = "div",
  ): HTMLElement => {
    const element: HTMLElement = htmlElement(document, tag, text);
    if (className) element.className = className;
    return element;
  };
  const cross = button("✕", close);
  cross.setAttribute(FOCUS, "close");
  cross.classList.add("map-panel-close");
  cross.setAttribute("aria-label", getString("map-close-detail"));

  const heading = line("", "cc-detail-heading");
  const title = htmlElement(document, "h2");
  title.className = "cc-detail-title";
  renderTitle(title, content.title);
  heading.append(
    title,
    ...[
      authorsLine(content.authors),
      content.published,
      content.doi && `DOI: ${content.doi}`,
      content.relation ?? "",
    ]
      .filter(Boolean)
      .map((text) => line(text, "cc-detail-sub")),
  );
  const parts = [cross, heading];

  if (content.figures.length) {
    const figures = line("", "map-figures");
    figures.dataset.mapFigures = "true";
    for (const { value, label } of content.figures) {
      const cell = line("", "map-figure");
      const number = htmlElement(document, "strong", value);
      number.className = "map-figure-value";
      const caption = htmlElement(document, "span", label);
      caption.className = "map-figure-label";
      cell.append(number, caption);
      figures.append(cell);
    }
    parts.push(figures);
  }
  parts.push(...(content.notes ?? []));
  if (content.states.length) {
    const status = line("", "map-card-states");
    for (const { kind, text } of content.states) {
      const state = htmlElement(document, "span", text);
      state.dataset.mapState = kind;
      status.append(state);
    }
    parts.push(status);
  }
  if (content.unresolved)
    parts.push(line(getString("reference-center-metadata-pending"), "", "p"));

  const { destinations, membership } = content;
  const rows = line("", "map-card-rows");
  // Where the work is in the library or that it is not there, so that the
  // greyed Show in Library below has its reason (user decision 2026-12-26).
  const library = workCardRow(
    document,
    "location",
    "map-card-library",
    ...destinations
      .slice(0, CARD_PLACES)
      .map((destination) => destination.label)
      .concat(
        destinations.length > CARD_PLACES
          ? getString("map-card-more-locations", {
              args: { count: destinations.length - CARD_PLACES },
            })
          : [],
      )
      .map((text) => {
        const place = line(text, "");
        place.dataset.mapLocation = "true";
        return place;
      }),
  );
  library.dataset.referenceMembership = membership;
  if (!destinations.length)
    library.append(
      line(
        getString(`reference-center-filter-${membership}`),
        "map-card-content map-card-nowhere",
      ),
    );
  rows.append(library);

  /** A symbol of Zotero's own set, which says where it opens, and its name.
   * Without an action it is disabled. */
  const open = (
    key: string,
    label: string,
    symbol: "folder" | "open-link",
    action: false | (() => unknown),
  ) => {
    const element = button("", () => action && action());
    element.disabled = !action;
    element.setAttribute(FOCUS, key);
    const icon = htmlElement(document, "img");
    icon.className = "map-card-icon";
    icon.src = `chrome://zotero/skin/16/universal/${symbol}.svg`;
    icon.alt = "";
    element.append(icon, htmlElement(document, "span", label));
    return element;
  };
  // Always these three in this order: one without a target is disabled, so
  // that the others keep their places (user decision 2026-12-26).
  const location = open(
    "location",
    getString("citation-action-show-in-library"),
    "folder",
    destinations.length > 0 &&
      (() =>
        showPaperLocation(location, content.locations(), content.feedback())),
  );
  location.dataset.mapDetailAction = "location";
  if (destinations.length > 1) {
    location.setAttribute("aria-haspopup", "menu");
    const chooser = htmlElement(document, "span", "▾");
    chooser.className = "map-card-mark";
    chooser.setAttribute("aria-hidden", "true");
    location.append(chooser);
  }
  const url = normalizePublicHttpUrl(content.url);
  const { openAlexId } = content;
  rows.append(
    workCardRow(
      document,
      "links",
      "map-card-open",
      location,
      open(
        "official",
        getString("action-official-page"),
        "open-link",
        Boolean(url) && (() => Zotero.launchURL(url!)),
      ),
      open(
        "openalex",
        "OpenAlex",
        "open-link",
        Boolean(openAlexId) &&
          (() => Zotero.launchURL(`https://openalex.org/${openAlexId}`)),
      ),
    ),
  );
  if (content.monitoring.length)
    rows.append(
      workCardRow(
        document,
        "monitoring",
        "map-card-monitoring",
        ...content.monitoring.map((text) => line(text, "map-card-date")),
      ),
    );
  rows.append(...(content.rows ?? []));
  parts.push(rows);
  return parts;
}

/** The empty card: a dialog that takes the focus, but is not modal, because
 * the rest of the window stays within reach while it is open. */
export function workCardElement(document: Document): HTMLElement {
  const card = htmlElement(document, "section");
  card.className = "cc-work-card";
  card.setAttribute("role", "dialog");
  card.tabIndex = -1;
  card.hidden = true;
  return card;
}

/** Brings an open card up to date in its place: what had the focus in it has
 * it afterwards, and it stays scrolled where it was. */
export function fillWorkCard(
  card: HTMLElement,
  title: string,
  parts: readonly HTMLElement[],
): void {
  const document = card.ownerDocument!;
  const active = document.activeElement;
  const inside = document.hasFocus() && card.contains(active);
  const action = active?.getAttribute(FOCUS);
  const { scrollTop } = card;
  card.setAttribute("aria-label", titleText(title));
  card.replaceChildren(...parts);
  card.scrollTop = scrollTop;
  if (!inside) return;
  const next = action
    ? card.querySelector<HTMLButtonElement>(`[${FOCUS}="${action}"]`)
    : null;
  (next && !next.disabled ? next : card).focus({ preventScroll: true });
}

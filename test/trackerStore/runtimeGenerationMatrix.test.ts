import {
  registerLibraryViewUi,
  unregisterLibraryViewUi,
} from "../../src/modules/mainWindowUi";
import { type LibraryTab } from "../libraryTabs";
import { windowAddress } from "../../src/modules/windowAddress";
import { assert } from "chai";
import { config } from "../../package.json";
import { getString } from "../../src/utils/locale";
import { runAsyncUiAction } from "../../src/modules/asyncUiAction";
// Enter the Center/Map module cycle through the Center, as the app does.
import {
  showCitationCenter,
  disposeCitationCenter,
} from "../../src/modules/resultsDialog";
import { rebuildUnreadCitationActionIndex } from "../../src/modules/citationUnreadActions";
import {
  citationUiRefreshPlan,
  notifyCitationUiChanged,
  subscribeToCitationUiChanges,
} from "../../src/modules/citationUiInvalidation";
import { CenterSidebar } from "../../src/modules/centerSidebar";
import {
  getEffectiveMonitoredItems,
  getEffectiveMonitoringSnapshot,
} from "../../src/modules/effectiveMonitoring";
import {
  getMonitoringStateRevision,
  isPaperDirectlyMonitored,
} from "../../src/modules/monitoringState";
import {
  initializeCollectionTreeCitationBadges,
  refreshCollectionTreeCitationBadges,
  disposeCollectionTreeCitationBadges,
} from "../../src/modules/collectionTreeCitationBadges";
import * as access from "../../src/modules/trackerStoreAccess";
import {
  startTrackerRuntime,
  stopTrackerRuntime,
} from "../../src/modules/trackerStore/runtime";
import { startTrackerReadRuntime } from "../../src/modules/trackerReadRuntime";
import {
  createTrackerReadAPI,
  type TrackerReadAPI,
  type TrackerReadQuery,
} from "../../src/modules/trackerReadAPI";
import type { TrackerReadRow } from "../../src/modules/trackerReadFacade";
import { StoreTrackerReadSource } from "../../src/modules/trackerReadStore";
import { createZoteroAbortController } from "../../src/modules/zoteroRuntime";
import { pluginInstance } from "../pluginInstance";
import {
  citationStatusData,
  renderStatusCell,
} from "../../src/modules/trackingColumn";
import { MAP_FILTER_CHOICES } from "../../src/modules/citationCenterView";
import { RelationshipService } from "../../src/modules/relationshipService";
import { OpenAlexRelationshipReader } from "../../src/modules/openAlexRelationships";
import type {
  CitationView,
  ObjectPath,
  TrackerStore,
} from "../../src/modules/trackerStore/contract";
import type {
  TrackerRead,
  TrackerRuntime,
} from "../../src/modules/trackerStore/runtimeContract";
import {
  ACCOUNT,
  COLLECTION_A,
  HIGH_WRITER,
  JOURNAL,
  PAPER_A,
  PAPER_B,
  PREPRINT,
  check,
  pathOf,
  withConnection,
} from "../trackerStoreFixtures";
import {
  cleanupRuntime,
  deferred,
  emptyFixture,
  failCitationValue,
  fakeLibrary,
  a,
  b,
  fixture,
  mapCitationValue,
  publicationCases,
  type PublicationDrivers,
  running,
  stageSignedInLibraryMove,
  until,
  type Fixture,
  settledValue,
} from "./fixtures";
import { registerFixtureItemMenu, whenLatestMenuSettled } from "./menuFixture";
import { killedNow } from "./installation";
import { day, supported } from "./records";

const effectCases = publicationCases("matrix");

const detail = "center-detail";
const map = "map";
const menu = "latest-unread-menu";
const centerReads = [detail, map] as const;

// R1/R2 public boundary. These are observations of the actual view (DOM,
// native menu/column provider, or published read API), including hidden view
// validity. open must mount/use the real production consumer. A separate
// implementation of availability or of unread counts here would defeat T1-T3.
type Input =
  | "summary"
  | "summaries"
  | "collections"
  | "citations"
  | "library-index"
  | "selection";
type VisualValue =
  | number
  | string
  | readonly CardState[]
  | readonly string[]
  | readonly [string, boolean][]
  | undefined;
type Field = {
  id: string;
  inputs: readonly Input[];
  kind:
    | "count"
    | "cards"
    | "relations"
    | "unread-works"
    | "unread-work-count"
    | "latest-unread";
};
type CardState = Pick<CitationView, "work" | "versions"> & {
  marks: readonly string[];
  controls: readonly [string, boolean][];
  paint: readonly string[];
};
type IndependentFacts = {
  collectionTitle?: string;
  collectionBadges?: readonly {
    state: string | null | undefined;
    scope: string | null | undefined;
    title: string | null | undefined;
  }[];
  titles?: readonly string[];
  nodes?: readonly { id: string; x: number; y: number }[];
};
type ObservedField = {
  id: string;
  // All paint/callback evidence is retained, including unexpected text.
  marker: false | "unavailable" | "updating";
  actionsEnabled: boolean;
  paths: readonly ObjectPath[];
  value: VisualValue;
  extra?: readonly string[];
  independentMarks?: readonly string[];
  independentText?: readonly string[];
  qualificationPaint?: readonly (readonly string[])[];
  sharedQualificationPaint?: readonly (readonly string[])[];
  sharedText?: readonly string[];
  mapArtwork?: readonly MapGraphic[];
  mapArtworkExpected?: MapArtworkExpectation;
};
type Presentation = readonly ObservedField[];
interface MountedView {
  window?: Window;
  show(): void;
  hide(): void;
  select(path: ObjectPath): void | Promise<void>;
  refreshReadSource?(): void;
  filter(filter: string): void;
  shownFilter?(): string;
  latestEntry?(
    path: ObjectPath,
  ): { visible: boolean; enabled: boolean } | undefined;
  // Wait for the requested render. The item menu opens each selected
  // paper's entry on demand to collect its settled observation.
  settled(): Promise<void>;
  observe(): {
    fields: Presentation;
    independent: IndependentFacts | null;
  };
  dispose(): void;
  watchObsoletePublication?(expected: Presentation): {
    assertNone(): void;
    stop(): void;
  };
}
interface UnreadView {
  id: string;
  fields: readonly Field[];
  filters: readonly string[];
  open(options: {
    paper: ObjectPath;
    papers: readonly ObjectPath[];
  }): Promise<MountedView>;
}
interface GatewayBoundary {
  // Registry rows are also registered by their production view modules.
  unreadViews: readonly Omit<UnreadView, "open">[];
  // The production library membership rebuild, through the gateway.
  rebuildTrackerLibraryIndex(): Promise<void>;
  // Await existing asynchronous work for an already opened native view.
  whenUnreadViewSettled(
    window: Window | undefined,
    view: string,
  ): Promise<void>;
}
function boundary(): GatewayBoundary {
  const gateway = access as unknown as GatewayBoundary;
  assert.isArray(gateway.unreadViews, "production unread view registry");
  return gateway;
}

// Existing exported runtime methods keep their signatures. The gateway also
// admits every writing method of TrackerStore (even those without card changes).
type ReadOrLifecycle =
  | "paper"
  | "summaries"
  | "citations"
  | "unmarkedWorks"
  | "collections"
  | "records"
  | "account"
  | "cursor"
  | "outbox"
  | "page"
  | "summary"
  | "onCommitted"
  | "stopped"
  | "close";
const SAVED_DOI = "10.1000/saved.w2";
/** The automatic mark needs a work with a DOI; the three works have none. */
const giveSavedDoi = (g: Gateway) =>
  g.apply({
    works: [
      {
        id: "W2",
        facts: {
          value: {
            ...{ title: null, firstAuthor: null, publicationDate: null },
            ...{ sourceId: null, sourceName: null, doi: SAVED_DOI },
          },
          stamp: { sequence: 1, writer: HIGH_WRITER },
        },
      },
    ],
  });
type Writer = Exclude<keyof TrackerStore, ReadOrLifecycle>;
type Gateway = TrackerRuntime & Pick<TrackerStore, Writer>;
const writers = {
  write: (g: Gateway) =>
    g.write({ collections: [{ path: COLLECTION_A, monitored: true }] }),
  recordCheck: (g: Gateway, f: Fixture) =>
    g.recordCheck(check(f.files, PAPER_A, ["W1", "W2", "W3"])),
  mark: (g: Gateway) => g.mark({ paper: PAPER_B, work: "W2", read: true }),
  markSaved: async (g: Gateway) =>
    g.markSaved([{ work: "W2", doi: SAVED_DOI }]),
  apply: (g: Gateway) =>
    g.apply({
      relationships: [
        { paper: PAPER_A, work: "W3", firstSeen: day(3), alert: true },
      ],
      works: [
        {
          id: "W2",
          mark: { value: true, stamp: { sequence: 1000, writer: HIGH_WRITER } },
        },
      ],
    }),
  renewCopy: (g: Gateway) => g.renewCopy(),
  moveLibrary: (g: Gateway) =>
    g.moveLibrary({ from: "users/7", to: "users/8" }),
  recountUnread: (g: Gateway) => g.recountUnread(),
  setAccount: (g: Gateway) => g.setAccount(ACCOUNT),
  /** With a linked account, see `needsAccount`. */
  rejoin: (g: Gateway) => g.rejoin(),
  acknowledge: (g: Gateway, _f: Fixture, ids?: string[]) =>
    g.acknowledge(ids ?? []),
} satisfies Record<Writer, (g: Gateway, f: Fixture) => Promise<unknown>>;

const writerNames = Object.keys(writers) as Writer[];
const needsAccount = (name: Writer) =>
  name === "acknowledge" || name === "rejoin";
/** The one writer that changes nothing the user sees keeps the generation. */
const invalidates = (name: Writer) => name !== "acknowledge";
const expectedViews = [
  "column",
  "collection-badges",
  "center-sidebar",
  "center-detail",
  "center-filter",
  "map",
  "latest-unread-menu",
  "read-api",
];

// The fixture, rather than the mounted consumer, defines the paper scope and
// the fields to check. All three single-paper surfaces follow selection.
const expectedFields: Record<
  string,
  readonly [string, Field["kind"], readonly Input[]][]
> = {
  column: [
    ["a-count", "count", ["summary"]],
    ["b-count", "count", ["summary"]],
  ],
  "collection-badges": [
    [
      "collection-count",
      "count",
      ["collections", "library-index", "summaries"],
    ],
  ],
  "center-sidebar": [
    ["a-count", "count", ["summaries"]],
    ["b-count", "count", ["summaries"]],
    ["sidebar-unread-filter", "count", ["summaries"]],
  ],
  "center-detail": [
    ["cards", "cards", ["citations", "library-index", "selection"]],
  ],
  "center-filter": [
    [
      "unread-count",
      "unread-work-count",
      ["citations", "library-index", "selection"],
    ],
  ],
  map: [
    [
      "unread-count",
      "unread-work-count",
      ["citations", "library-index", "selection"],
    ],
    [
      "unread-nodes",
      "unread-works",
      ["citations", "library-index", "selection"],
    ],
  ],
  "latest-unread-menu": [
    ["a-count", "count", ["summary"]],
    ["b-count", "count", ["summary"]],
    ["a-latest", "latest-unread", ["summaries", "citations"]],
    ["b-latest", "latest-unread", ["summaries", "citations"]],
  ],
  "read-api": [
    ["a-count", "count", ["summaries"]],
    ["b-count", "count", ["summaries"]],
    ["cards", "relations", ["summaries", "citations"]],
  ],
};
function descriptorId(view: string, field: string): string {
  if (view === "collection-badges") return "collection-unread";
  if (view === "center-sidebar")
    return field === "sidebar-unread-filter" ? "unread-filter" : "paper-unread";
  if (field === "a-count" || field === "b-count") return "unread-count";
  if (field === "a-latest" || field === "b-latest") return "latest-unread";
  if (view === "read-api" && field === "cards") return "relations";
  return field;
}

function assertReaderInventory(row: UnreadView, registered: readonly Field[]) {
  const expected = new Map(
    row.fields.map(({ id, kind, inputs }) => [
      descriptorId(row.id, id),
      { kind, inputs: [...inputs].sort() },
    ]),
  );
  assert.equal(
    new Set(registered.map(({ id }) => id)).size,
    registered.length,
    row.id + " unique registered fields",
  );
  assert.sameMembers(
    registered.map(({ id }) => id),
    [...expected.keys()],
    row.id + " every registered field needs its own observed payload",
  );
  for (const { id, kind, inputs } of registered)
    assert.deepEqual(
      { kind, inputs: [...inputs].sort() },
      expected.get(id),
      row.id + " " + id + " exact reader dependencies",
    );
}

const scope = new WeakMap<
  MountedView,
  { selected: ObjectPath; papers: readonly ObjectPath[]; filter: string }
>();
function trackScope(view: MountedView, papers: readonly ObjectPath[]) {
  const state = { selected: PAPER_A, papers, filter: "all" };
  scope.set(view, state);
  const select = view.select.bind(view);
  const filter = view.filter.bind(view);
  view.filter = (choice) => {
    state.filter = choice;
    filter(choice);
  };
  view.select = (path) => {
    state.selected = path;
    return select(path);
  };
}
function expectedPaths(
  row: UnreadView,
  field: Field,
  view: MountedView,
): readonly ObjectPath[] {
  const state = scope.get(view)!;
  if (!state.papers.length) return [];
  if (field.id.startsWith("a-")) return [PAPER_A];
  if (field.id.startsWith("b-")) return [PAPER_B];
  if (
    field.id === "sidebar-unread-filter" ||
    row.id === "collection-badges" ||
    row.id === "map"
  )
    return state.papers;
  return [state.selected];
}
function assertIndependent(row: UnreadView, view: MountedView) {
  const actual = view.observe().independent;
  const selected = scope.get(view)!.selected;
  if (row.id === "center-sidebar") {
    assert.sameMembers(
      [...(actual?.titles ?? [])],
      [a.title, b.title],
      "[...(actual?.titles ?? [])] must contain exactly [a.title, b.title]",
    );
  } else if (row.id === "collection-badges") {
    assert.equal(
      actual?.collectionTitle,
      "Fixture collection",
      "independent collection title remains visible",
    );
  } else if (row.id === "center-detail" || row.id === "center-filter") {
    assert.include(
      [...(actual?.titles ?? [])],
      selected === PAPER_A ? a.title : b.title,
      "[...(actual?.titles ?? [])] must include selected === PAPER_A ? a.title : b.title",
    );
  } else if (row.id === "map") {
    const nodes = actual?.nodes ?? [];
    assert.include(
      nodes.map((node) => node.id),
      selected === PAPER_A ? "W9001" : "W9002",
      'nodes.map((node) => node.id) must include selected === PAPER_A ? "W9001" : "W9002"',
    );
    assert.isTrue(
      nodes.every((node) => Number.isFinite(node.x) && Number.isFinite(node.y)),
      "actual graph geometry survives",
    );
  }
}
// A display/opacity gate suppresses the whole subtree. Visibility is inherited
// by default but can be overridden on a child or on generated content.
function suppressesSubtree(style: CSSStyleDeclaration): boolean {
  return style.display === "none" || Number.parseFloat(style.opacity) === 0;
}
function paintsLocally(style: CSSStyleDeclaration): boolean {
  return style.visibility !== "hidden" && style.visibility !== "collapse";
}
function computed(
  window: Window,
  element: Element,
  pseudo?: "::before" | "::after",
): CSSStyleDeclaration {
  const style = window.getComputedStyle(element, pseudo);
  assert.exists(
    style,
    "computed style available for " + element.localName + (pseudo ?? ""),
  );
  return style!;
}
function visible(element: Element, win: Window): boolean {
  for (let node: Element | null = element; node; node = node.parentElement)
    if (suppressesSubtree(computed(win, node))) return false;
  return paintsLocally(computed(win, element));
}
const SVG_NS = "http://www.w3.org/2000/svg";
const XUL_NS = "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul";
const svgGeometry: Record<string, readonly string[]> = {
  path: ["d"],
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  line: ["x1", "x2", "y1", "y2"],
  rect: ["x", "y", "width", "height", "rx", "ry"],
  polygon: ["points"],
  polyline: ["points"],
};
// These SVG resources and metadata are never painted as standalone content.
// References to resources that generate additional visible artwork (use,
// image, etc.) are handled as explicit forms or rejected below.
const nonRenderingSvg = new Set([
  "title",
  "desc",
  "metadata",
  "defs",
  "symbol",
  "clipPath",
  "mask",
  "pattern",
  "marker",
  "linearGradient",
  "radialGradient",
  "filter",
]);
const svgContainers = new Set([
  "svg",
  "g",
  "a",
  "text",
  "tspan",
  "foreignObject",
  "switch",
]);
type CollectedGraphic = {
  element: Element;
  token: string;
  index: number;
  pseudo?: "::before" | "::after";
};
type Paint = {
  content: string[];
  qualifications: string[][];
  // Every ordinary graphic retains its originating element and position.
  // Dynamic graph geometry can thus be partitioned AFTER collection.
  graphics: CollectedGraphic[];
};
function emptyPaint(): Paint {
  return { content: [], qualifications: [], graphics: [] };
}
function cssGraphicToken(
  style: CSSStyleDeclaration,
  origin: CSSStyleDeclaration,
  prefix: string,
): string | undefined {
  const parts: string[] = [];
  const color = (value: string) =>
    value === origin.color ? "currentColor" : value;
  const borders = (["Top", "Right", "Bottom", "Left"] as const).map((side) => {
    const width = style[`border${side}Width`];
    const kind = style[`border${side}Style`];
    return Number.parseFloat(width) > 0 && kind !== "none" && kind !== "hidden"
      ? [width, kind, color(style[`border${side}Color`])].join(" ")
      : "";
  });
  if (borders.some(Boolean)) parts.push("border=" + borders.join("/"));
  if (style.backgroundImage && style.backgroundImage !== "none")
    parts.push("background-image=" + style.backgroundImage);
  if (
    style.backgroundColor &&
    !["transparent", "rgba(0, 0, 0, 0)"].includes(style.backgroundColor)
  )
    parts.push("background=" + color(style.backgroundColor));
  if (style.boxShadow && style.boxShadow !== "none")
    parts.push("shadow=" + style.boxShadow);
  if (
    Number.parseFloat(style.outlineWidth) > 0 &&
    style.outlineStyle !== "none" &&
    style.outlineStyle !== "hidden"
  )
    parts.push(
      "outline=" +
        [
          style.outlineWidth,
          style.outlineStyle,
          color(style.outlineColor),
        ].join(" "),
    );
  if (!parts.length) return undefined;
  return (
    prefix + ":graphic:" + parts.join(";") + ";radius=" + style.borderRadius
  );
}
// All traversal decisions concern rendering suppression or explicit,
// separately observed structural regions. Marker identity changes only
// the destination of the entire recorded stream, never traversal.
function observePaint(
  element: Element | null | undefined,
  win: Window,
  options: {
    nativeLabel?: boolean;
    rootFrameIsStructural?: boolean;
    separate?: readonly (Element | null | undefined)[];
  } = {},
): Paint {
  const paint = emptyPaint();
  const referenced = new Set<Element>();
  const addGraphic = (
    el: Element,
    output: string[],
    token: string,
    pseudo?: "::before" | "::after",
  ) => {
    if (output === paint.content)
      paint.graphics.push({
        element: el,
        token,
        index: output.length,
        ...(pseudo ? { pseudo } : {}),
      });
    output.push(token);
  };
  const walk = (
    node: Node,
    output: string[],
    parentStyle: CSSStyleDeclaration | undefined,
    insideQualification = false,
  ) => {
    if (node.nodeType === 3) {
      if (parentStyle && paintsLocally(parentStyle)) {
        const text = node.textContent?.trim();
        if (text) output.push(text);
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    // The only separate boundaries are actual element identities that
    // another field observes in full, including their qualification paint.
    if (el !== element && options.separate?.includes(el)) return;
    if (
      (el.namespaceURI === SVG_NS && nonRenderingSvg.has(el.localName)) ||
      el.localName === "template"
    )
      return;
    const style = computed(win, el);
    if (suppressesSubtree(style)) return;
    assert.isFalse(
      Boolean(el.shadowRoot) && el.namespaceURI !== XUL_NS,
      "unsupported composed shadow presentation: " + el.localName,
    );
    // A locally hidden unsupported element is still potentially rendered:
    // a referenced/shadow child could restore its own visibility. Only a
    // tree-wide suppression was sufficient to skip it above.
    if (el.namespaceURI === SVG_NS)
      assert.isTrue(
        Object.hasOwn(svgGeometry, el.localName) ||
          svgContainers.has(el.localName),
        "unsupported SVG presentation form: " + el.localName,
      );
    else
      assert.isFalse(
        [
          "canvas",
          "video",
          "audio",
          "object",
          "embed",
          "iframe",
          "browser",
          "input",
          "textarea",
        ].includes(el.localName),
        "unsupported presentation form: " + el.localName,
      );
    let region = output;
    if (!insideQualification && el.hasAttribute("data-unread-marker")) {
      region = [];
      paint.qualifications.push(region);
      insideQualification = true;
    }
    const generated = (pseudo: "::before" | "::after") => {
      const generatedStyle = computed(win, el, pseudo);
      if (suppressesSubtree(generatedStyle) || !paintsLocally(generatedStyle))
        return;
      const content = generatedStyle.content;
      if (!content || content === "none" || content === "normal") return;
      // menuFixture renders the same label we collect from the entry below.
      const fixtureLabel =
        options.nativeLabel &&
        el === element &&
        el.matches("[data-fixture-item-menu] span[label]") &&
        pseudo === "::before" &&
        content === "attr(label)";
      // Gecko's place for the text of a picture without one; the picture of a menu
      // entry is counted below.
      const pictureText =
        el.localName === "img" &&
        el.classList.contains("menu-icon") &&
        pseudo === "::before" &&
        content === "-moz-alt-content";
      if (!fixtureLabel && !pictureText && content !== '""' && content !== "''")
        region.push(pseudo + ":" + content);
      // Empty generated text can still paint a CSS dot, ring or background.
      const graphic = cssGraphicToken(generatedStyle, style, pseudo);
      if (graphic) addGraphic(el, region, graphic, pseudo);
    };
    generated("::before");
    if (paintsLocally(style)) {
      if (
        el.namespaceURI === XUL_NS ||
        (options.nativeLabel && el === element)
      ) {
        const label = el.getAttribute("label")?.trim();
        if (label) region.push(label);
      }
      if (el.namespaceURI === SVG_NS) {
        const attrs = svgGeometry[el.localName];
        if (attrs) {
          const token = [
            el.localName,
            ...attrs.flatMap((name) =>
              el.hasAttribute(name) ? [el.getAttribute(name)!] : [],
            ),
          ].join(":");
          addGraphic(el, region, token);
          // SVG marker resources paint through the referencing primitive.
          // A defs subtree is not directly painted, but its referenced
          // children must participate once for every rendered endpoint.
          for (const endpoint of ["marker-start", "marker-mid", "marker-end"]) {
            const reference =
              style.getPropertyValue(endpoint) ||
              el.getAttribute(endpoint) ||
              "none";
            if (reference === "none") continue;
            assert.notEqual(
              endpoint,
              "marker-mid",
              "unsupported repeated SVG mid-marker presentation",
            );
            const match = /^url\(["']?([^"'()]+)["']?\)$/.exec(reference);
            assert.exists(
              match,
              "supported local SVG marker reference: " + reference,
            );
            const uri = new URL(match![1], el.ownerDocument!.URL);
            const documentUri = new URL(el.ownerDocument!.URL);
            documentUri.hash = uri.hash = "";
            const id = match![1].split("#").pop()!;
            assert.equal(
              uri.href,
              documentUri.href,
              "SVG marker resource is local to the view document",
            );
            const target = el.ownerDocument!.getElementById(id);
            assert.exists(target, "referenced SVG marker exists: " + id);
            assert.equal(
              target!.localName,
              "marker",
              "supported SVG marker resource type",
            );
            assert.isFalse(
              referenced.has(target!),
              "recursive SVG marker presentation is unsupported",
            );
            referenced.add(target!);
            for (const child of Array.from(target!.childNodes))
              if (child)
                walk(
                  child,
                  region,
                  computed(win, target!),
                  insideQualification,
                );
            referenced.delete(target!);
          }
        }
      } else if (el.localName === "img") {
        // Zotero 11 gives the picture of a menu entry to srcset, as its one source.
        const srcset = el.getAttribute("srcset");
        if (srcset !== null) {
          assert.isFalse(el.hasAttribute("src"), "one source for a picture");
          assert.match(srcset, /^[^\s,]+$/, "one source for a picture");
        }
        const src = el.getAttribute("src") ?? srcset;
        // Only Gecko’s empty native menu icon. An image painted by CSS still counts.
        const nativeMenu = el.closest("menuitem,menu");
        if (
          src === null &&
          !el.hasAttribute("srcset") &&
          el.classList.contains("menu-icon") &&
          nativeMenu?.namespaceURI === XUL_NS &&
          ["normal", "none"].includes(style.content) &&
          style.backgroundImage === "none" &&
          !nativeMenu.hasAttribute("image")
        ) {
          assert.isEmpty(el.children);
          assert.isEmpty(el.textContent);
        } else {
          assert.isTrue(
            Boolean(src),
            `visible image has a source: ${el.outerHTML} in ${el.parentElement?.localName} (${style.content}, ${style.backgroundImage})`,
          );
          addGraphic(el, region, "img:" + src);
        }
      } else {
        assert.notEqual(
          style.display,
          "list-item",
          "unsupported list marker presentation",
        );
      }
      const graphic = cssGraphicToken(style, style, "element");
      // The line of "updating" has a ground of its own in the detail, where
      // cards scroll below it.
      if (graphic && el.getAttribute("data-unread-marker") !== "updating")
        addGraphic(
          el,
          el === element && options.rootFrameIsStructural
            ? paint.content
            : region,
          graphic,
        );
    }
    // Local hidden visibility does NOT stop either of these traversals.
    for (const child of Array.from(el.childNodes))
      if (child) walk(child, region, style, insideQualification);
    generated("::after");
  };
  if (element) {
    // The root can itself be under an external suppressing ancestor.
    for (
      let parent = element.parentElement;
      parent;
      parent = parent.parentElement
    )
      if (suppressesSubtree(computed(win, parent))) return paint;
    walk(element, paint.content, undefined);
  }
  return paint;
}
// Only the expected side enumerates the allowed complete marker paint.
// All ordinary text and every marker token remain in the exact comparison.
function qualificationChoices(
  kind: "unavailable" | "updating",
  nativeLabel = false,
): string[][] {
  const labels = [
    "",
    getString("result-filter-new"),
    getString("result-filter-new-citations"),
    getString("menu-most-recent-unread-citation"),
  ];
  const texts =
    kind === "updating"
      ? [
          getString("tracking-status-checking"),
          "Updating…",
          "Updating",
          "Reading…",
          "更新中…",
          "读取中…",
          ...labels.map((label) =>
            getString("map-unread-pending", { args: { label } }).trim(),
          ),
        ]
      : [
          getString("tracker-store-unavailable"),
          "Unavailable",
          "不可用",
          ...labels.map((label) =>
            getString("map-unread-unavailable", { args: { label } }).trim(),
          ),
        ];
  const artwork =
    kind === "updating"
      ? [
          "path:M4 8.5a6.3 6.3 0 0 1 11-2.7l1 1.2",
          "path:M16 3.5v3.5h-3.5",
          "path:M16 11.5a6.3 6.3 0 0 1-11 2.7l-1-1.2",
          "path:M4 16.5v-3.5h3.5",
        ]
      : ["circle:10:10:7", "path:M5 15L15 5"];
  return [
    ...texts.flatMap((text) => [
      [text],
      ["::before:" + JSON.stringify(text)],
      ["::after:" + JSON.stringify(text)],
    ]),
    ...(nativeLabel ? [nativeUnreadQualification(kind)] : []),
    artwork,
    ...(kind === "unavailable" ? [[badgeFaint], badgeUnreadable] : []),
  ];
}
function samePaint(
  actual: readonly string[],
  expected: readonly string[],
): boolean {
  return JSON.stringify(actual) === JSON.stringify(expected);
}
function markerKind(
  qualifications: Paint["qualifications"],
  nativeLabel = false,
): ObservedField["marker"] {
  for (const kind of ["updating", "unavailable"] as const)
    if (
      qualifications.some((actual) =>
        qualificationChoices(kind, nativeLabel).some((expected) =>
          samePaint(actual, expected),
        ),
      )
    )
      return kind;
  return false;
}
function qualificationObservation(
  local: Paint,
  shared?: Paint,
  nativeLabel = false,
): Pick<
  ObservedField,
  "marker" | "qualificationPaint" | "sharedQualificationPaint"
> {
  return {
    marker: markerKind(
      [...local.qualifications, ...(shared?.qualifications ?? [])],
      nativeLabel,
    ),
    qualificationPaint: local.qualifications,
    ...(shared ? { sharedQualificationPaint: shared.qualifications } : {}),
  };
}
// Dynamic graph coordinates depend on the window size and camera. Each
// graphic is first collected in full, then assigned to a structural slot
// for the independent fixture inventory. Unrecognized graphics are left
// as literal tokens, and consequently cannot fit the inventory.
type MapGraphic = { slot: string; token: string };
type MapArtworkExpectation = { required: string[]; optional: string[] };
function mapGraphic(graphic: CollectedGraphic): MapGraphic {
  const { element, token, pseudo } = graphic;
  const fixed = { slot: token, token };
  // The line Zotero draws between two groups of a menu, in the theme's colour.
  if (pseudo && element.localName === "menuseparator")
    return { slot: "menuseparator", token };
  // The opaque plate below the controls, for a computer without the material.
  if (pseudo && element.classList.contains("map-corner-place"))
    return { slot: "map-corner-plate", token };
  if (pseudo) return fixed;
  if (element.matches("img.menu-icon")) {
    const entry = element.closest("[data-map-layout] menuitem");
    if (entry)
      return { slot: `layout:${entry.getAttribute("value")}:${token}`, token };
  }
  const kind = element.parentElement?.getAttribute("data-map-mark");
  if (kind) return { slot: "map-mark:" + kind, token };
  const role = [...element.classList].find((name) =>
    [
      "map-ring",
      "map-edge",
      "map-edge-hit",
      "map-atmosphere",
      "map-alert-glow",
      "map-node-body",
      "map-node-light",
      "map-node-wash",
      "map-body-contour",
      "map-selection",
      "map-selection-inner",
      "map-reticle",
      "map-scale-bar",
      "map-corner",
    ].includes(name ?? ""),
  );
  if (!role) return fixed;
  const owner =
    element.closest("[data-map-node]")?.getAttribute("data-map-node") ??
    element
      .closest("[data-map-core-marker]")
      ?.getAttribute("data-map-core-marker") ??
    "";
  const primitive =
    role === "map-edge" || role === "map-edge-hit"
      ? "path"
      : role === "map-reticle"
        ? "line"
        : role === "map-scale-bar" || role === "map-corner"
          ? "div"
          : "circle";
  assert.equal(
    element.localName,
    primitive,
    "map artwork primitive for " + role,
  );
  assert.isFalse(
    /NaN|Infinity/.test(token),
    "finite map artwork geometry for " + role,
  );
  if (primitive === "circle") {
    assert.isAbove(
      Number(element.getAttribute("r") ?? "NaN"),
      0,
      "positive radius for " + role,
    );
  } else if (primitive === "path") {
    // A graph edge is one quadratic curve, with no extra subpaths or
    // commands. Its coordinates vary with layout, but a second graphic
    // cannot be smuggled into the edge's independently expected slot.
    const commands = (element.getAttribute("d") ?? "").trim().split(/\s+/);
    assert.equal(commands.length, 8, "single quadratic map edge " + role);
    assert.equal(commands[0], "M", "map edge starts with its move " + role);
    assert.equal(commands[3], "Q", "map edge has one quadratic curve " + role);
    for (const [index, coordinate] of commands.entries())
      if (index !== 0 && index !== 3)
        assert.isTrue(
          Number.isFinite(Number(coordinate)),
          "finite edge coordinate " + role,
        );
  } else if (primitive === "line") {
    for (const coordinate of ["x1", "y1", "x2", "y2"])
      assert.isTrue(
        element.hasAttribute(coordinate) &&
          Number.isFinite(Number(element.getAttribute(coordinate))),
        "finite map reticle " + coordinate,
      );
  } else if (role === "map-scale-bar") {
    assert.include(
      token,
      "background-image=linear-gradient(",
      "map scale graphic contains its gradient",
    );
    assert.equal(
      token.match(/gradient\(/g)?.length,
      1,
      "map scale has one gradient",
    );
    assert.notInclude(token, "url(", "map scale has no additional image");
  }
  return { slot: role + (owner ? ":" + owner : ""), token };
}
function graphPaint(paint: Paint): { text: string[]; artwork: MapGraphic[] } {
  const positions = new Set(paint.graphics.map((graphic) => graphic.index));
  return {
    text: paint.content.filter((_, index) => !positions.has(index)),
    artwork: paint.graphics.map(mapGraphic),
  };
}
// The fake graph supplies three citing works, plus one or two monitored
// papers. Each citing work references both seeds; the other monitored
// paper (when present) has one additional incoming-list edge to the root.
// Theme-dependent washes and interaction contours are independently
// bounded decoration slots; they cannot account for an unread corona.
function fixtureMapNodes(
  paths: readonly ObjectPath[],
  selected: ObjectPath,
  unread: readonly string[],
  filter: string,
  membershipKnown = true,
) {
  const root = selected === PAPER_A ? "W9001" : "W9002";
  const papers = paths.map((path) => (path === PAPER_A ? "W9001" : "W9002"));
  const seeds =
    filter === "absent" || (filter === "local" && !membershipKnown)
      ? [root]
      : filter === "unread"
        ? papers.filter((id) => id === root || unread.includes(id))
        : papers;
  // In Library shows the saved papers alone; the three works have no DOI, so
  // they are in neither In Library nor Not in Library. A failed scan leaves no
  // membership, and In Library then has the core paper alone.
  const works =
    filter === "absent" || filter === "local"
      ? []
      : ["W1", "W2", "W3"].filter(
          (id) => filter !== "unread" || unread.includes(id),
        );
  return { root, seeds, works };
}

function expectedMapArtwork(
  { root, seeds, works }: ReturnType<typeof fixtureMapNodes>,
  unread: readonly string[],
  membershipKnown = true,
): MapArtworkExpectation {
  const nodes = [...seeds, ...works];
  const edges = works.length * seeds.length + (seeds.length === 2 ? 1 : 0);
  const required = [
    "map-ring",
    ...Array.from({ length: edges }, () => "map-edge"),
    ...Array.from({ length: edges }, () => "map-edge-hit"),
    ...Array.from({ length: edges }, () => "path:M 0 0 L 10 5 L 0 10 z"),
    ...nodes.flatMap((id) => ["map-node-body:" + id, "map-body-contour:" + id]),
    ...unread
      .filter((id) => nodes.includes(id))
      .map((id) => "map-alert-glow:" + id),
    // The legend names the lights that these works have.
    ...(membershipKnown ? ["map-mark:local"] : []),
    ...(unread.some((id) => nodes.includes(id)) ? ["map-mark:unread"] : []),
    ...Array.from({ length: 4 }, () => "map-reticle:" + root),
    // The ground of the controls.
    "map-corner",
    "map-corner-plate",
    // Between the three groups of the Lines menu.
    "menuseparator",
    "menuseparator",
    // Zotero 11 exposes one picture inside each layout entry.
    ...["rings", "free"].map(
      (layout) =>
        `layout:${layout}:img:chrome://zoterocraft/content/icons/map-${layout}.svg`,
    ),
    // The mark of each chosen entry: the layout, the years, the three groups.
    ...Array.from({ length: Zotero.isWin ? 5 : 0 }, () => chosenEntryMark),
    ...["fit", "maximize"].map(
      (sign) => `img:chrome://zoterocraft/content/icons/map-${sign}.svg`,
    ),
  ];
  const optional = [
    ...seeds.map((id) => "map-atmosphere:" + id),
    ...nodes.flatMap((id) => [
      "map-node-light:" + id,
      "map-node-wash:" + id,
      "map-selection:" + id,
      "map-selection-inner:" + id,
    ]),
    "map-scale-bar",
  ];
  return { required, optional };
}
function compareMapArtwork(
  actual: readonly MapGraphic[] | undefined,
  expected: MapArtworkExpectation | undefined,
  reason: string,
) {
  if (!expected) {
    assert.isUndefined(actual, reason + " no graph artwork region");
    return;
  }
  assert.isArray(actual, reason + " collected graph artwork");
  const slots = actual!.map((graphic) => graphic.slot);
  // Remove each independently expected occurrence once. This compares
  // multiplicity, including duplicate edges, rather than a set of roles.
  for (const slot of expected.required) {
    const index = slots.indexOf(slot);
    assert.isAtLeast(index, 0, reason + " required graphic " + slot);
    slots.splice(index, 1);
  }
  const optional = [...expected.optional];
  for (const slot of slots) {
    const index = optional.indexOf(slot);
    assert.isAtLeast(
      index,
      0,
      reason + " unexpected or duplicated graphic " + slot,
    );
    optional.splice(index, 1);
  }
}
/** The bell of the status column: alone without news, else with the number. */
const bellPaths = [
  "path:M4 13.5h12c-1.4-1.3-1.8-2.8-1.8-5.7a4.2 4.2 0 0 0-8.4 0c0 2.9-.4 4.4-1.8 5.7z",
  "path:M8.4 16.6a1.7 1.7 0 0 0 3.2 0",
];
/** The icon of a collection: a folder when it is monitored as a whole, a
 * document where only papers inside are, with a bell for unread citations and an
 * eye without. While its state cannot be read, a folder with a slash, or the
 * icon of Zotero, faint, where it is not known whether it is monitored. */
const badgeGraphic = (name: string, part = "element") =>
  `${part}:graphic:background-image=url("chrome://${name}.svg");radius=0px`;
const badgeIcons = "zoterocraft/content/icons/";
const badgePaint = (whole: boolean, unread: boolean) =>
  unread
    ? [
        badgeGraphic(`${badgeIcons}${whole ? "folder" : "document"}-sign`),
        badgeGraphic(`${badgeIcons}unread-bell`, "::after"),
      ]
    : [
        badgeGraphic(
          whole
            ? `${badgeIcons}folder-eye`
            : "zotero/skin/16/universal/preview-show",
        ),
      ];
const badgeUnreadable = [
  badgeGraphic(`${badgeIcons}folder-sign`),
  badgeGraphic(`${badgeIcons}state-unreadable`, "::after"),
];
const badgeFaint = "element:faint";
function expectedBadgeGraphic(
  pseudo: "::before" | "::after",
  width: number,
  color: string,
): string {
  const border = width + "px solid " + color;
  return (
    pseudo +
    ":graphic:border=" +
    [border, border, border, border].join("/") +
    ";radius=50%"
  );
}
function filterCount(label: string, count: number): string {
  return getString("result-filter-count", { args: { label, count } });
}
function unreadFilterLabel(row: UnreadView): string {
  return getString(
    row.id === "center-sidebar"
      ? "result-filter-new"
      : "result-filter-new-citations",
  );
}
function fixtureLocation(): string {
  const library = Zotero.Libraries.get(1);
  return ((library && library.name) || "1") + " / Fixture collection";
}

/** What a button of the segmented switch paints: the name of the part and,
 * lighter beside it, its number. */
function partPaint(label: string, count: number, chosen: boolean): string[] {
  const theme = (centerTheme ??= fixtureCenterTheme());
  return [
    centerGraphic(
      4,
      chosen ? centerFrameColor : "rgba(0, 0, 0, 0)",
      chosen ? theme.chosenPart : undefined,
    ),
    label,
    String(count),
  ];
}
/** What a row of the list paints: the rule below it, the title, the number of
 * unread works at the end of its first line, and the place. */
function rowPaint(title: string, unread: number, selected: boolean): string[] {
  const theme = (centerTheme ??= fixtureCenterTheme());
  return [
    "element:graphic:border=//1px solid " +
      theme.line +
      "/" +
      (selected
        ? ";background=" + theme.selection + ";shadow=" + theme.stripe
        : "") +
      ";radius=0px",
    title,
    ...(unread
      ? [centerGraphic(999, undefined, theme.number), String(unread)]
      : []),
    rowSign("library"),
    fixtureLocation(),
  ];
}

const centerFrameColor = "rgba(127, 127, 127, 0.28)";
// The buttons of a row have neither frame nor ground until the pointer is on them.
const quietButton = () => centerGraphic(4, "rgba(0, 0, 0, 0)");
const rowSign = (sign: string, folder = "chrome://zotero/skin/16/universal") =>
  `element:graphic:background-image=url("${folder}/${sign}.svg");radius=0px`;
const ownSign = (sign: string) =>
  rowSign(sign, "chrome://zoterocraft/content/icons");
const chosenEntryMark =
  '::before:graphic:background-image=url("chrome://zotero/skin/win/menu-radio.svg");radius=0px';
const nativeLabelContent = "::before:-moz-label-content";

// The independent fixture specifies the plugin frames below: the values of
// doc/design/MAIN_WINDOW_DESIGN.md. A plain HTML probe in Zotero's main chrome
// document resolves only what the platform mixes. It never mounts a Citation
// Tracker view or uses its selectors.
let centerTheme: ReturnType<typeof fixtureCenterTheme> | undefined;
function fixtureCenterTheme() {
  const win = Zotero.getMainWindow();
  const doc = win.document;
  const probe = doc.createElementNS(
    "http://www.w3.org/1999/xhtml",
    "button",
  ) as HTMLButtonElement;
  probe.type = "button";
  probe.style.cssText = "position:fixed;left:-1000px;appearance:none";
  doc.documentElement!.append(probe);
  try {
    const dark = win.matchMedia("(prefers-color-scheme: dark)")!.matches;
    const teal = dark ? "rgb(76, 196, 181)" : "rgb(0, 107, 98)";
    probe.style.backgroundColor = dark
      ? "color-mix(in srgb, #5fc987 18%, #28282b)"
      : "color-mix(in srgb, #176b38 14%, #ffffff)";
    return {
      line: dark ? "rgba(255, 255, 255, 0.11)" : "rgba(0, 0, 0, 0.13)",
      chosenPart: dark ? "rgb(58, 58, 63)" : "rgb(255, 255, 255)",
      number: computed(win, probe).backgroundColor,
      selection: dark ? "rgba(76, 196, 181, 0.13)" : "rgba(10, 122, 112, 0.1)",
      stripe: teal + " 3px 0px 0px 0px inset",
    };
  } finally {
    probe.remove();
  }
}

function centerGraphic(
  radius: number,
  borderColor?: string,
  background?: string,
  shadow?: string,
): string {
  const border = borderColor && "1px solid " + borderColor;
  return (
    "element:graphic:" +
    [
      ...(border
        ? ["border=" + [border, border, border, border].join("/")]
        : []),
      ...(background ? ["background=" + background] : []),
      ...(shadow ? ["shadow=" + shadow] : []),
      "radius=" + radius + "px",
    ].join(";")
  );
}

function nativeUnreadLabelPaint(label: string): string[] {
  return [label, nativeLabelContent];
}

function nativeUnreadQualification(kind: "unavailable" | "updating"): string[] {
  return nativeUnreadLabelPaint(
    getString(
      kind === "updating" ? "map-unread-pending" : "map-unread-unavailable",
      {
        args: { label: getString("result-filter-new-citations") },
      },
    ).trim(),
  );
}

// A XUL option can carry its own visible qualification. Keep the complete
// sequence and move it only for an exact native unavailable/updating label.
function observeNativeUnreadLabel(
  element: Element | null | undefined,
  window: Window,
) {
  const paint = observePaint(element, window);
  // The mark says that the option is chosen, nothing about what is unread.
  if (paint.content[0] === chosenEntryMark) paint.content.shift();
  if (
    samePaint(paint.content, nativeUnreadQualification("unavailable")) ||
    samePaint(paint.content, nativeUnreadQualification("updating"))
  )
    paint.qualifications.push(paint.content.splice(0));
  return paint;
}

function expectedCardPaint(
  card: CitationView,
  cards: readonly CitationView[],
): CardState {
  const { work, unread, versions, alert, facts, setAside } = card;
  const controls: [string, boolean][] =
    unread || alert
      ? [[getString(unread ? "action-mark-read" : "action-mark-unread"), true]]
      : [];
  const marks = [
    ownSign(unread ? "mail-unread-filled" : "mail-read"),
    getString(unread ? "result-unread-label" : "result-read-label"),
    // An automatic mark without an item, as in the `markSaved` cases. Of a work
    // without a DOI neither that nor a place is said.
    ...(setAside === "saved"
      ? [ownSign("removed-from-library"), "Once in library, but deleted later"]
      : facts?.doi
        ? [
            ownSign("not-in-library"),
            getString("citation-status-not-in-library"),
          ]
        : []),
  ];
  const published = [facts?.publicationDate, facts?.sourceName]
    .filter(Boolean)
    .join(" · ");
  // Each line with its sign; what only a screen reader hears is counted, too.
  const details = [
    ...(published ? [ownSign("published"), published] : []),
    ...(facts?.doi
      ? [ownSign("doi"), "DOI:", facts.doi]
      : facts?.title
        ? []
        : [ownSign("openalex"), work]),
  ];
  const paint = [
    // A rule below the row in place of a frame around it.
    "element:graphic:border=//1px solid " +
      (centerTheme ??= fixtureCenterTheme()).line +
      "/;radius=0px",
    facts?.title || getString("result-untitled-work"),
    ...details,
    ...versions.map((version) => {
      const other = cards.find((card) => card.work === version)?.facts;
      return getString("result-version-label", {
        args: {
          work: [other?.title, other?.publicationDate, version]
            .filter(Boolean)
            .join(" · "),
        },
      });
    }),
    ...marks,
    ...controls.flatMap(([label]) => [
      quietButton(),
      // The state that the work has now.
      ownSign(unread ? "mail-unread-filled" : "mail-read"),
      label,
    ]),
    ...(facts?.doi
      ? [
          quietButton(),
          rowSign("plus"),
          getString("citation-action-add-to-library"),
        ]
      : []),
    quietButton(),
    rowSign("globe"),
    getString("action-official-page"),
    quietButton(),
    rowSign("openalex", `chrome://${config.addonRef}/content/icons`),
    "OpenAlex",
  ];
  return { work, versions: [...versions].sort(), marks, controls, paint };
}
function sortedCards(cards: readonly CardState[]): CardState[] {
  return [...cards].sort((a, b) => a.work.localeCompare(b.work));
}
const emptyList = (cards: readonly CitationView[]) =>
  getString(
    cards.some((card) => card.listed) ? "result-no-matches" : "result-none",
  );
function fixtureCardsUnderFilter(
  cards: readonly CitationView[],
  filter: string,
) {
  return cards.filter(
    (card) =>
      card.listed &&
      (filter !== "new" || card.unread) &&
      filter !== "in-library" &&
      (filter !== "not-in-library" || card.facts?.doi),
  );
}
function expectedCenterFilterPaint(
  cards: readonly CitationView[],
  filter: string,
): string[] {
  const listed = fixtureCardsUnderFilter(cards, filter);
  return listed.length
    ? listed
        .sort(
          (a, b) =>
            (b.facts?.publicationDate ?? "").localeCompare(
              a.facts?.publicationDate ?? "",
            ) || a.work.localeCompare(b.work),
        )
        .flatMap((card) => expectedCardPaint(card, cards).paint)
    : [emptyList(cards)];
}

// The oracle reads the unwrapped store. The toolbar choice may select which
// predicate applies, but the cards, counts and membership come from fixtures.
type FixtureRead = Pick<
  TrackerStore,
  "summaries" | "citations" | "collections"
>;
async function captureFixtureRead(store: FixtureRead): Promise<FixtureRead> {
  const summaries = await store.summaries();
  const cards = new Map(
    await Promise.all(
      [PAPER_A, PAPER_B].map(
        async (path) => [path, await store.citations(path)] as const,
      ),
    ),
  );
  const collections = await store.collections();
  return {
    summaries: async () => summaries,
    citations: async (path) => cards.get(path) ?? [],
    collections: async () => collections,
  };
}
async function expectedCurrent(
  store: FixtureRead,
  row: UnreadView,
  view: MountedView,
  options: {
    unreadFilterUnavailable?: boolean;
    shownFilter?: string;
    membershipKnown?: boolean;
  } = {},
): Promise<Presentation> {
  const summaries = await store.summaries();
  const { selected, filter: requestedFilter } = scope.get(view)!;
  const shownFilter = options.shownFilter ?? requestedFilter;
  const filter =
    row.id === "map" &&
    shownFilter === "unread" &&
    options.unreadFilterUnavailable
      ? "all"
      : shownFilter;
  const byPath = new Map(summaries.map((paper) => [paper.path, paper]));
  const countFor = (path: ObjectPath) => {
    const summary = byPath.get(path);
    assert.exists(summary, `${row.id} fixture summary for ${path}`);
    return summary!.unreadCount;
  };
  const monitoredCollections =
    row.id === "collection-badges" || row.id === "column"
      ? new Set(
          (await store.collections())
            .filter((collection) => collection.monitored)
            .map((collection) => collection.path),
        )
      : new Set<ObjectPath>();
  const directlyMonitored = monitoredCollections.has(COLLECTION_A);
  const effectivelyMonitored = (path: ObjectPath) =>
    byPath.get(path)?.monitored ||
    (scope.get(view)!.papers.includes(path) && directlyMonitored);
  const fields: ObservedField[] = [];
  for (const descriptor of row.fields) {
    const scopePaths = expectedPaths(row, descriptor, view);
    // The matrix scope contains the members of COLLECTION_A. HEAD aggregates
    // effectively monitored members, including those reached by this rule.
    const paths =
      row.id === "collection-badges"
        ? scopePaths.filter(effectivelyMonitored)
        : scopePaths;
    const hasCollectionBadge = paths.length > 0 || directlyMonitored;
    const cards = (
      await Promise.all(paths.map((path) => store.citations(path)))
    ).flat();
    const count = paths.reduce((sum, path) => sum + countFor(path), 0);
    const unread = [
      ...new Set(cards.filter((card) => card.unread).map((card) => card.work)),
    ].sort();
    const mapNodes =
      row.id === "map"
        ? fixtureMapNodes(
            paths,
            selected,
            unread,
            filter,
            options.membershipKnown,
          )
        : undefined;
    let value: VisualValue;
    let actionsEnabled = false;
    let extra: string[] | undefined;
    if (descriptor.kind === "count") {
      if (row.id === "column") {
        const summary = byPath.get(paths[0]);
        if (summary && effectivelyMonitored(summary.path))
          value = summary.unreadCount
            ? [...bellPaths, String(summary.unreadCount)]
            : [...bellPaths];
      } else if (row.id === "collection-badges")
        value = hasCollectionBadge
          ? count
            ? "unread-folder"
            : "current-folder"
          : undefined;
      else if (descriptor.id === "sidebar-unread-filter") {
        value = partPaint(
          unreadFilterLabel(row),
          paths.filter((path) => countFor(path) > 0).length,
          filter === "unread",
        );
        actionsEnabled = true;
      } else if (row.id === "center-sidebar")
        value =
          paths[0] === selected ? "selected" : count ? "emphasized" : undefined;
      else if (row.id === "latest-unread-menu") {
        value = count
          ? [getString("menu-view-new-citations", { args: { count } })]
          : undefined;
        actionsEnabled = count > 0;
      } else value = count;
      if (
        row.id === "center-sidebar" &&
        descriptor.id !== "sidebar-unread-filter"
      )
        extra = rowPaint(
          paths[0] === PAPER_A ? a.title : b.title,
          count,
          paths[0] === selected,
        );
      else if (row.id === "collection-badges") {
        extra = [
          ...(hasCollectionBadge
            ? badgePaint(Boolean(directlyMonitored), count > 0)
            : []),
          "Fixture collection",
        ];
      }
    } else if (descriptor.kind === "unread-work-count") {
      value = nativeUnreadLabelPaint(
        filterCount(unreadFilterLabel(row), unread.length),
      );
      actionsEnabled = true;
    } else if (descriptor.kind === "latest-unread") {
      const newest = cards
        .filter((card) => card.unread)
        .sort(
          (a, b) =>
            (b.facts?.publicationDate ?? "").localeCompare(
              a.facts?.publicationDate ?? "",
            ) || (a.facts?.title ?? "").localeCompare(b.facts?.title ?? ""),
        )[0];
      value = newest
        ? [
            ...(newest.facts?.doi
              ? ["https://doi.org/" + newest.facts.doi]
              : []),
            "https://openalex.org/" + newest.work,
          ]
        : [];
      extra = newest
        ? [
            getString("menu-most-recent-unread-citation"),
            ...(newest.facts?.doi ? [getString("action-official-page")] : []),
            getString("menu-open-in-openalex"),
          ]
        : [];
      actionsEnabled = Boolean(newest);
    } else if (descriptor.kind === "relations") {
      value = cards
        .filter((card) => card.listed)
        .map((card): [string, boolean] => [card.work, card.unread])
        .sort();
    } else if (descriptor.kind === "cards") {
      const listed = fixtureCardsUnderFilter(cards, filter);
      value = sortedCards(listed.map((card) => expectedCardPaint(card, cards)));
      actionsEnabled = listed.some((card) => card.unread || card.alert);
      extra = listed.length ? [] : [emptyList(cards)];
    } else {
      const visibleUnread = mapNodes
        ? unread.filter((id) =>
            [...mapNodes.seeds, ...mapNodes.works].includes(id),
          )
        : unread;
      value = visibleUnread;
      extra = visibleUnread;
    }
    const independentText =
      row.id === "map" && descriptor.id === "unread-nodes"
        ? [
            getString("map-ring-undated"),
            // The Layout, Lines and Years menus in the Map's corner, in menu
            // order.
            getString("map-layout-rings"),
            ...(["rings", "free"] as const).flatMap((layout) =>
              nativeUnreadLabelPaint(getString(`map-layout-${layout}`)),
            ),
            // Zotero gives a heading a native label and a radio entry none.
            getString("map-lines-label"),
            ...(
              [
                ["motion", "dynamic", "static"],
                ["style", "point", "comet", "arrows"],
                ["color", "aurora", "ice"],
              ] as const
            ).flatMap(([heading, ...entries]) => [
              ...nativeUnreadLabelPaint(getString(`map-lines-${heading}`)),
              ...entries.map((entry) => getString(`map-lines-${entry}`)),
            ]),
            // The button's own caption, which stands after its menu.
            nativeLabelContent,
            getString("map-lines-label"),
            // The Years menu, built like Lines.
            getString("map-years-label"),
            getString("map-years-show"),
            getString("map-years-hide"),
            nativeLabelContent,
            getString("map-years-label"),
            // Gecko exposes the empty alt of the two signs in CSSOM.
            "::before:-moz-alt-content",
            "::before:-moz-alt-content",
            ...(mapNodes &&
            unread.some((id) =>
              [...mapNodes.seeds, ...mapNodes.works].includes(id),
            )
              ? [getString("result-filter-new")]
              : []),
            ...(options.membershipKnown === false
              ? []
              : [getString("reference-center-filter-local")]),
            getString("map-scale-cited-by"),
            getString("map-scale-none"),
            getString("map-scale-max", { args: { count: 1 } }),
            getString("map-scale-max", { args: { count: 3 } }),
          ]
        : undefined;
    const independentMarks =
      row.id === "collection-badges"
        ? directlyMonitored
          ? ["monitoring-eye"]
          : []
        : undefined;
    fields.push({
      id: descriptor.id,
      ...(independentMarks ? { independentMarks } : {}),
      ...(independentText ? { independentText } : {}),
      ...(mapNodes && descriptor.id === "unread-nodes"
        ? {
            mapArtworkExpected: expectedMapArtwork(
              mapNodes,
              unread,
              options.membershipKnown,
            ),
          }
        : {}),
      paths:
        row.id === "collection-badges"
          ? []
          : mapNodes
            ? paths.filter((path) =>
                mapNodes.seeds.includes(path === PAPER_A ? "W9001" : "W9002"),
              )
            : paths,
      marker: false,
      ...(row.id !== "read-api" ? { qualificationPaint: [] } : {}),
      ...(row.id === "center-sidebar" ||
      row.id === "center-filter" ||
      (row.id === "map" && descriptor.id === "unread-count")
        ? { sharedQualificationPaint: [] }
        : {}),
      ...(row.id === "center-sidebar" ? { sharedText: [] } : {}),
      ...(row.id === "center-filter"
        ? { sharedText: expectedCenterFilterPaint(cards, filter) }
        : {}),
      actionsEnabled,
      value,
      ...(extra ? { extra } : {}),
    });
  }
  return fields;
}

function expectedUnavailable(
  row: UnreadView,
  field: ObservedField,
): ObservedField {
  return {
    ...field,
    marker: "unavailable",
    ...(field.id === "sidebar-unread-filter"
      ? {
          qualificationPaint: [
            [
              getString("map-unread-unavailable", {
                args: { label: unreadFilterLabel(row) },
              }).trim(),
            ],
          ],
        }
      : {}),
    ...(field.mapArtworkExpected
      ? {
          mapArtworkExpected: {
            ...field.mapArtworkExpected,
            required: field.mapArtworkExpected.required.filter(
              (slot) =>
                !slot.startsWith("map-alert-glow:") &&
                slot !== "map-mark:unread",
            ),
          },
        }
      : {}),
    // The legend names no light that no work has.
    ...(field.independentText
      ? {
          independentText: field.independentText.filter(
            (text) => text !== getString("result-filter-new"),
          ),
        }
      : {}),
    actionsEnabled: false,
    value:
      (row.id === "map" && field.id === "unread-nodes") ||
      (row.id === "center-detail" && field.id === "cards") ||
      field.id.endsWith("-latest")
        ? []
        : field.id === "sidebar-unread-filter"
          ? [(field.value as string[])[0]!]
          : row.id === "center-sidebar" && field.value === "selected"
            ? "selected"
            : undefined,
    ...(row.id === "center-filter" ? { sharedText: [] } : {}),
    ...(field.extra
      ? {
          extra:
            row.id === "collection-badges"
              ? ["Fixture collection"]
              : row.id === "center-sidebar"
                ? // Without the number, which nobody knows.
                  [...field.extra.slice(0, 2), ...field.extra.slice(-2)]
                : [],
        }
      : {}),
  };
}
/** A disabled button keeps its paint; its strength alone is reduced. */
function expectedDisabledActions(field: ObservedField): ObservedField {
  return {
    ...field,
    actionsEnabled: false,
    value: Array.isArray(field.value)
      ? (field.value.map((value) =>
          typeof value === "object" && "controls" in value
            ? {
                ...value,
                controls: (value as CardState).controls.map(([label]) => [
                  label,
                  false,
                ]),
              }
            : value,
        ) as VisualValue)
      : field.value,
  };
}
/** The views whose values stay as they are, without a mark, while the store writes:
 * there only the paper being checked has one (user decision 2026-12-26). */
const unmarkedWhileWriting = ["column", "collection-badges"];
/** The views whose actions work on the kept values while these are updating. */
const usableWhileUpdating = [
  "center-sidebar",
  "center-detail",
  "center-filter",
];
function expectedUpdating(
  row: UnreadView,
  field: ObservedField,
): ObservedField {
  if (unmarkedWhileWriting.includes(row.id)) return field;
  return {
    ...(usableWhileUpdating.includes(row.id)
      ? field
      : expectedDisabledActions(field)),
    marker: "updating",
    ...(field.id.endsWith("-latest") ? { value: [] } : {}),
  };
}
// Compare every token in each region against the independently specified
// full marker paintings. The only alternatives are the allowed qualification
// forms and locations: a shared marker, local marker, or map node markers.
function comparePresentation(
  actual: Presentation,
  expected: Presentation,
  reason: string,
) {
  assert.sameMembers(
    actual.map((field) => field.id),
    expected.map((field) => field.id),
    reason + " field inventory",
  );
  assert.equal(actual.length, expected.length, reason + " field multiplicity");
  for (const field of expected) {
    const observation = actual.find((candidate) => candidate.id === field.id);
    assert.exists(observation, reason + " " + field.id + " observation");
    const {
      marker,
      qualificationPaint,
      sharedQualificationPaint,
      mapArtwork,
      ...content
    } = observation!;
    const {
      marker: expectedMarker,
      qualificationPaint: expectedLocal,
      sharedQualificationPaint: expectedShared,
      mapArtworkExpected,
      ...expectedContent
    } = field;
    const message = reason + " " + field.id;
    compareMapArtwork(mapArtwork, mapArtworkExpected, message);
    // Structural partitions stay in the comparison. None of their text,
    // geometry, counts or controls is inferred from the availability marker.
    assert.deepEqual(
      content,
      expectedContent,
      message + " complete ordinary presentation",
    );
    const kinds =
      expectedMarker === "unavailable"
        ? (["unavailable", "updating"] as const)
        : expectedMarker === "updating"
          ? (["updating"] as const)
          : ([false] as const);
    assert.include(kinds, marker, message + " visible qualification");
    const mapField = expected.find(
      (candidate) => candidate.id === "unread-nodes",
    );
    const nodeCount =
      mapField?.mapArtworkExpected?.required.filter((slot) =>
        slot.startsWith("map-node-body:"),
      ).length ?? 0;
    const compareRegion = (
      paint: ObservedField["qualificationPaint"],
      specified: ObservedField["qualificationPaint"],
      mapNodes: boolean,
      name: string,
    ) => {
      if (!specified) {
        assert.isUndefined(
          paint,
          message + " " + name + " has no render region",
        );
        return;
      }
      if (specified.length) {
        assert.deepEqual(
          paint,
          specified,
          message + " " + name + " exact marker paint",
        );
        return;
      }
      assert.isArray(paint, message + " " + name + " paint recorded");
      const count = paint!.length;
      assert.include(
        expectedMarker ? (mapNodes ? [0, 1, nodeCount] : [0, 1]) : [0],
        count,
        message + " " + name + " marker multiplicity",
      );
      const nativeLabel =
        name === "local" &&
        field.id === "unread-count" &&
        Boolean(expectedShared);
      const allowed = kinds.flatMap((kind) =>
        kind ? qualificationChoices(kind, nativeLabel) : [],
      );
      for (const tokens of paint!)
        assert.deepInclude(
          allowed,
          tokens,
          message + " " + name + " exact marker paint",
        );
    };
    compareRegion(
      qualificationPaint,
      expectedLocal,
      field.id === "unread-nodes",
      "local",
    );
    compareRegion(
      sharedQualificationPaint,
      expectedShared,
      Boolean(mapField),
      "shared",
    );
    if (expectedMarker && expectedLocal)
      assert.isAbove(
        (qualificationPaint?.length ?? 0) +
          (sharedQualificationPaint?.length ?? 0),
        0,
        message + " actual qualification paint present",
      );
  }
}
function matchesPresentation(
  actual: Presentation,
  expected: Presentation,
): boolean {
  try {
    comparePresentation(actual, expected, "whole presentation");
    return true;
  } catch {
    return false;
  }
}
function assertPresentation(
  row: UnreadView,
  view: MountedView,
  expected: Presentation,
  reason: string,
) {
  comparePresentation(
    view.observe().fields,
    expected,
    row.id + " whole unread presentation: " + reason,
  );
}
async function expectFresh(
  store: TrackerStore,
  row: UnreadView,
  view: MountedView,
  underShownFilter = false,
) {
  const shownFilter = underShownFilter ? view.shownFilter?.() : undefined;
  if (shownFilter !== undefined)
    assert.include(
      row.filters,
      shownFilter,
      row.id + " shows an offered filter",
    );
  const expected = await expectedCurrent(store, row, view, { shownFilter });
  assertPresentation(row, view, expected, "successful current read");
  return expected;
}
async function waitGate<T>(
  entered: Promise<T>,
  message = "expected gate was never reached",
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      entered,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), 5000);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// A real CSSOM fixture in the same Zotero runner, independent of the
// production gateway seams. It verifies the collector's entire ordered
// stream, including multiplicity and unsupported rendering forms.
const collectorFixtureTitle =
  "X-4 collector collects locally visible descendants, generated marks and every supported graphic";
function collectorFixture() {
  const window = Zotero.getMainWindow();
  const doc = window.document;
  const html = (tag: string) =>
    doc.createElementNS("http://www.w3.org/1999/xhtml", tag) as HTMLElement;
  const root = html("div");
  root.id = "x4-collector-fixture";
  root.style.cssText = "position:fixed;left:-1000px;width:300px";
  const add = (parent: Element, text: string, style?: string) => {
    const child = html("span");
    child.textContent = text;
    if (style) child.style.cssText = style;
    parent.append(child);
    return child;
  };
  const stylesheet = html("style");
  stylesheet.textContent =
    "#x4-collector-fixture .generated::before {content:'0'}" +
    "#x4-collector-fixture .generated::after {content:'';border:2px solid currentColor;border-radius:50%}" +
    "#x4-collector-fixture .hidden-wrapper::before {visibility:visible;content:'restored pseudo'}";
  root.append(stylesheet);
  add(root, "start");
  const hidden = add(root, "hidden parent", "visibility:hidden");
  hidden.className = "hidden-wrapper";
  add(hidden, "restored child", "visibility:visible");
  add(hidden, "still hidden");
  const display = add(root, "display none", "display:none");
  add(
    display,
    "not painted by display override",
    "display:inline;visibility:visible",
  );
  const opacity = add(root, "zero opacity", "opacity:0");
  add(
    opacity,
    "not painted by opacity override",
    "opacity:1;visibility:visible",
  );
  const overridden = add(
    root,
    "hidden attribute overridden",
    "display:inline !important",
  );
  overridden.setAttribute("hidden", "true");
  const aria = add(root, "aria-hidden text");
  aria.setAttribute("aria-hidden", "true");
  aria.setAttribute("title", "tooltip not painted");
  const generated = add(root, "generated");
  generated.className = "generated";
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", "30");
  svg.setAttribute("height", "30");
  const shapes: [string, Record<string, string>, string][] = [
    ["path", { d: "M0 0L5 5" }, "path:M0 0L5 5"],
    ["circle", { cx: "5", cy: "5", r: "2" }, "circle:5:5:2"],
    ["ellipse", { cx: "8", cy: "8", rx: "2", ry: "3" }, "ellipse:8:8:2:3"],
    ["line", { x1: "1", x2: "2", y1: "3", y2: "4" }, "line:1:2:3:4"],
    ["rect", { x: "1", y: "2", width: "3", height: "4" }, "rect:1:2:3:4"],
    ["polygon", { points: "0,0 1,2 3,0" }, "polygon:0,0 1,2 3,0"],
    ["polyline", { points: "1,1 2,2 3,1" }, "polyline:1,1 2,2 3,1"],
  ];
  const defs = doc.createElementNS(SVG_NS, "defs");
  const resource = doc.createElementNS(SVG_NS, "circle");
  resource.setAttribute("r", "99");
  defs.append(resource);
  svg.append(defs);
  for (const [tag, attributes] of shapes) {
    const shape = doc.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes))
      shape.setAttribute(name, value);
    svg.append(shape);
  }
  root.append(svg);
  const marker = add(root, "Unavailable");
  marker.setAttribute("data-unread-marker", "true");
  add(root, "repeat");
  add(root, "repeat");
  doc.documentElement!.append(root);
  try {
    const paint = observePaint(root, window);
    const after = expectedBadgeGraphic("::after", 2, "currentColor");
    assert.deepEqual(
      paint.content,
      [
        "start",
        "::before:" + JSON.stringify("restored pseudo"),
        "restored child",
        "hidden attribute overridden",
        "aria-hidden text",
        '::before:"0"',
        "generated",
        after,
        ...shapes.map((shape) => shape[2]),
        "repeat",
        "repeat",
      ],
      "complete ordered visible content includes overrides, pseudo graphics, and repeated text",
    );
    assert.deepEqual(
      paint.qualifications,
      [["Unavailable"]],
      "qualification content is collected as its own exact region",
    );
    assert.deepEqual(
      paint.graphics.map((graphic) => graphic.token),
      [after, ...shapes.map((shape) => shape[2])],
      "all graphical contributions are recorded in order",
    );
    const unsupported = doc.createElementNS(SVG_NS, "use");
    svg.append(unsupported);
    assert.throws(
      () => observePaint(root, window),
      "unsupported SVG presentation form: use",
      "unimplemented SVG reference fails explicitly",
    );
  } finally {
    root.remove();
  }
}

describe("T1-T3 unread generation contract", function () {
  this.timeout(120000);
  let library: ReturnType<typeof fakeLibrary>;
  let f: Fixture;
  let raw: TrackerStore;
  let lastFixtureRead: FixtureRead;
  let gateway: Gateway;
  let opened: MountedView[];
  const releases: (() => void)[] = [];
  let failRead: Input | "all" | undefined;
  let emptySnapshot = false;
  let heldRead:
    | {
        input: Input;
        entered: ReturnType<typeof deferred>;
        release: ReturnType<typeof deferred>;
        failure?: Error;
      }
    | undefined;
  let inFlight = 0;
  let maximumInFlight = 0;
  let failedReads = 0;
  let summaryReads = 0;
  let summaryReadsInFlight = 0;
  let maximumSummaryReadsInFlight = 0;
  let requestedCards: ObjectPath[];
  let reverseCardRows: boolean;
  let oldGetAll: typeof Zotero.Items.getAll;
  let oldGet: typeof Zotero.Items.get;
  let oldGetAsync: typeof Zotero.Items.getAsync;
  let oldCollection: typeof Zotero.Collections.get;
  let oldCollectionByKey: typeof Zotero.Collections.getByLibraryAndKey;
  let oldByParent: typeof Zotero.Collections.getByParent;
  const globals = globalThis as unknown as Record<string, unknown>;
  let oldAddon: unknown;
  let oldToolkit: unknown;
  let relationships: RelationshipService;
  let includeSecondMapNode: boolean;

  it(collectorFixtureTitle, collectorFixture);

  beforeEach(async function () {
    if (this.currentTest?.title === collectorFixtureTitle) return;
    library = fakeLibrary();
    // Observe the same static graph presentation across generations.
    library.prefs.set("extensions.zotero.zoterocraft.mapLines", "arrows");
    library.prefs.set("extensions.zotero.zoterocraft.mapScope", "all");
    oldGetAll = Zotero.Items.getAll;
    oldGet = Zotero.Items.get;
    oldGetAsync = Zotero.Items.getAsync;
    oldCollection = Zotero.Collections.get;
    oldCollectionByKey = Zotero.Collections.getByLibraryAndKey;
    oldByParent = Zotero.Collections.getByParent;
    const collection = {
      id: 201,
      libraryID: 1,
      key: "CCCC3333",
      name: "Fixture collection",
      parentID: false,
      getChildItems: () => library.items,
    } as unknown as Zotero.Collection;
    library.items.forEach((item) => {
      item.getCollections = () => [201];
    });
    Zotero.Collections.get = ((id: number) =>
      id === 201 ? collection : false) as typeof oldCollection;
    Zotero.Collections.getByLibraryAndKey = ((
      libraryID: number,
      key: string,
    ) =>
      libraryID === 1 && key === collection.key
        ? collection
        : false) as typeof oldCollectionByKey;
    Zotero.Collections.getByParent = (() => []) as typeof oldByParent;
    Zotero.Items.getAll = (async (
      _libraryID,
      _onlyTopLevel,
      _includeDeleted,
      asIDs,
    ) =>
      asIDs
        ? library.items.map((item) => item.id)
        : library.items) as typeof oldGetAll;
    Zotero.Items.get = ((id: number) =>
      library.items.find((item) => item.id === id) || false) as typeof oldGet;
    Zotero.Items.getAsync = (async (ids: number | number[]) =>
      Array.isArray(ids)
        ? library.items.filter((item) => ids.includes(item.id))
        : library.items.find((item) => item.id === ids) ||
          false) as typeof oldGetAsync;
    oldAddon = globals.addon;
    oldToolkit = globals.ztoolkit;
    const instance = pluginInstance()!;
    includeSecondMapNode = true;
    relationships = new RelationshipService(
      new OpenAlexRelationshipReader(async (query) => {
        const work = (id: string) => ({
          id,
          title: id,
          doi:
            id === "W9001"
              ? "https://doi.org/" + a.doi
              : id === "W9002"
                ? "https://doi.org/" + b.doi
                : null,
          referenced_works: ["W1", "W2", "W3"].includes(id)
            ? ["W9001", "W9002"]
            : [],
          cited_by_count: id === "W9001" || id === "W9002" ? 3 : 0,
        });
        if (query.kind === "work")
          return work(
            query.target.kind === "id"
              ? query.target.value
              : query.target.value === a.doi
                ? "W9001"
                : "W9002",
          );
        if (query.kind === "citing") {
          const ids =
            includeSecondMapNode && ["W9001", "W9002"].includes(query.id)
              ? ["W1", "W2", "W3", query.id === "W9001" ? "W9002" : "W9001"]
              : ["W1", "W2", "W3"];
          return {
            results: ids.map(work),
            meta: { count: ids.length, next_cursor: null },
          };
        }
        return { results: query.ids.map(work) };
      }),
    );
    globals.addon = {
      ...instance,
      api: {},
      data: { ...instance.data, relationships },
    };
    globals.ztoolkit = instance.data.ztoolkit;
    opened = [];
    failRead = undefined;
    emptySnapshot = false;
    heldRead = undefined;
    inFlight = maximumInFlight = failedReads = summaryReads = 0;
    summaryReadsInFlight = maximumSummaryReadsInFlight = 0;
    requestedCards = [];
    reverseCardRows = false;
    f = await fixture();
    f.environment.onStoreOpened = (store) => {
      // Keep original methods as the independent oracle. Wrap only the
      // gateway's real underlying store methods for failure/ordering control.
      raw = Object.create(store);
      for (const name of ["summaries", "collections", "citations"] as const) {
        const read = store[name].bind(store);
        Object.defineProperty(raw, name, { value: read });
        const wrap = async (...args: [ObjectPath]) => {
          if (name === "summaries") {
            summaryReads++;
            summaryReadsInFlight++;
            maximumSummaryReadsInFlight = Math.max(
              maximumSummaryReadsInFlight,
              summaryReadsInFlight,
            );
          }
          if (name === "citations") requestedCards.push(args[0]);
          try {
            const value = await (
              read as (path: ObjectPath) => Promise<unknown[]>
            )(...args);
            if (heldRead?.input === name) {
              const hold = heldRead;
              inFlight++;
              maximumInFlight = Math.max(maximumInFlight, inFlight);
              hold.entered.resolve();
              try {
                await hold.release.promise;
                if (hold.failure) throw hold.failure;
              } finally {
                inFlight--;
              }
            }
            if (failRead === name || failRead === "all") {
              failedReads++;
              throw new Error("injected " + name + " failure");
            }
            return name === "citations" && reverseCardRows
              ? [...value].reverse()
              : value;
          } finally {
            if (name === "summaries") summaryReadsInFlight--;
          }
        };
        Object.defineProperty(store, name, { value: wrap, configurable: true });
      }
    };
    gateway = (await running(f)) as Gateway;
    assert.exists(raw, "raw must exist");
    await gateway.write({
      papers: [
        { path: PAPER_A, coverage: supported(a.doi, "W9001", day(2)) },
        { path: PAPER_B, coverage: supported(b.doi, "W9002", day(2)) },
      ],
    });
  });

  afterEach(async function () {
    if (this.currentTest?.title === collectorFixtureTitle) return;
    for (const release of releases.splice(0)) release();
    for (const view of opened.reverse()) view.dispose();
    disposeCitationCenter();
    disposeCollectionTreeCitationBadges();
    try {
      await relationships?.dispose();
      await cleanupRuntime();
    } finally {
      Zotero.Items.getAll = oldGetAll;
      Zotero.Items.get = oldGet;
      Zotero.Items.getAsync = oldGetAsync;
      Zotero.Collections.get = oldCollection;
      Zotero.Collections.getByLibraryAndKey = oldCollectionByKey;
      Zotero.Collections.getByParent = oldByParent;
      globals.addon = oldAddon;
      globals.ztoolkit = oldToolkit;
      library.restore();
    }
  });

  async function mount(
    row: UnreadView,
    requirePositive = true,
    papers: readonly ObjectPath[] = [PAPER_A, PAPER_B],
  ) {
    const view = await row.open({ paper: PAPER_A, papers });
    trackScope(view, papers);
    opened.push(view);
    view.show();
    if (row.filters.length)
      view.filter(
        row.filters.find(
          (filter) => filter === "all" || filter === "monitored",
        ) ?? row.filters[0],
      );
    await view.settled();
    lastFixtureRead = await captureFixtureRead(raw);
    if (!emptySnapshot) {
      await expectFresh(raw, row, view);
      assertIndependent(row, view);
      if (requirePositive) {
        const summaries = await raw.summaries();
        assert.isTrue(
          summaries.some((paper) => paper.unreadCount > 0),
          row.id + " fixture contains a positive unread count",
        );
      }
    }
    return view;
  }

  function hold(input: Input, failure?: Error) {
    const gate = { input, entered: deferred(), release: deferred(), failure };
    heldRead = gate;
    releases.push(gate.release.resolve);
    return gate;
  }

  // The native column's existing public data provider and renderer suffice.
  // Mounting it in production solely for the test matrix would duplicate
  // Zotero's own normal caller.
  function columnAdapter(): UnreadView {
    return {
      id: "column",
      fields: expectedFields.column.map(([id, kind, inputs]) => ({
        id,
        kind,
        inputs,
      })),
      filters: [],
      open() {
        const doc = Zotero.getMainWindow().document;
        return Promise.resolve({
          show() {},
          hide() {},
          select() {},
          filter() {},
          dispose() {},
          settled: () => boundary().whenUnreadViewSettled(undefined, "column"),
          observe() {
            return {
              independent: null,
              fields: library.items.map((item, index) => {
                const data = citationStatusData(item);
                const cell = renderStatusCell(doc, data);
                // Mount the real rendered cell while sampling CSSOM so a
                // generated count cannot disappear merely because the cell
                // would otherwise be detached from its document.
                const frame = doc.createElementNS(
                  "http://www.w3.org/1999/xhtml",
                  "div",
                ) as HTMLElement;
                frame.style.cssText =
                  "position:fixed;left:-1000px;width:100px;height:30px";
                frame.append(cell);
                doc.documentElement!.append(frame);
                let paint: Paint;
                try {
                  paint = observePaint(cell, Zotero.getMainWindow());
                } finally {
                  frame.remove();
                }
                return {
                  id: index ? "b-count" : "a-count",
                  paths: [index ? PAPER_B : PAPER_A],
                  ...qualificationObservation(paint),
                  actionsEnabled: false,
                  value: paint.content.length ? paint.content : undefined,
                };
              }),
            };
          },
        });
      },
    };
  }
  // Use the actual source-owned API, including its revision and results.
  function readApiAdapter(): UnreadView {
    return {
      id: "read-api",
      filters: [],
      fields: expectedFields["read-api"].map(([id, kind, inputs]) => ({
        id,
        kind,
        inputs,
      })),
      open() {
        const instance = globals.addon as {
          api: { trackerRead?: TrackerReadAPI };
        };
        let dispose = startTrackerReadRuntime(() => {});
        let api = instance.api.trackerRead!;
        const signal = createZoteroAbortController().signal;
        let selected = PAPER_A;
        let shown = false;
        let revision: ReturnType<typeof api.stamp> | undefined;
        let fields: ObservedField[] = [];
        let work: Promise<void> | undefined;
        let pending = false;
        let readError: unknown;
        function unavailableFields(): ObservedField[] {
          return ["a-count", "b-count", "cards"].map((id, index) => ({
            id,
            paths: [index === 0 ? PAPER_A : index === 1 ? PAPER_B : selected],
            marker: "unavailable",
            actionsEnabled: false,
            value: undefined,
          }));
        }
        function read() {
          fields = unavailableFields();
          let stamp: ReturnType<typeof api.stamp>;
          try {
            stamp = api.stamp();
          } catch (error) {
            assert.include(
              ["STATE_CHANGED", "PROVIDER_UNAVAILABLE"],
              (error as { code: string }).code,
              '["STATE_CHANGED", "PROVIDER_UNAVAILABLE"] must include (error as { code: string }).code',
            );
            revision = undefined;
            return Promise.resolve();
          }
          revision = stamp;
          const requestedPath = selected;
          const item = requestedPath === PAPER_A ? a : b;
          const submittedGeneration = access.trackerStoreRevision();
          const query = (q: TrackerReadQuery) =>
            api
              .read(q, stamp, signal, 1024 * 1024, () => {})
              .then((response) => {
                assert.deepEqual(
                  response.revision,
                  stamp,
                  "actual API response retains the requested revision",
                );
                assert.equal(
                  access.trackerStoreRevision(),
                  submittedGeneration,
                  "an API read released after invalidation must reject rather than return stale values",
                );
                return response;
              });
          const rows = query({ kind: "records", offset: 0, limit: 20 }).then(
            ({ result }) => {
              const records = (
                result as {
                  rows: {
                    item: { key: string };
                    history: { unreadCitations: number };
                  }[];
                }
              ).rows;
              assert.sameMembers(
                records.map((row) => row.item.key),
                [a.key, b.key],
                "read API returned exactly the fixture paper membership",
              );
              assert.equal(
                records.length,
                2,
                "read API returned no duplicate paper rows",
              );
              for (const [index, paper] of [a, b].entries()) {
                const row = records.find((r) => r.item.key === paper.key);
                assert.exists(row, paper.key + " API record");
                fields[index] = {
                  ...fields[index],
                  marker: false,
                  value: row!.history.unreadCitations,
                };
              }
            },
          );
          const relations = query({
            kind: "relations",
            item: { libraryID: item.libraryID, key: item.key },
            direction: "citations",
            offset: 0,
            limit: 20,
          }).then(({ result }) => {
            assert.propertyVal(
              result,
              "state",
              "present",
              'Expected propertyVal for result, "state", "present"',
            );
            fields[2] = {
              ...fields[2],
              paths: [requestedPath],
              marker: false,
              value: (
                result as { edges: { citingWorkId: string; unread: boolean }[] }
              ).edges
                .map((edge): [string, boolean] => [
                  edge.citingWorkId,
                  edge.unread,
                ])
                .sort(),
            };
          });
          return Promise.all(
            [rows, relations].map((request) =>
              request.catch((error: unknown) => {
                const code = (error as { code?: string }).code;
                if (code !== "STATE_CHANGED" && code !== "PROVIDER_UNAVAILABLE")
                  throw error;
              }),
            ),
          ).then(() => undefined);
        }
        function start() {
          pending = true;
          work = read().finally(() => {
            pending = false;
          });
          void work.catch((error) => {
            readError = error;
          });
        }
        return Promise.resolve({
          show() {
            shown = true;
            start();
          },
          hide() {
            shown = false;
          },
          select(path) {
            selected = path;
            if (shown) start();
          },
          refreshReadSource() {
            dispose();
            dispose = startTrackerReadRuntime(() => {});
            api = instance.api.trackerRead!;
            readError = undefined;
          },
          filter() {},
          dispose() {
            dispose();
          },
          async settled() {
            await work;
            if (shown) {
              start();
              await work;
            }
          },
          observe() {
            // A read API has no rendered cache. Request the new revision
            // through the public API when its stamp changes; a real rejected
            // read is recorded by read(), not masked by availability metadata.
            try {
              if (
                !pending &&
                JSON.stringify(api.stamp()) !== JSON.stringify(revision)
              )
                start();
            } catch (error) {
              assert.include(
                ["STATE_CHANGED", "PROVIDER_UNAVAILABLE"],
                (error as { code: string }).code,
                "actual API stamp rejection",
              );
              if (!pending && revision !== undefined) start();
            }
            if (readError) throw readError;
            return { fields, independent: null };
          },
        });
      },
    };
  }
  // All four Center surfaces can use their real native window, selection
  // controls, and filter commands. Only the idle promise is a production
  // observation seam; test mounting and DOM inspection stay here.
  function centerAdapter(id: string): UnreadView {
    const map = id === "map";
    const sidebar = id === "center-sidebar";
    return {
      id,
      fields: expectedFields[id].map(([name, kind, inputs]) => ({
        id: name,
        kind,
        inputs,
      })),
      filters: map
        ? [...MAP_FILTER_CHOICES]
        : sidebar
          ? ["monitored", "unread"]
          : ["all", "new", "in-library", "not-in-library"],
      async open(options) {
        if (map) includeSecondMapNode = options.papers.includes(PAPER_B);
        let win: Window | undefined;
        const observer = {
          observe(subject: unknown, topic: string) {
            if (topic !== "domwindowopened") return;
            const candidate = subject as Window;
            const loaded = () => {
              if (
                candidate.document.documentURI ===
                windowAddress("citationCenter")
              )
                win = candidate;
            };
            candidate.addEventListener("load", loaded, { once: true });
            loaded();
          },
        };
        Services.ww.registerNotification(observer);
        try {
          await showCitationCenter({
            focusedItem: library.items[0],
            sidebarFilter: "monitored",
            view: map ? "citations-map" : "citations",
            newWindow: true,
          });
          const deadline = Date.now() + 5000;
          while (
            !win?.document.getElementById("citation-center-layout") &&
            Date.now() < deadline
          )
            await new Promise<void>((resolve) => setTimeout(resolve, 20));
          assert.exists(
            win?.document.getElementById("citation-center-layout"),
            "real Center window opened",
          );
          if (!sidebar && !map) {
            // The shell opens before the selected paper's filter can act on a list.
            await until(() => {
              const filter = win!.document.querySelector<XULMenuListElement>(
                "[data-center-filter]",
              );
              return Boolean(filter && !filter.disabled);
            }, "the selected paper's citation filter is enabled");
          }
          if (map) {
            const icon = win!.document.querySelector<HTMLImageElement>(
              "[data-map-fullscreen] img",
            );
            assert.exists(icon, "Map expand icon is mounted");
            await icon!.decode();
          }
        } catch (error) {
          win?.close();
          throw error;
        } finally {
          Services.ww.unregisterNotification(observer);
        }
        const window = win!;
        const doc = window.document;
        if (sidebar) {
          for (const suffix of ["all", "unread"])
            assert.exists(
              doc.getElementById("citation-center-filter-" + suffix),
              'doc.getElementById("citation-center-filter-" + suffix) must exist',
            );
        } else {
          const candidates = [
            ...doc.querySelectorAll("[data-center-filter] menuitem"),
          ]
            .filter(
              (entry) =>
                !entry.hasAttribute("hidden") ||
                entry.getAttribute("hidden") === "false",
            )
            .map((entry) => entry.getAttribute("value"));
          assert.sameMembers(
            candidates,
            map
              ? MAP_FILTER_CHOICES.map((filter) => "map-" + filter)
              : ["all", "new", "in-library", "not-in-library"],
            "actual offered filter choices",
          );
        }
        const detail = () => doc.getElementById("citation-center-paper-detail");
        const host = () =>
          sidebar
            ? doc.getElementById("citation-center-paper-list")
            : map
              ? doc.getElementById("citation-center-map")
              : detail();
        const rowFor = (key: string) =>
          doc.querySelector<HTMLButtonElement>(
            `[data-citation-center-paper-key$="${key}"]`,
          );
        const observeField = (
          fieldId: string,
          element: Element | null | undefined,
          paths: readonly ObjectPath[],
          value: VisualValue,
          extra?: string[],
          control = false,
          markerHost = host(),
          independentText?: string[],
          mapArtwork?: readonly MapGraphic[],
        ): ObservedField => {
          const nativeLabel = fieldId === "unread-count";
          const sidebarFilter = fieldId === "sidebar-unread-filter";
          const local = nativeLabel
            ? observeNativeUnreadLabel(element, window)
            : observePaint(element, window, {
                rootFrameIsStructural: sidebarFilter,
              });
          // These are disjoint structural regions. Sidebar rows are each
          // compared in their own field; any text outside those rows remains
          // a shared observation. Other Center hosts are observed by their
          // corresponding detail/map adapter as well.
          const shared =
            markerHost !== element
              ? observePaint(markerHost, window, {
                  separate: sidebar
                    ? [rowFor(a.key), rowFor(b.key)]
                    : undefined,
                })
              : undefined;
          if (sidebar && shared) {
            const scope = markerHost?.closest(
              '[data-feedback-scope="sidebar"]',
            );
            for (const marker of scope?.querySelectorAll(
              '[role="status"][data-unread-marker]',
            ) ?? []) {
              if (markerHost?.contains(marker)) continue;
              shared.qualifications.push(
                ...observePaint(marker, window).qualifications,
              );
            }
          }
          const sharedText =
            id === "center-filter"
              ? observePaint(markerHost, window).content
              : sidebar
                ? (shared?.content ?? [])
                : undefined;
          return {
            id: fieldId,
            paths,
            ...qualificationObservation(local, shared, nativeLabel),
            value: sidebarFilter ? local.content : value,
            actionsEnabled: control
              ? Boolean(
                  element &&
                  visible(element, window) &&
                  !element.hasAttribute("disabled"),
                )
              : [
                  ...(element?.querySelectorAll<HTMLButtonElement>(
                    "[data-citation-read-action]",
                  ) ?? []),
                ].some((button) => visible(button, window) && !button.disabled),
            ...(extra ? { extra } : {}),
            ...(independentText ? { independentText } : {}),
            ...(mapArtwork ? { mapArtwork } : {}),
            ...(sharedText ? { sharedText } : {}),
          };
        };
        // Compare the complete label paint without recovering its count.
        const label = (element: Element | null | undefined) => {
          const paint = observeNativeUnreadLabel(element, window);
          return paint.content.length ? paint.content : undefined;
        };
        const sidebarMark = (element: Element | null, path: ObjectPath) => {
          if (!element || !visible(element, window)) return undefined;
          if (selected() === path && element.matches('[aria-current="true"]'))
            return "selected";
          const title = element.querySelector(
            "[data-citation-center-paper-title]",
          )!;
          return window.getComputedStyle(title)!.fontWeight === "600"
            ? "emphasized"
            : undefined;
        };
        const selected = () =>
          doc
            .documentElement!.getAttribute("data-citation-selected-key")
            ?.endsWith(b.key)
            ? PAPER_B
            : PAPER_A;
        const mounted: MountedView = {
          window,
          ...(!sidebar
            ? {
                shownFilter: () =>
                  doc
                    .querySelector<XULMenuListElement>("[data-center-filter]")!
                    .value.replace(/^map-/, ""),
              }
            : {}),
          show() {
            window.restore();
            window.focus();
          },
          hide() {
            window.minimize();
          },
          select(path) {
            rowFor(path === PAPER_A ? a.key : b.key)?.click();
          },
          filter(filter) {
            if (sidebar)
              doc
                .querySelector<HTMLButtonElement>(
                  "#citation-center-filter-" +
                    (filter === "monitored" ? "all" : filter),
                )
                ?.click();
            else {
              const control = doc.querySelector<XULMenuListElement>(
                "[data-center-filter]",
              )!;
              control.value = map ? "map-" + filter : filter;
              const event = doc.createEvent("Event");
              event.initEvent("command", true, true);
              control.dispatchEvent(event);
            }
          },
          async settled() {
            if (id === "center-filter")
              await boundary().whenUnreadViewSettled(window, "center-detail");
            await boundary().whenUnreadViewSettled(window, id);
          },
          dispose() {
            window.close();
          },
          watchObsoletePublication(expected) {
            const violations: string[] = [];
            const attributes = [
              "data-unread-availability",
              "class",
              "data-citation-result-entry-id",
              "label",
              "disabled",
              "style",
            ];
            const initialHighlights = new Set(
              host()?.querySelectorAll("[data-map-node].map-unread") ?? [],
            );
            const initialCards = new Set(
              host()?.querySelectorAll("[data-citation-result-entry-id]") ?? [],
            );
            const inspect = (records: MutationRecord[]) => {
              if (!matchesPresentation(mounted.observe().fields, expected))
                violations.push(
                  "whole presentation departed before replacement read",
                );
              for (const record of records) {
                const target = record.target as Element;
                if (
                  record.type === "attributes" &&
                  record.attributeName === "data-unread-availability" &&
                  (record.oldValue === "current" ||
                    target.getAttribute("data-unread-availability") ===
                      "current")
                )
                  violations.push("authoritative availability painted");
                if (
                  record.type === "attributes" &&
                  record.attributeName === "class" &&
                  target.matches("[data-map-node]") &&
                  !initialHighlights.has(target) &&
                  (record.oldValue?.split(/\s+/).includes("map-unread") ||
                    target.classList.contains("map-unread"))
                )
                  violations.push("obsolete map unread class painted");
                if (
                  !map &&
                  record.attributeName === "data-citation-result-entry-id"
                )
                  violations.push("obsolete detail card identity painted");
                for (const node of Array.from(record.addedNodes)) {
                  if (!node || node.nodeType !== 1) continue;
                  const element = node as Element;
                  const selector = map
                    ? "[data-map-node].map-unread"
                    : "[data-citation-result-entry-id]";
                  if (
                    element.matches(selector + ", .map-alert-glow") ||
                    element.querySelector(selector + ", .map-alert-glow")
                  )
                    violations.push("obsolete unread content inserted");
                }
              }
              for (const card of host()?.querySelectorAll(
                "[data-citation-result-entry-id]",
              ) ?? [])
                if (!map && !initialCards.has(card))
                  violations.push("obsolete detail card published");
              for (const node of host()?.querySelectorAll(
                "[data-map-node].map-unread",
              ) ?? [])
                if (map && !initialHighlights.has(node))
                  violations.push("obsolete map highlight published");
            };
            const observer = new window.MutationObserver(inspect);
            observer.observe(host()!, {
              subtree: true,
              childList: true,
              attributes: true,
              attributeOldValue: true,
              attributeFilter: attributes,
            });
            return {
              assertNone() {
                inspect(observer.takeRecords());
                assert.isEmpty(
                  violations,
                  id + " never paints released obsolete read",
                );
              },
              stop() {
                observer.disconnect();
              },
            };
          },
          observe() {
            // The line of "updating" shows after a second: seen as after it.
            for (const line of doc.querySelectorAll(
              '[data-unread-marker="updating"]',
            ))
              for (const delay of line.getAnimations()) delay.finish();
            if (sidebar) {
              const aRow = rowFor(a.key);
              const bRow = rowFor(b.key);
              return {
                fields: [
                  observeField(
                    "a-count",
                    aRow,
                    aRow ? [PAPER_A] : [],
                    sidebarMark(aRow, PAPER_A),
                    observePaint(aRow, window).content,
                  ),
                  observeField(
                    "b-count",
                    bRow,
                    bRow ? [PAPER_B] : [],
                    sidebarMark(bRow, PAPER_B),
                    observePaint(bRow, window).content,
                  ),
                  observeField(
                    "sidebar-unread-filter",
                    doc.getElementById("citation-center-filter-unread"),
                    [PAPER_A, PAPER_B],
                    undefined,
                    undefined,
                    true,
                  ),
                ],
                independent: {
                  titles: [
                    ...doc.querySelectorAll(
                      "[data-citation-center-paper-title]",
                    ),
                  ].map((node) => node.textContent?.trim() ?? ""),
                },
              };
            }
            if (map) {
              const graph = graphPaint(observePaint(host(), window));
              const nodes = [
                ...(host()?.querySelectorAll("[data-map-node]") ?? []),
              ];
              const ids = nodes.map((node) =>
                node.getAttribute("data-map-node")!,
              );
              const paths = [
                ids.includes("W9001") && PAPER_A,
                ids.includes("W9002") && PAPER_B,
              ].filter((path): path is string => Boolean(path));
              const unread = nodes
                .filter(
                  (node) =>
                    visible(node, window) &&
                    node.classList.contains("map-unread"),
                )
                .map((node) => node.getAttribute("data-map-node")!);
              const glow = nodes
                .flatMap((node) =>
                  [...node.querySelectorAll(".map-alert-glow")]
                    .filter((mark) => visible(mark, window))
                    .map(() => node.getAttribute("data-map-node")!),
                )
                .sort();
              const filter = doc.querySelector(
                '[data-center-filter] menuitem[value="map-unread"]',
              );
              return {
                fields: [
                  observeField(
                    "unread-count",
                    filter,
                    paths,
                    label(filter),
                    undefined,
                    true,
                  ),
                  observeField(
                    "unread-nodes",
                    host(),
                    paths,
                    unread.sort(),
                    glow,
                    false,
                    host(),
                    graph.text,
                    graph.artwork,
                  ),
                ],
                independent: {
                  nodes: nodes.map((node) => {
                    // The outer group's first transform translates it to the
                    // layout position. Unread paint and animation are inside it.
                    const group = node as unknown as SVGGElement;
                    const position = group.transform.baseVal[0]?.matrix;
                    return {
                      id: node.getAttribute("data-map-node")!,
                      x: position?.e ?? NaN,
                      y: position?.f ?? NaN,
                    };
                  }),
                },
              };
            }
            const paths = [selected()];
            // The toolbar has the title of the open work in its name.
            const name =
              doc
                .querySelector(".cc-detail-toolbar")
                ?.getAttribute("aria-label") ?? "";
            const titles = [
              name.slice(
                getString("center-toolbar-label-paper", { args: { title: "" } })
                  .length,
              ),
            ];
            if (id === "center-filter") {
              const filter = doc.querySelector(
                '[data-center-filter] menuitem[value="new"]',
              );
              return {
                fields: [
                  observeField(
                    "unread-count",
                    filter,
                    paths,
                    label(filter),
                    undefined,
                    true,
                    detail(),
                  ),
                ],
                independent: { titles },
              };
            }
            const cards = [
              ...(detail()?.querySelectorAll<HTMLElement>(
                "[data-citation-result-entry-id]",
              ) ?? []),
            ].map((card) => ({
              work: card.dataset.citationResultEntryId!.split("/").pop()!,
              marks: observePaint(card.querySelector(".cc-card-status"), window)
                .content,
              paint: observePaint(card, window).content,
              controls: [
                ...card.querySelectorAll("[data-citation-read-action]"),
              ]
                .filter((node) => visible(node, window))
                .map((node): [string, boolean] => [
                  node.textContent?.trim() ?? "",
                  !(node as HTMLButtonElement).disabled,
                ]),
              versions: [
                ...card.querySelectorAll("[data-citation-version-work]"),
              ]
                .map((node) => node.getAttribute("data-citation-version-work")!)
                .sort(),
            }));
            return {
              fields: [
                observeField(
                  "cards",
                  detail(),
                  paths,
                  sortedCards(cards),
                  observePaint(detail(), window, {
                    separate: [
                      ...(detail()?.querySelectorAll(
                        "[data-citation-result-entry-id]",
                      ) ?? []),
                    ],
                  }).content,
                  false,
                  detail(),
                ),
              ],
              independent: { titles },
            };
          },
        };
        return mounted;
      },
    };
  }
  // A fixture-owned collection tree uses the same decorator Zotero invokes.
  function collectionAdapter(
    additionalRows: readonly number[] = [],
    firstCollection = 201,
    captureBadges = additionalRows.length > 0,
  ): UnreadView {
    return {
      id: "collection-badges",
      fields: expectedFields["collection-badges"].map(([id, kind, inputs]) => ({
        id,
        kind,
        inputs,
      })),
      filters: [],
      async open() {
        const host = Zotero.getMainWindow();
        const frame = host.document.createXULElement("iframe") as XULElement & {
          contentDocument: Document | null;
          contentWindow: Window | null;
        };
        // Gecko gives a XUL frame a live initial about:blank document.
        // nodefaultsrc suppresses the default navigation that could replace it.
        frame.setAttribute("nodefaultsrc", "true");
        frame.style.cssText =
          "width: 300px; height: 100px; position: fixed; left: -350px";
        host.document.documentElement!.append(frame);
        // Flush the chrome layout so the embedded document has a viewer.
        frame.getBoundingClientRect();
        const paintWindow = frame.contentWindow;
        const doc = paintWindow?.document;
        if (!doc?.body || doc.documentURI !== "about:blank" || !paintWindow) {
          frame.remove();
          throw new Error(
            "Collection badge fixture could not open a live XUL frame",
          );
        }
        const tree = doc.createElement("div");
        tree.id = "collection-tree";
        const row = doc.createElement("div");
        row.id = "collection-tree-row-0";
        const label = doc.createElement("span");
        label.className = "cell label primary";
        label.textContent = "Fixture collection";
        const addIcon = (cell: HTMLElement) => {
          const icon = doc.createElement("span");
          icon.className = "icon icon-css icon-collection cell-icon";
          icon.style.cssText =
            "display: inline-block; width: 16px; height: 16px";
          cell.prepend(icon);
        };
        addIcon(label);
        row.append(label);
        tree.append(row);
        const ancestorRows = additionalRows.map((id, index) => {
          const ancestor = doc.createElement("div");
          ancestor.id = `collection-tree-row-${index + 1}`;
          const label = doc.createElement("span");
          label.className = "cell label primary";
          label.textContent = `Ancestor ${id}`;
          addIcon(label);
          ancestor.append(label);
          tree.append(ancestor);
          return ancestor;
        });
        const collectionIDs = [firstCollection, ...additionalRows];
        doc.body!.append(tree);
        const window = {
          document: doc,
          MutationObserver: host.MutationObserver,
          ZoteroPane: {
            collectionsView: {
              id: tree.id,
              getRow: (index: number) => ({ id: `C${collectionIDs[index]}` }),
              waitForLoad: () => Promise.resolve(),
            },
          },
        } as unknown as Window;
        // Faultable rows of the paint oracle need a live document with
        // synthetic identities rather than Zotero's virtualized row recycling.
        const view = Object.assign(doc.createElement("section"), {
          ...(window as _ZoteroTypes.MainWindow).ZoteroPane,
          tabID: "matrix",
          loaded: true,
          getElement: (id: string) => doc.getElementById(id),
        });
        tree.before(view);
        view.append(tree);
        Object.assign((window as _ZoteroTypes.MainWindow).ZoteroPane, {
          libraryViews: [view],
          libraryView: view,
        });
        const attach = () =>
          registerLibraryViewUi(
            view as unknown as LibraryTab,
            window as _ZoteroTypes.MainWindow,
          );
        try {
          initializeCollectionTreeCitationBadges();
          attach();
        } catch (error) {
          unregisterLibraryViewUi(
            view as unknown as LibraryTab,
            window as _ZoteroTypes.MainWindow,
          );
          frame.remove();
          throw error;
        }
        return {
          show() {},
          hide() {},
          select() {},
          filter() {},
          dispose() {
            unregisterLibraryViewUi(
              view as unknown as LibraryTab,
              window as _ZoteroTypes.MainWindow,
            );
            frame.remove();
          },
          settled() {
            return boundary().whenUnreadViewSettled(
              window,
              "collection-badges",
            );
          },
          observe() {
            assert.strictEqual(
              frame.contentDocument,
              doc,
              "collection fixture remains in the live frame document",
            );
            assert.isTrue(
              row.isConnected,
              "collection fixture row stays mounted",
            );
            const badge = row.querySelector(
              "[data-zotero-craft-collection-badge]",
            );
            const paint = observePaint(row, paintWindow);
            const drawn =
              badge &&
              visible(badge, paintWindow) &&
              computed(paintWindow, badge);
            const eye =
              drawn && drawn.backgroundImage.includes("/icons/folder-");
            const independentMarks = eye ? ["monitoring-eye"] : [];
            if (drawn && !eye && badge.hasAttribute("data-unread-marker")) {
              assert.equal(drawn.opacity, "0.4");
              paint.qualifications.splice(0, 1, [badgeFaint]);
            }
            return {
              fields: [
                {
                  id: "collection-count",
                  independentMarks,
                  paths: [],
                  ...qualificationObservation(paint),
                  actionsEnabled: false,
                  // While the state cannot be read, the eye says only that
                  // the collection is monitored.
                  value:
                    drawn &&
                    badge.getAttribute("data-zotero-craft-state") !==
                      "unavailable"
                      ? {
                          "rgb(32, 135, 85)": "unread-folder",
                          "rgb(46, 166, 106)": "unread-folder",
                          "rgb(64, 114, 229)": "current-folder",
                        }[drawn.fill]
                      : undefined,
                  extra: paint.content,
                },
              ],
              independent: {
                collectionTitle: label.textContent ?? "",
                ...(captureBadges
                  ? {
                      collectionBadges: [row, ...ancestorRows].map((entry) => {
                        const badge = entry.querySelector(
                          "[data-zotero-craft-collection-badge]",
                        );
                        return {
                          state: badge?.getAttribute("data-zotero-craft-state"),
                          scope: badge?.getAttribute("data-zotero-craft-scope"),
                          title: badge?.getAttribute("aria-label"),
                        };
                      }),
                    }
                  : {}),
              },
            };
          },
        };
      },
    };
  }
  // The fixture selects each paper before its real menu callbacks run. Read
  // the same opening after settlement, including the URLs of enabled commands.
  function menuAdapter(): UnreadView {
    return {
      id: menu,
      fields: expectedFields[menu].map(([id, kind, inputs]) => ({
        id,
        kind,
        inputs,
      })),
      filters: [],
      async open() {
        const itemMenu = await registerFixtureItemMenu();
        const { window: menuWindow } = itemMenu;
        const papers = [PAPER_A, PAPER_B];
        // Zotero 11 scopes redraws and commands to the owning popup. Keep
        // a separate live popup per paper so sampling B cannot close A.
        const popupFor = () => itemMenu.livePopup(true);
        const popups = new Map(papers.map((path) => [path, popupFor()]));
        type Opening = ReturnType<ReturnType<typeof popupFor>["open"]>;
        const openings = new Map<string, Opening>();
        let selected = PAPER_A;
        let revision = access.trackerStoreRevision();
        const select = (path: ObjectPath) =>
          itemMenu.select(library.items[path === PAPER_A ? 0 : 1]);
        const open = (path: ObjectPath) => {
          if (revision !== access.trackerStoreRevision()) {
            for (const popup of popups.values()) popup.close();
            openings.clear();
            revision = access.trackerStoreRevision();
          }
          select(path);
          const opening = popups.get(path)!.open();
          openings.set(path, opening);
          return opening;
        };
        const paint = (
          entry: Opening["latest"],
          separate: Element[] = [],
        ): Paint => {
          if (!entry.visible) return emptyPaint();
          return observePaint(entry.element, menuWindow, {
            nativeLabel: true,
            separate,
          });
        };
        function observeOpening(
          path: ObjectPath,
          { count, latest, children }: Opening,
        ) {
          const index = papers.indexOf(path);
          const countPaint = paint(count);
          const countField: ObservedField = {
            id: index ? "b-count" : "a-count",
            paths: [path],
            ...qualificationObservation(countPaint),
            actionsEnabled: count.visible && count.enabled,
            value: countPaint.content.length ? countPaint.content : undefined,
          };
          itemMenu.launched.length = 0;
          // Each child is painted and exercised below, once per observation.
          const latestPaint = paint(
            latest,
            children.map((entry) => entry.element),
          );
          const labels = [...latestPaint.content];
          let childEnabled = false;
          if (latest.visible) {
            popups.get(path)!.openSubmenu();
            for (const child of children) {
              if (child.visible) {
                const childPaint = paint(child);
                labels.push(...childPaint.content);
                latestPaint.qualifications.push(...childPaint.qualifications);
              }
              if (latest.enabled && child.visible && child.enabled) {
                childEnabled = true;
                child.command();
              }
            }
          }
          const latestField: ObservedField = {
            id: index ? "b-latest" : "a-latest",
            paths: [path],
            ...qualificationObservation(latestPaint),
            actionsEnabled: latest.visible && latest.enabled && childEnabled,
            extra:
              labels.length === 0 &&
              latestPaint.qualifications.some((tokens) =>
                tokens.includes(
                  getString("map-unread-pending", {
                    args: {
                      label: getString("menu-most-recent-unread-citation"),
                    },
                  }).trim(),
                ),
              )
                ? [getString("menu-most-recent-unread-citation")]
                : labels,
            value: [...itemMenu.launched],
          };
          return [countField, latestField];
        }
        let settledObservation:
          { revision: number; fields: Presentation } | undefined;
        return {
          show() {
            settledObservation = undefined;
            open(selected);
          },
          hide() {
            settledObservation = undefined;
            for (const popup of popups.values()) popup.close();
            openings.clear();
          },
          select(path) {
            settledObservation = undefined;
            selected = path;
            open(path);
          },
          filter() {},
          latestEntry(path) {
            const entry = openings.get(path)?.latest;
            return entry && { visible: entry.visible, enabled: entry.enabled };
          },
          dispose() {
            for (const popup of popups.values()) popup.close();
            itemMenu.dispose();
          },
          async settled() {
            const fields: ObservedField[] = [];
            const observedRevision = access.trackerStoreRevision();
            try {
              for (const path of papers) {
                const opening = open(path);
                await whenLatestMenuSettled();
                fields.push(...observeOpening(path, opening));
              }
              settledObservation = { revision: observedRevision, fields };
            } finally {
              select(selected);
            }
          },
          observe() {
            const current = access.trackerStoreRevision();
            if (settledObservation?.revision === current)
              return { independent: null, fields: settledObservation.fields };
            // Sample while the caller deliberately holds a gate. These
            // observations must not wait for the held read to settle.
            try {
              const fields = papers.flatMap((path) => {
                select(path);
                const opening =
                  (revision === current && openings.get(path)) || open(path);
                return observeOpening(path, opening);
              });
              return { independent: null, fields };
            } finally {
              select(selected);
            }
          },
        };
      },
    };
  }
  function registryRow(id: string, inspectReaders = false) {
    const rows = boundary().unreadViews;
    assert.sameMembers(
      rows.map((row) => row.id),
      expectedViews,
      "rows.map((row) => row.id) must contain exactly expectedViews",
    );
    const row =
      id === "column"
        ? columnAdapter()
        : id === "read-api"
          ? readApiAdapter()
          : [
                "center-sidebar",
                "center-detail",
                "center-filter",
                "map",
              ].includes(id)
            ? centerAdapter(id)
            : id === "collection-badges"
              ? collectionAdapter()
              : menuAdapter();
    const registered = rows.find((candidate) => candidate.id === id)!;
    assert.sameMembers(
      [...registered.filters],
      [...row.filters],
      id + " actual exported filters",
    );
    const descriptors = new Map(
      registered.fields.map((field) => [field.id, field]),
    );
    assert.equal(
      descriptors.size,
      registered.fields.length,
      row.id + " unique production descriptors",
    );
    const fields = row.fields.map((field) => {
      const id = descriptorId(row.id, field.id);
      const descriptor = descriptors.get(id);
      assert.exists(descriptor, row.id + " " + id + " production descriptor");
      assert.equal(
        descriptor!.kind,
        field.kind,
        row.id + " " + id + " rendered kind",
      );
      return { ...field, inputs: descriptor!.inputs };
    });
    if (id === "map")
      assert.sameMembers(
        [...row.filters],
        [...MAP_FILTER_CHOICES],
        "[...row.filters] must contain exactly [...MAP_FILTER_CHOICES]",
      );
    if (id === "center-sidebar")
      assert.sameMembers(
        [...row.filters],
        ["monitored", "unread"],
        '[...row.filters] must contain exactly ["monitored", "unread"]',
      );
    if (id === "center-detail" || id === "center-filter")
      assert.sameMembers(
        [...row.filters],
        ["all", "new", "in-library", "not-in-library"],
        '[...row.filters] must contain exactly ["all", "new", "in-library", "not-in-library"]',
      );
    if (inspectReaders) assertReaderInventory(row, registered.fields);
    return { ...row, fields };
  }

  async function observeUnavailable(
    row: UnreadView,
    view: MountedView,
    input: Input,
    independent: unknown,
    unreadPreselected = false,
    menuCardsPending = false,
    membershipKnown = true,
  ) {
    const affected = row.fields.filter((field) => field.inputs.includes(input));
    assert.isNotEmpty(affected, input + " has a declared dependent field");
    const filters = unreadPreselected
      ? ["unread"]
      : row.id === "center-sidebar"
        ? row.filters.filter((filter) => filter !== "unread")
        : row.filters.length
          ? row.filters
          : ["all"];
    for (const filter of filters) {
      if (!unreadPreselected) view.filter(filter);
      // These paths and unaffected values come from the fixture's last
      // successful read; during a startup failure the raw store may be closed.
      const current = await expectedCurrent(lastFixtureRead, row, view, {
        unreadFilterUnavailable: true,
        membershipKnown,
      });
      const expected = current.map((field) => {
        if (!affected.some((descriptor) => descriptor.id === field.id))
          return field;
        const unavailable = expectedUnavailable(row, field);
        if (menuCardsPending)
          return {
            ...unavailable,
            marker: "updating" as const,
            extra: [getString("menu-most-recent-unread-citation")],
          };
        return unavailable;
      });
      const deadline = Date.now() + 5000;
      let actual = view.observe().fields;
      while (Date.now() < deadline && !matchesPresentation(actual, expected)) {
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
        actual = view.observe().fields;
      }
      assertPresentation(
        row,
        view,
        expected,
        input + " unavailable under " + filter,
      );
      if (filter === "all" || filter === "monitored") {
        assertIndependent(row, view);
        assert.deepEqual(
          view.observe().independent,
          independent,
          row.id + " independent facts survive " + input,
        );
      }
    }
    return !unreadPreselected && filters.some((filter) => filter !== "all");
  }

  it("In Library retains membership during a gateway scan, becomes root-only on failure and recovers", async function () {
    const view = await mount(registryRow("map"));
    const doc = view.window!.document;
    const nodes = () =>
      [...doc.querySelectorAll("#citation-center-map [data-map-node]")]
        .map((node) => node.getAttribute("data-map-node"))
        .sort();
    const footer = () =>
      doc.querySelector("#citation-center-map-footer")!.textContent!;
    const menu = doc.querySelector<XULMenuListElement>("[data-center-filter]")!;
    const inLibrary = () =>
      menu.querySelector('menuitem[value="map-local"]')!.getAttribute("label");
    const named = (count: number) =>
      filterCount(getString("reference-center-filter-local"), count);
    assert.sameMembers(nodes(), ["W9001", "W9002", "W1", "W2", "W3"]);
    menu.value = "map-local";
    menu.dispatchEvent(new view.window!.Event("command", { bubbles: true }));
    await until(
      () => nodes().join() === "W9001,W9002",
      "both saved fixture papers in library scope",
    );
    assert.equal(menu.value, "map-local");
    const pending = getString("map-scope-pending", { args: { count: 1 } });
    const getAll = Zotero.Items.getAll;
    const entered = deferred();
    const release = deferred();
    Zotero.Items.getAll = (async () => {
      entered.resolve();
      await release.promise;
      throw new Error("held library scan failure");
    }) as typeof getAll;
    const build = boundary()
      .rebuildTrackerLibraryIndex()
      .catch((error: unknown) => error);
    try {
      await waitGate(entered.promise);
      await until(
        () => Boolean(doc.querySelector('[data-pane-status="library-index"]')),
        "gateway scan is visibly pending",
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(nodes(), ["W9001", "W9002"]);
      assert.equal(inLibrary(), named(1));
      assert.notInclude(footer(), pending);
      assert.notInclude(footer(), getString("map-scope-none"));
      release.resolve();
      assert.instanceOf(await build, Error);
      await view.settled();
      await until(
        () => nodes().join() === "W9001" && footer().includes(pending),
        "failed scan withdraws membership",
      );
      assert.deepEqual(nodes(), ["W9001"]);
      assert.equal(inLibrary(), named(0));
      assert.include(
        footer(),
        pending,
        "the three DOI-less works do not count as unchecked",
      );
    } finally {
      release.resolve();
      await build;
      Zotero.Items.getAll = getAll;
      await boundary().rebuildTrackerLibraryIndex();
    }
    await until(
      () => nodes().join() === "W9001,W9002",
      "saved work returns after a successful scan",
    );
    assert.notInclude(footer(), pending);
  });
  for (const id of expectedViews) {
    it(`T1/E-2 ${id}: every registered field has an observation and exact readers`, function () {
      registryRow(id, true);
    });
  }

  it("T1/E-2 a second count field requires its own observation", function () {
    const row = columnAdapter();
    const first: Field = {
      id: "unread-count",
      kind: "count",
      inputs: ["summary"],
    };
    assertReaderInventory(row, [first]);
    assert.throws(
      () =>
        assertReaderInventory(row, [
          first,
          { ...first, id: "another-unread-count" },
        ]),
      "every registered field needs its own observed payload",
    );
  });
  type ProjectionReader = "summary" | "summaries" | "collections";
  type ProjectionPayload = Extract<
    ReturnType<TrackerRuntime["projection"][ProjectionReader]>,
    { kind: "value" }
  >["value"];
  const projectionReaders = ["summary", "summaries", "collections"] as const;
  const readProjection = (
    reader: ProjectionReader,
  ): TrackerRead<ProjectionPayload> => gateway.projection[reader](PAPER_A);

  // Fault one public reader at the consumer boundary. Leave readiness,
  // generation, the other readers and the real store alone.
  function faultProjection(reader: ProjectionReader) {
    const projection = gateway.projection;
    const original = Object.getOwnPropertyDescriptor(projection, reader);
    const others = projectionReaders.filter((name) => name !== reader);
    const current = readProjection(reader);
    const unaffected = others.map(readProjection);
    const index = access.trackerLibraryIndex();
    const generation = access.trackerStoreRevision();
    assertReaderState(current, "value", reader + " before fault injection");
    for (const [i, name] of others.entries())
      assertReaderState(
        unaffected[i],
        "value",
        name + " before fault injection",
      );
    assertReaderState(index, "value", "library index before fault injection");
    let phase: "pending" | "failed" = "pending";
    const error = new Error("injected " + reader + " failure");
    let reads = 0;
    Object.defineProperty(projection, reader, {
      configurable: true,
      value: () => {
        reads++;
        return phase === "pending" ? { kind: phase } : { kind: phase, error };
      },
    });
    function assertConsumed() {
      assert.isAbove(
        reads,
        0,
        reader + " " + phase + " was consumed through its public reader",
      );
    }
    return {
      fail() {
        phase = "failed";
        reads = 0;
      },
      assertConsumed,
      assertIsolated() {
        assert.equal(
          access.trackerStoreRevision(),
          generation,
          "same store generation",
        );
        assert.strictEqual(
          access.trackerLibraryIndex(),
          index,
          "same ready index",
        );
        assertConsumed();
        for (const [i, name] of others.entries())
          assert.deepEqual(
            readProjection(name),
            unaffected[i],
            name + " stays available",
          );
      },
      restore() {
        if (original) Object.defineProperty(projection, reader, original);
        else Reflect.deleteProperty(projection, reader);
      },
    };
  }

  function assertReaderState(
    actual: unknown,
    kind: TrackerRead<unknown>["kind"],
    label: string,
  ) {
    assert.isObject(actual, label + " returns a typed " + kind + " state");
    assert.propertyVal(actual, "kind", kind, label);
    if (kind !== "value")
      assert.notProperty(actual, "value", label + " has no payload");
  }

  for (const reader of projectionReaders) {
    it(`T1/P1 ${reader}: pending, failed, successful empty or zero, and value are distinct`, async function () {
      const original = readProjection(reader);
      const expectedOriginal =
        reader === "summary"
          ? await raw.paper(PAPER_A)
          : reader === "summaries"
            ? await raw.summaries()
            : await raw.collections();
      const gate = hold(reader === "summary" ? "summaries" : reader);
      const write = gateway.mark({ paper: PAPER_A, work: "W2", read: true });
      const settled = write.catch(() => undefined);
      try {
        await waitGate(gate.entered.promise);
        const pending = readProjection(reader);
        failRead = reader === "summary" ? "summaries" : reader;
        gate.release.resolve();
        await settled;
        const failed = readProjection(reader);
        heldRead = undefined;
        failRead = undefined;
        await gateway.write({});
        const zero = readProjection(reader);
        const expectedZero =
          reader === "summary"
            ? await raw.paper(PAPER_A)
            : reader === "summaries"
              ? await raw.summaries()
              : await raw.collections();
        assert.equal(
          (await raw.paper(PAPER_A))?.unreadCount,
          0,
          "durable zero",
        );
        assertReaderState(pending, "pending", reader);
        assertReaderState(failed, "failed", reader);
        assertReaderState(zero, "value", reader + " after recovery");
        assert.deepEqual(
          settledValue(zero),
          expectedZero,
          reader + " recovered payload",
        );
        assertReaderState(original, "value", reader + " before failure");
        assert.deepEqual(
          settledValue(original),
          expectedOriginal,
          reader + " initial payload",
        );
        if (reader === "collections") {
          const rule = { path: COLLECTION_A, monitored: true };
          await gateway.write({ collections: [rule] });
          const monitored = readProjection(reader);
          assertReaderState(monitored, "value", "collection rule present");
          assert.deepEqual(
            settledValue(monitored),
            [rule],
            "collection rule payload",
          );
        }
      } finally {
        gate.release.resolve();
        heldRead = undefined;
        failRead = undefined;
        await settled;
      }
    });
  }

  it("T1/P1 citation reader returns pending while a write's projection is held", async function () {
    const gate = hold("summaries");
    const write = gateway.write({});
    void write.catch(() => undefined);
    let read: Promise<unknown> | undefined;
    try {
      await waitGate(gate.entered.promise);
      read = gateway.citations(PAPER_A);
      const pending = await waitGate(
        read,
        "the citation reader did not return a pending state while settlement was held",
      );
      assertReaderState(pending, "pending", "citation reader");
    } finally {
      gate.release.resolve();
      heldRead = undefined;
      await Promise.allSettled([write, read]);
    }
  });

  it("T1/P1 citation reader returns a failed state after the held store read fails", async function () {
    const gate = hold("citations");
    let settled = false;
    const cards = gateway
      .citations(PAPER_A)
      .then(
        (value) => ({ kind: "returned", value }),
        (error: unknown) => ({ kind: "rejected", error }),
      )
      .finally(() => {
        settled = true;
      });
    try {
      await waitGate(gate.entered.promise);
      assert.isFalse(settled, "an outstanding store read publishes no cards");
      failRead = "citations";
      gate.release.resolve();
      const failed = await cards;
      assert.propertyVal(
        failed,
        "kind",
        "returned",
        "a failed citation read returns a state",
      );
      assertReaderState(
        "value" in failed && failed.value,
        "failed",
        "citation reader",
      );
    } finally {
      failRead = undefined;
      heldRead = undefined;
      gate.release.resolve();
      await cards;
    }
  });

  it("T1/P1 citation reader returns a value for a known empty list", async function () {
    const gate = hold("citations", new Error("injected citation read failure"));
    const failed = gateway.citations(PAPER_A).catch(() => undefined);
    try {
      await waitGate(gate.entered.promise);
    } finally {
      gate.release.resolve();
      heldRead = undefined;
      await failed;
    }
    const emptyPath = PAPER_A.replace(/\/items\/[^/]+$/, "/items/UNKNOWN1");
    const empty = await gateway.citations(emptyPath);
    assertReaderState(empty, "value", "successful empty citation read");
    assert.deepEqual(settledValue(empty), [], "known empty citation payload");
  });

  it("T1/P1 citation reader returns a value with the durable cards", async function () {
    const ready = await gateway.citations(PAPER_A);
    const expected = await raw.citations(PAPER_A);
    assert.isNotEmpty(expected, "the selected paper has cards");
    assertReaderState(ready, "value", "successful citation read");
    assert.deepEqual(settledValue(ready), expected, "current citation payload");
  });

  it("T1/P1 gateway index independently exposes pending, failed and current membership", async function () {
    await boundary().rebuildTrackerLibraryIndex();
    const ready = access.trackerLibraryIndex();
    const getAll = Zotero.Items.getAll;
    const entered = deferred();
    const release = deferred();
    Zotero.Items.getAll = (async () => {
      entered.resolve();
      await release.promise;
      throw new Error("failed independent index lookup");
    }) as typeof getAll;
    const build = boundary()
      .rebuildTrackerLibraryIndex()
      .catch((error: unknown) => error);
    try {
      await waitGate(entered.promise);
      const pending = access.trackerLibraryIndex();
      release.resolve();
      assert.instanceOf(await build, Error);
      const failed = access.trackerLibraryIndex();
      Zotero.Items.getAll = (async () => []) as typeof getAll;
      await boundary().rebuildTrackerLibraryIndex();
      const empty = access.trackerLibraryIndex();
      assertReaderState(pending, "pending", "library-index reader");
      assertReaderState(failed, "failed", "library-index reader");
      assertReaderState(ready, "value", "library-index reader");
      assertReaderState(empty, "value", "empty library index");
      assert.equal(
        settledValue(empty).collections.size,
        0,
        "empty membership payload",
      );
      assert.equal(settledValue(empty).dois.size, 0, "empty DOI payload");
      assert.deepEqual(
        [...settledValue(ready).dois.keys()].sort(),
        [a.doi, b.doi].sort(),
        "the successful index reflects the fixture DOI membership",
      );
    } finally {
      release.resolve();
      await build;
      Zotero.Items.getAll = getAll;
    }
  });
  for (const id of expectedViews) {
    it(`T1 ${id}: every declared input pending or failed under every filter`, async function () {
      const row = registryRow(id);
      const inputs = [...new Set(row.fields.flatMap((field) => field.inputs))];
      for (const input of inputs) {
        const view = await mount(row);
        const independent = view.observe().independent;
        assertIndependent(row, view);
        if (input === "library-index") {
          const getAll = Zotero.Items.getAll;
          const entered = deferred();
          const release = deferred();
          releases.push(release.resolve);
          Zotero.Items.getAll = (async () => {
            entered.resolve();
            await release.promise;
            throw new Error("index build failed");
          }) as typeof getAll;
          try {
            const build = boundary()
              .rebuildTrackerLibraryIndex()
              .catch(() => undefined);
            await Promise.race([
              waitGate(entered.promise),
              build.then(() => {
                throw new Error("index was not rebuilt");
              }),
            ]);
            await observeUnavailable(row, view, input, independent);
            release.resolve();
            await build;
            await view.settled();
            await observeUnavailable(
              row,
              view,
              input,
              independent,
              false,
              false,
              false,
            );
          } finally {
            release.resolve();
            Zotero.Items.getAll = getAll;
          }
          await boundary().rebuildTrackerLibraryIndex();
          await view.settled();
        } else if (input === "selection" || input === "citations") {
          if (row.id === menu) {
            await rebuildUnreadCitationActionIndex();
            view.hide();
          }
          const gate = hold("citations");
          // A new selection has no previously valid card read to retain.
          view.select(PAPER_B);
          await waitGate(gate.entered.promise);
          assertIndependent(row, view);
          const selectionFacts = view.observe().independent;
          await observeUnavailable(
            row,
            view,
            input,
            selectionFacts,
            false,
            row.id === menu,
          );
          failRead = "citations";
          gate.release.resolve();
          heldRead = undefined;
          await view.settled();
          await observeUnavailable(row, view, input, selectionFacts);
          failRead = undefined;
          if (row.id === menu) await rebuildUnreadCitationActionIndex();
          view.select(PAPER_A);
          await view.settled();
        } else {
          const preselection =
            row.id === "center-sidebar" ? [false, true] : [false];
          for (const unreadPreselected of preselection) {
            if (unreadPreselected) {
              view.filter("unread");
              await view.settled();
            }
            const fault = faultProjection(input);
            const repaint = async (onFreshRead?: () => void) => {
              if (row.id === "read-api") {
                // The first stamp on a new source builds its view from the
                // faulted reader even though the store revision is unchanged.
                view.refreshReadSource!();
                view.select(PAPER_A);
                onFreshRead?.();
              } else if (row.id === menu)
                await rebuildUnreadCitationActionIndex();
              else if (row.id === "collection-badges")
                refreshCollectionTreeCitationBadges();
              else if (row.id === "center-sidebar")
                notifyCitationUiChanged({ kind: "monitoring" });
              await view.settled();
            };
            const apiFailures: string[] = [];
            try {
              for (const phase of ["pending", "failed"]) {
                if (phase === "failed") fault.fail();
                try {
                  await repaint(fault.assertConsumed);
                  await observeUnavailable(
                    row,
                    view,
                    input,
                    independent,
                    unreadPreselected,
                  );
                  fault.assertIsolated();
                } catch (error) {
                  if (row.id !== "read-api") throw error;
                  // Pin both phases to independent cold reads even when the
                  // unchanged API accepts one of the unavailable inputs.
                  apiFailures.push(phase + ": " + String(error));
                }
              }
              assert.isEmpty(apiFailures, apiFailures.join("\n"));
            } finally {
              fault.restore();
              await repaint();
            }
          }
        }
        view.filter("all");
        view.select(PAPER_A);
        await view.settled();
        await expectFresh(raw, row, view);
        view.dispose();
        opened.pop();
      }
    });

    it(`T1 ${id}: a behind input cannot expose authoritative previous values on show`, async function () {
      const row = registryRow(id);
      const inputs = [...new Set(row.fields.flatMap((field) => field.inputs))];
      for (const input of inputs) {
        const view = await mount(row);
        const previous = await expectedCurrent(raw, row, view);
        let sweptFilters = false;
        view.hide();
        if (input === "library-index") {
          const getAll = Zotero.Items.getAll;
          const entered = deferred();
          const release = deferred();
          releases.push(release.resolve);
          Zotero.Items.getAll = (async (...args: Parameters<typeof getAll>) => {
            const items = await getAll(...args);
            entered.resolve();
            await release.promise;
            return items;
          }) as typeof getAll;
          try {
            const rebuild = boundary().rebuildTrackerLibraryIndex();
            await waitGate(entered.promise);
            view.show();
            sweptFilters = await observeUnavailable(
              row,
              view,
              input,
              view.observe().independent,
            );
            release.resolve();
            await rebuild;
          } finally {
            release.resolve();
            Zotero.Items.getAll = getAll;
          }
        } else if (input === "selection") {
          const gate = hold("citations");
          view.select(PAPER_B);
          view.show();
          await waitGate(gate.entered.promise);
          sweptFilters = await observeUnavailable(
            row,
            view,
            input,
            view.observe().independent,
          );
          gate.release.resolve();
          heldRead = undefined;
        } else {
          const gate = hold(input === "summary" ? "summaries" : input);
          // Keep both menu entries eligible while holding their next card
          // reads. A confirmed zero is allowed to skip its card read.
          const write =
            row.id === menu && input === "citations"
              ? gateway.write({})
              : gateway.mark({ paper: PAPER_B, work: "W2", read: true });
          try {
            // A hidden view may defer its read until it is shown.
            await Promise.race([waitGate(gate.entered.promise), write]);
            view.show();
            await waitGate(gate.entered.promise);
            if (row.id === "read-api" && input === "citations") {
              const current = await expectedCurrent(raw, row, view);
              const observed = view.observe().fields;
              const expected = current.map((field, index) =>
                row.fields[index].inputs.includes(input) ||
                observed[index]?.marker === "unavailable"
                  ? expectedUnavailable(row, field)
                  : field,
              );
              comparePresentation(
                observed,
                expected,
                "read-api settlement exposes only fresh counts while citations are held",
              );
            } else {
              const expected =
                row.id === menu && input === "citations"
                  ? (await expectedCurrent(raw, row, view)).map(
                      (field, index) =>
                        row.fields[index].inputs.includes(input)
                          ? expectedUpdating(row, previous[index])
                          : field,
                    )
                  : row.id === "read-api"
                    ? previous.map((field) => expectedUnavailable(row, field))
                    : previous.map((field) => expectedUpdating(row, field));
              assertPresentation(
                row,
                view,
                expected,
                "retained pre-write presentation is qualified and disabled during settlement read",
              );
            }
          } finally {
            gate.release.resolve();
            heldRead = undefined;
            await write.catch(() => undefined);
          }
        }
        await view.settled();
        await expectFresh(raw, row, view, true);
        if (sweptFilters) {
          view.filter("all");
          await view.settled();
        }
        await expectFresh(raw, row, view);
        view.dispose();
        opened.pop();
        // Restore the original multi-paper mark for the next input.
        await gateway.mark({ paper: PAPER_B, work: "W2", read: false });
      }
    });
    it(`T1 ${id}: successful empty read is distinct from pending and failure`, async function () {
      const row = registryRow(id);
      // A real successful baseline with no relationships: monitored papers
      // remain visible so we can distinguish a confirmed zero from absence.
      await stopTrackerRuntime();
      emptySnapshot = true;
      const onStoreOpened = f.environment.onStoreOpened;
      f = await emptyFixture();
      f.environment.onStoreOpened = onStoreOpened;
      try {
        gateway = (await running(f)) as Gateway;
        await gateway.write({
          papers: [
            {
              path: PAPER_A,
              monitored: true,
              coverage: supported(a.doi, "W9001", day(2)),
            },
            {
              path: PAPER_B,
              monitored: true,
              coverage: supported(b.doi, "W9002", day(2)),
            },
          ],
        });
        await gateway.recordCheck(check(f.files, PAPER_A, []));
        await gateway.recordCheck(check(f.files, PAPER_B, []));
        await boundary().rebuildTrackerLibraryIndex();
        const view = await mount(row);
        // All/Monitored keeps the empty monitored rows observable. The
        // other filters can legitimately hide an empty successful row.
        view.filter(
          row.filters.find(
            (filter) => filter === "all" || filter === "monitored",
          ) ?? "all",
        );
        await view.settled();
        await expectFresh(raw, row, view);
        assert.isTrue(
          (await raw.summaries()).every((paper) => paper.unreadCount === 0),
          id + " successful empty fixture really has zero unread",
        );
      } finally {
        emptySnapshot = false;
      }
    });
  }

  it("T1/T2 a one-paper map reads only its displayed paper on demand after marks and checks", async function () {
    const row = registryRow("map");
    requestedCards.length = 0;
    // B is monitored and has stored cards as well. The graph fixture for
    // this view has only A as a monitored node, so B's list is not needed.
    const view = await row.open({ paper: PAPER_A, papers: [PAPER_A] });
    trackScope(view, [PAPER_A]);
    opened.push(view);
    view.show();
    view.filter("all");
    await view.settled();
    assert.isNotEmpty(requestedCards, "requestedCards must be nonempty");
    assert.isTrue(
      requestedCards.every((path) => path === PAPER_A),
      "requestedCards.every((path) => path === PAPER_A) must be true",
    );
    await expectFresh(raw, row, view);
    await gateway.mark({ paper: PAPER_B, work: "W2", read: true });
    await view.settled();
    await expectFresh(raw, row, view);
    await gateway.recordCheck(check(f.files, PAPER_A, ["W1", "W2", "W3"]));
    await view.settled();
    await expectFresh(raw, row, view);
    assert.isTrue(
      requestedCards.every((path) => path === PAPER_A),
      "off-screen B's cards were never read",
    );
  });
  // Read persisted counters without calling summaries() or recountUnread().
  // A summary implementation that counts relationships on demand cannot pass.
  for (const name of writerNames) {
    it(`T2 maintained known and unread equal fresh counts after ${name}`, async function () {
      let ids: string[] = [];
      if (name === "markSaved") await giveSavedDoi(gateway);
      if (needsAccount(name)) {
        await gateway.setAccount(ACCOUNT);
        ids = (
          await (Object.getPrototypeOf(raw) as TrackerStore).outbox(100)
        ).map((entry) => entry.operationId);
        assert.isNotEmpty(ids, "ids must be nonempty");
      }
      if (name === "recountUnread") {
        // A wrong derived count in the isolated fixture must be reported
        // and repaired by the explicit full recount.
        await withConnection(pathOf(f.files, "database"), async (db) => {
          await db.execute("UPDATE papers SET known=known+1 WHERE path=?", [
            PAPER_A,
          ]);
        });
        assert.deepEqual(
          await gateway.recountUnread(),
          [PAPER_A],
          "await gateway.recountUnread() must match [PAPER_A]",
        );
      } else await writers[name](gateway, f, ids);
      const summaries = await raw.summaries();
      const snapshot = await killedNow(f.files);
      await withConnection(
        pathOf(snapshot, "database"),
        async (db) => {
          const rows = await db.execute(
            "SELECT path, known, unread, (SELECT count(*) FROM relationships WHERE paper=p.id) FROM papers p ORDER BY path",
          );
          assert.isNotEmpty(rows, "rows must be nonempty");
          assert.sameMembers(
            rows.map((row) => row.getResultByIndex(0)),
            summaries.map((paper) => paper.path),
            "rows.map((row) => row.getResultByIndex(0)) must contain exactly summaries.map((paper) => paper.path)",
          );
          for (const row of rows) {
            const path = row.getResultByIndex(0) as string;
            const cards = await raw.citations(path);
            const known = row.getResultByIndex(3);
            const unread = cards.filter((card) => card.unread).length;
            assert.equal(
              row.getResultByIndex(1),
              known,
              path + " maintained known",
            );
            assert.equal(
              row.getResultByIndex(2),
              unread,
              path + " maintained unread",
            );
            assert.equal(
              summaries.find((paper) => paper.path === path)?.knownCount,
              known,
              "summaries.find((paper) => paper.path === path)?.knownCount must equal known",
            );
            assert.equal(
              summaries.find((paper) => paper.path === path)?.unreadCount,
              unread,
              "summaries.find((paper) => paper.path === path)?.unreadCount must equal unread",
            );
          }
        },
        true,
      );
    });
  }

  for (const name of writerNames) {
    for (const failure of [
      "before",
      "after",
      "caller",
      "reread",
      "summaries-reread",
    ] as const) {
      // An acknowledgement rereads nothing, so no reread of it can fail.
      if (
        name === "acknowledge" &&
        (failure === "reread" || failure === "summaries-reread")
      )
        continue;
      for (const hidden of [false, true]) {
        it(`T2 ${failure === "caller" ? "B-5 " : ""}${name}: ${failure}, ${hidden ? "hidden" : "shown"}`, async function () {
          const libraryMove =
            name === "moveLibrary"
              ? await stageSignedInLibraryMove(f, gateway)
              : undefined;
          if (name === "markSaved") await giveSavedDoi(gateway);
          const rows = expectedViews.map((id) => registryRow(id));
          assert.sameMembers(
            rows.map((row) => row.id),
            expectedViews,
            "rows.map((row) => row.id) must contain exactly expectedViews",
          );
          // Each Center mount observes newly opened windows by the same URI.
          // Finish capturing one window before registering the next observer.
          const views: MountedView[] = [];
          for (const row of rows) {
            views.push(await mount(row));
          }
          let ids: string[] = [];
          if (needsAccount(name)) {
            await gateway.setAccount(ACCOUNT);
            const store = Object.getPrototypeOf(raw) as TrackerStore;
            ids = (await store.outbox(100)).map((entry) => entry.operationId);
            assert.isNotEmpty(ids, "an operation is pending");
          }
          if (hidden) views.forEach((view) => view.hide());

          // For transaction methods with a commit hook use the actual durable
          // boundary. Copy renewal has its own steps; methods with no hook
          // are failed at entry/return of the real store method instead.
          const step =
            name === "renewCopy"
              ? failure === "before"
                ? "before-copy"
                : "before-new-log"
              : failure === "before"
                ? name === "apply"
                  ? "before-commit"
                  : "before-log"
                : "after-commit";
          let injected = false;
          const old = f.files.onStep;
          if (failure === "before" || failure === "after") {
            f.files.onStep = async (at) => {
              if (at === step) {
                injected = true;
                throw new Error("injected transaction failure");
              }
              await old?.(at);
            };
          }
          // recountUnread/acknowledge have no step hooks in their contract.
          // A rejection at their call boundary models the gateway-visible
          // failure without claiming to simulate a database crash.
          let restoreInjectedMethod: (() => void) | undefined;
          if (name === "recountUnread" || name === "acknowledge") {
            const store = Object.getPrototypeOf(raw) as TrackerStore;
            const original = store[name].bind(store);
            if (failure === "before" || failure === "after") {
              const descriptor = Object.getOwnPropertyDescriptor(store, name);
              restoreInjectedMethod = () => {
                if (descriptor) Object.defineProperty(store, name, descriptor);
                else Reflect.deleteProperty(store, name);
              };
              Object.defineProperty(store, name, {
                configurable: true,
                value: async (...args: unknown[]) => {
                  injected = true;
                  if (failure === "after")
                    await (
                      original as (...args: unknown[]) => Promise<unknown>
                    )(...args);
                  throw new Error("injected method failure");
                },
              });
            }
          }
          const failedInput =
            failure === "reread"
              ? "citations"
              : failure === "summaries-reread"
                ? "summaries"
                : undefined;
          failRead = failedInput;
          const generation = access.trackerStoreRevision();
          const result = libraryMove
            ? gateway.moveLibrary(libraryMove.move)
            : name === "acknowledge"
              ? writers.acknowledge(gateway, f, ids)
              : writers[name](gateway, f);
          assert.equal(
            access.trackerStoreRevision(),
            generation + (invalidates(name) ? 1 : 0),
            invalidates(name)
              ? "invalidate at submission"
              : "an acknowledgement keeps the generation",
          );
          let rejected = false;
          let acknowledged = false;
          const callerFailure = new Error(
            "injected post-commit caller failure",
          );
          const callerErrors: unknown[] = [];
          try {
            if (failure === "caller") {
              // Exercise the real UI action error boundary. The matrix is
              // the caller for contract writers without a UI command. Fail
              // its follow-up only after the real gateway operation resolves.
              await runAsyncUiAction(
                async () => {
                  await result;
                  acknowledged = true;
                  await Promise.reject(callerFailure);
                },
                (error) => callerErrors.push(error),
              );
            } else {
              await result;
            }
          } catch {
            rejected = true;
          } finally {
            restoreInjectedMethod?.();
          }
          if (failure === "before" || failure === "after") {
            assert.isTrue(injected, name + " reached its failure boundary");
            assert.isTrue(rejected, "the injected write failed");
          }
          if (failure === "caller") {
            assert.isTrue(
              acknowledged,
              "the real gateway call completed before the caller fault",
            );
            assert.isFalse(rejected, "the UI boundary handled the rejection");
            assert.lengthOf(callerErrors, 1, "the caller reported one failure");
            assert.strictEqual(
              callerErrors[0],
              callerFailure,
              "the reported failure came from the post-commit continuation",
            );
          }
          f.files.onStep = undefined;

          if (libraryMove) {
            const committed = failure !== "before";
            const summaries = await raw.summaries();
            assert.sameMembers(
              summaries.map(({ path }) => path),
              committed
                ? [PAPER_A, PAPER_B]
                : [PAPER_A, PAPER_B, ...libraryMove.localPapers],
              "only a durable move removes the local paper paths",
            );
            assert.deepEqual(
              await raw.collections(),
              [
                {
                  path: committed ? COLLECTION_A : libraryMove.localCollection,
                  monitored: true,
                },
              ],
              "the directly monitored collection follows the durable move",
            );
            assert.deepEqual(
              [PAPER_A, PAPER_B].map(
                (path) =>
                  summaries.find((paper) => paper.path === path)?.unreadCount,
              ),
              committed ? [2, 2] : [1, 0],
              "the signed-in papers' counts distinguish pre-write from merged history",
            );
          }

          for (const [index, view] of views.entries()) {
            const row = rows[index];
            const zeroMenuPaths = new Set(
              row.id === menu &&
                failedInput === "citations" &&
                (name === "mark" || name === "markSaved" || name === "apply")
                ? (await raw.summaries())
                    .filter(({ unreadCount }) => unreadCount === 0)
                    .map(({ path }) => path)
                : [],
            );
            const isZeroMenuField = (field: ObservedField) =>
              field.paths.length > 0 &&
              field.paths.every((path) => zeroMenuPaths.has(path));
            const cardsBeforeView = requestedCards.length;
            await view.settled();
            // Inspect validity while still hidden. No show, refresh, or
            // notification can repair the observation before this check.
            // A stopped writer still serves reads, including committed
            // changes made before an after-commit failure.
            const summariesFailed = failedInput === "summaries";
            // The two detail observations include the mounted Paper Info.
            // It keeps its last published dates until the projection returns.
            const retainsPaperBlock =
              summariesFailed &&
              (row.id === "center-detail" || row.id === "center-filter");
            const current = await expectedCurrent(
              retainsPaperBlock ? lastFixtureRead : raw,
              row,
              view,
            );
            const unavailable = current.map((field) =>
              isZeroMenuField(field) ? field : expectedUnavailable(row, field),
            );
            // All unread surfaces in this matrix use the projection, either
            // for their values or to establish which paper's cards to read.
            // Its suspension also blocks views that declare a card read.
            const expected = summariesFailed
              ? unavailable
              : gateway.stopped
                ? row.id === "center-detail"
                  ? current.map(expectedDisabledActions)
                  : row.id === "center-filter"
                    ? current.map((field) => ({
                        ...expectedDisabledActions(field),
                        // The dropdown filters current cards without writing.
                        actionsEnabled: field.actionsEnabled,
                      }))
                    : current
                : current.map((field) =>
                    failedInput &&
                    !isZeroMenuField(field) &&
                    row.fields
                      .find((descriptor) => descriptor.id === field.id)!
                      .inputs.includes(failedInput)
                      ? expectedUnavailable(row, field)
                      : field,
                  );
            const assertSettled = (
              mayBeUnavailable: boolean,
              reason: string,
            ) => {
              const observed = view.observe().fields;
              const allowed =
                mayBeUnavailable &&
                (!gateway.stopped ||
                  observed.every(({ marker }) => marker === "unavailable")) &&
                matchesPresentation(observed, unavailable)
                  ? unavailable
                  : expected;
              comparePresentation(
                observed,
                allowed,
                row.id + " whole unread presentation: " + reason,
              );
              if (summariesFailed)
                for (const { id, marker } of observed)
                  assert.equal(
                    marker,
                    "unavailable",
                    `${row.id} ${id}: ${reason} after failed summaries reread`,
                  );
            };
            assertSettled(
              hidden || gateway.stopped,
              "settled write before showing",
            );
            view.show();
            await view.settled();
            assertSettled(
              gateway.stopped,
              "settled write after showing without later signal",
            );
            if (zeroMenuPaths.size)
              assert.isEmpty(
                requestedCards
                  .slice(cardsBeforeView)
                  .filter((path) => zeroMenuPaths.has(path)),
                "the fresh menu opening reads no cards for a confirmed zero",
              );
          }
          if (failedInput)
            assert.isAbove(
              failedReads,
              0,
              `${failedInput} reread really failed`,
            );
          const store = Object.getPrototypeOf(raw) as TrackerStore;
          if (!store.stopped)
            assert.deepEqual(
              await store.recountUnread(),
              [],
              "await store.recountUnread() must match []",
            );
        });
      }
    }
  }

  it("A-2 collection-only monitoring counts the unread paper in its collection and both ancestors", async function () {
    const getCollection = Zotero.Collections.get;
    const leaf = getCollection(201) as Zotero.Collection;
    const ancestors = [202, 203];
    Zotero.Collections.get = ((id: number) => {
      if (id === 201) return { ...leaf, parentID: 202 };
      if (ancestors.includes(id))
        return {
          id,
          libraryID: 1,
          key: id === 202 ? "PARENT22" : "PARENT33",
          parentID: id === 202 ? 203 : false,
          getChildItems: () => [],
        };
      return getCollection(id);
    }) as typeof getCollection;
    library.items[1].getCollections = () => [];
    const row = collectionAdapter(ancestors);
    try {
      await gateway.write({
        papers: [{ path: PAPER_A, monitored: false }],
        collections: [{ path: COLLECTION_A, monitored: true }],
      });
      await boundary().rebuildTrackerLibraryIndex();
      const summary = (await raw.summaries()).find(
        (paper) => paper.path === PAPER_A,
      );
      assert.isFalse(summary?.monitored, "the paper has no direct rule");
      assert.equal(
        summary?.unreadCount,
        1,
        "the store has one unread citation",
      );
      const view = await row.open({ paper: PAPER_A, papers: [PAPER_A] });
      opened.push(view);
      await view.settled();
      const badges = view.observe().independent?.collectionBadges;
      assert.deepEqual(
        badges,
        [true, false, false].map((direct) => ({
          state: "unread",
          scope: direct ? "whole" : null,
          title: getString(
            direct
              ? "collection-tree-monitored-unread"
              : "collection-tree-citation-badge",
            { args: { unread: 1, papers: 1 } },
          ),
        })),
        "the leaf keeps its eye and all three rows count the same unread paper",
      );
      const columnRow = registryRow("column");
      const column = await columnRow.open({
        paper: PAPER_A,
        papers: [PAPER_A],
      });
      trackScope(column, [PAPER_A]);
      opened.push(column);
      await column.settled();
      await expectFresh(raw, columnRow, column);
    } finally {
      Zotero.Collections.get = getCollection;
    }
  });

  for (const input of ["collections", "summaries", "library-index"] as const) {
    for (const state of ["pending", "failed"] as const) {
      for (const monitored of [true, false]) {
        it(`T1/E-1 newly mounted ruleless collection with ${state} ${input} recovers to ${monitored ? "its aggregate" : "no badge"}`, async function () {
          const getAll = Zotero.Items.getAll;
          const entered = deferred();
          const release = deferred();
          let rebuild: Promise<unknown> | undefined;
          let fault: ReturnType<typeof faultProjection> | undefined;
          library.items[1].getCollections = () => [];
          const adapter = collectionAdapter([], 201, true);
          const openRow = async () => {
            const view = await adapter.open({
              paper: PAPER_A,
              papers: [PAPER_A],
            });
            opened.push(view);
            return view;
          };
          try {
            await gateway.write({ papers: [{ path: PAPER_A, monitored }] });
            await boundary().rebuildTrackerLibraryIndex();
            assert.isEmpty(
              await raw.collections(),
              "no collection monitoring rule",
            );
            assert.deepEqual(
              [
                ...(settledValue(access.trackerLibraryIndex()).collections.get(
                  201,
                ) ?? []),
              ],
              [PAPER_A],
              "the gateway index establishes the only member",
            );
            const paper = (await raw.paper(PAPER_A))!;
            assert.equal(
              paper.monitored,
              monitored,
              "direct paper monitoring controls eligibility",
            );
            assert.isAbove(
              paper.unreadCount,
              0,
              "the member has durable unread citations",
            );
            if (input === "library-index") {
              Zotero.Items.getAll = (async () => {
                entered.resolve();
                await release.promise;
                throw new Error("injected collection membership failure");
              }) as typeof getAll;
              rebuild = boundary()
                .rebuildTrackerLibraryIndex()
                .catch((error: unknown) => error);
              await waitGate(entered.promise);
              if (state === "failed") {
                release.resolve();
                assert.instanceOf(await rebuild, Error);
              }
            } else {
              fault = faultProjection(input);
              if (state === "failed") fault.fail();
            }

            const view = await openRow();
            const observation = view.observe();
            const { marker, value } = observation.fields[0];
            const badge = observation.independent?.collectionBadges?.[0];
            fault?.restore();
            fault = undefined;
            release.resolve();
            await rebuild;
            Zotero.Items.getAll = getAll;
            await boundary().rebuildTrackerLibraryIndex();
            await gateway.write({});
            await view.settled();
            const recovered = view.observe();
            assert.deepEqual(
              { marker, value, state: badge?.state },
              { marker: "unavailable", value: undefined, state: "unavailable" },
              "unknown eligibility on a newly mounted row must visibly suppress its aggregate",
            );
            assert.isFalse(
              recovered.fields[0].marker,
              "the recovered row no longer qualifies eligibility",
            );
            assert.equal(
              recovered.fields[0].value,
              monitored ? "unread-folder" : undefined,
            );
            assert.deepEqual(
              recovered.independent?.collectionBadges?.[0],
              monitored
                ? {
                    state: "unread",
                    scope: null,
                    title: getString("collection-tree-citation-badge", {
                      args: { unread: paper.unreadCount, papers: 1 },
                    }),
                  }
                : { state: undefined, scope: undefined, title: undefined },
              "recovery reflects direct monitoring without a collection rule",
            );
          } finally {
            fault?.restore();
            release.resolve();
            await rebuild;
            Zotero.Items.getAll = getAll;
          }
        });
      }
    }
  }

  it("a collection without a monitored paper has no badge while the store writes", async function () {
    library.items[1].getCollections = () => [];
    await gateway.write({ papers: [{ path: PAPER_A, monitored: false }] });
    await boundary().rebuildTrackerLibraryIndex();
    assert.isEmpty(await raw.collections(), "no collection is monitored");
    const view = await collectionAdapter([], 201, true).open({
      paper: PAPER_A,
      papers: [PAPER_A],
    });
    opened.push(view);
    await view.settled();
    const badge = () => ({
      marker: view.observe().fields[0].marker,
      state: view.observe().independent?.collectionBadges?.[0].state,
    });
    const none = { marker: false as const, state: undefined };
    assert.deepEqual(badge(), none, "before the write");
    const reread = hold("summaries");
    releases.push(reread.release.resolve);
    const write = gateway.write({});
    await waitGate(reread.entered.promise);
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(badge(), none, "during the write");
    reread.release.resolve();
    await write;
    await view.settled();
    assert.deepEqual(badge(), none, "after the write");
  });

  for (const summariesFailed of [false, true]) {
    it(
      summariesFailed
        ? "T1/P1/C-1 a newly mounted indirect collection shows unavailable during summaries failure with a ready index"
        : "B-3 a newly mounted indirect collection shows unavailable during rebuild",
      async function () {
        const parentID = 202;
        const getCollection = Zotero.Collections.get;
        const getAll = Zotero.Items.getAll;
        const entered = deferred();
        const release = deferred();
        let rebuild: Promise<void> | undefined;
        Zotero.Collections.get = ((id: number) => {
          if (id === parentID)
            return {
              id: parentID,
              libraryID: 1,
              key: "PARENT22",
              parentID: false,
              getChildItems: () => [],
            } as unknown as Zotero.Collection;
          const collection = getCollection(id);
          return id === 201 && collection
            ? { ...collection, parentID }
            : collection;
        }) as typeof getCollection;
        library.items[1].getCollections = () => [];
        try {
          await gateway.write({
            papers: [{ path: PAPER_A, monitored: false }],
            collections: [{ path: COLLECTION_A, monitored: true }],
          });
          await boundary().rebuildTrackerLibraryIndex();
          assert.deepEqual(
            await raw.collections(),
            [{ path: COLLECTION_A, monitored: true }],
            "only the descendant collection has a direct rule",
          );
          assert.isFalse(
            (await raw.summaries()).find(({ path }) => path === PAPER_A)
              ?.monitored,
            "the paper is monitored through the descendant collection",
          );
          if (summariesFailed) {
            assert.exists(
              settledValue(access.trackerLibraryIndex()),
              "the gateway index starts ready",
            );
            failRead = "summaries";
            await gateway.write({}).catch(() => undefined);
            assert.isAbove(failedReads, 0, "the real summaries read failed");
            assert.exists(
              settledValue(access.trackerLibraryIndex()),
              "the gateway index remains ready",
            );
          } else {
            Zotero.Items.getAll = (async (
              ...args: Parameters<typeof getAll>
            ) => {
              entered.resolve();
              await release.promise;
              return getAll(...args);
            }) as typeof getAll;
            rebuild = boundary().rebuildTrackerLibraryIndex();
            await waitGate(entered.promise);
          }
          const view = await collectionAdapter([201], parentID).open({
            paper: PAPER_A,
            papers: [PAPER_A],
          });
          opened.push(view);
          // Registration decorates newly mounted rows synchronously. Waiting for
          // all view work here would also wait for the deliberately held index.
          const pending = view.observe().fields[0];
          release.resolve();
          await rebuild;
          if (summariesFailed) {
            failRead = undefined;
            await gateway.write({});
          }
          await view.settled();
          const current = view.observe();
          const unread = (await raw.summaries()).find(
            ({ path }) => path === PAPER_A,
          )!.unreadCount;
          assert.isAbove(unread, 0, "the rebuilt scope has unread citations");
          assert.deepEqual(
            { marker: pending.marker, value: pending.value },
            { marker: "unavailable", value: undefined },
            "a new indirect row has a visible unavailable marker and no aggregate while its count is unknown",
          );
          assert.equal(current.fields[0].value, "unread-folder");
          assert.isFalse(current.fields[0].marker);
          assert.deepEqual(
            current.independent?.collectionBadges?.[0],
            {
              state: "unread",
              scope: null,
              title: getString("collection-tree-citation-badge", {
                args: { unread, papers: 1 },
              }),
            },
            "the mounted parent paints the fresh indirect aggregate after the rebuild",
          );
        } finally {
          failRead = undefined;
          release.resolve();
          await rebuild?.catch(() => undefined);
          Zotero.Items.getAll = getAll;
          Zotero.Collections.get = getCollection;
        }
      },
    );
  }

  it("T3 overlapping writes retain only marked previous values until a read replaces them", async function () {
    const row = registryRow("center-detail");
    const view = await mount(row);
    const first = deferred();
    const second = deferred();
    const releaseFirst = deferred();
    const releaseSecond = deferred();
    releases.push(releaseFirst.resolve, releaseSecond.resolve);
    let commits = 0;
    f.files.onStep = async (at) => {
      if (at !== "after-commit") return;
      if (++commits === 1) {
        first.resolve();
        await releaseFirst.promise;
      } else {
        second.resolve();
        await releaseSecond.promise;
      }
    };
    const before = await expectedCurrent(raw, row, view);
    const one = gateway.mark({ paper: PAPER_A, work: "W2", read: true });
    await waitGate(first.promise);
    const two = gateway.mark({ paper: PAPER_B, work: "W2", read: false });
    try {
      assertPresentation(
        row,
        view,
        before.map((field) => expectedUpdating(row, field)),
        "two pending writes retain qualified values",
      );
      releaseFirst.resolve();
      await waitGate(second.promise);
      assertPresentation(
        row,
        view,
        before.map((field) => expectedUpdating(row, field)),
        "the first overlapping settlement keeps the qualified values",
      );
      releaseSecond.resolve();
      await Promise.all([one, two]);
      await view.settled();
      await expectFresh(raw, row, view);
    } finally {
      releaseFirst.resolve();
      releaseSecond.resolve();
      await Promise.allSettled([one, two]);
    }
  });

  it("S-2 overlapping writes coalesce the summaries reload and publish only the current result", async function () {
    const row = registryRow("center-detail");
    const view = await mount(row);
    const firstCommit = deferred();
    const release = deferred();
    const publications: ReturnType<typeof gateway.projection.summary>[] = [];
    const unsubscribe = gateway.projection.subscribe(() => {
      publications.push(gateway.projection.summary(PAPER_A));
    });
    const initialReads = summaryReads;
    maximumSummaryReadsInFlight = 0;
    let detailReads = 0;
    let detailReadsInFlight = 0;
    let maximumDetailReadsInFlight = 0;
    const citations = gateway.citations;
    gateway.citations = async (path) => {
      if (path !== PAPER_A) return citations.call(gateway, path);
      detailReads++;
      detailReadsInFlight++;
      maximumDetailReadsInFlight = Math.max(
        maximumDetailReadsInFlight,
        detailReadsInFlight,
      );
      try {
        return await citations.call(gateway, path);
      } finally {
        detailReadsInFlight--;
      }
    };
    f.files.onStep = async (step) => {
      if (step !== "after-commit") return;
      firstCommit.resolve();
      await release.promise;
    };
    const first = gateway.mark({ paper: PAPER_A, work: "W2", read: true });
    let second: Promise<unknown> | undefined;
    try {
      await waitGate(firstCommit.promise);
      second = gateway.mark({ paper: PAPER_A, work: "W2", read: false });
      release.resolve();
      await Promise.all([first, second]);
      await view.settled();
      assert.equal(
        maximumSummaryReadsInFlight,
        1,
        "at most one summaries reload is in flight",
      );
      assert.equal(
        maximumDetailReadsInFlight,
        1,
        "at most one read is in flight for the shown paper",
      );
      assert.deepEqual(
        {
          summaryReloads: summaryReads - initialReads,
          detailReads,
          publications: publications.map(
            (read) => settledValue(read)?.unreadCount,
          ),
        },
        { summaryReloads: 1, detailReads: 1, publications: [1] },
        "one reread per view and only the final publication for overlapping writes",
      );
      await expectFresh(raw, row, view);
    } finally {
      release.resolve();
      f.files.onStep = undefined;
      unsubscribe();
      await Promise.allSettled([first, second]);
      gateway.citations = citations;
    }
  });

  async function driveReload({ failure }: { failure: boolean }) {
    const firstReload = hold("summaries");
    const publications: ReturnType<typeof gateway.projection.summary>[] = [];
    const unsubscribe = gateway.projection.subscribe(() => {
      publications.push(gateway.projection.summary(PAPER_A));
    });
    const first = gateway.mark({ paper: PAPER_A, work: "W2", read: true });
    let waiterSettled = false;
    const outcomes = Promise.allSettled([first]).then((result) => {
      waiterSettled = true;
      return result;
    });
    let second: Promise<unknown> | undefined;
    let currentReload: ReturnType<typeof hold> | undefined;
    try {
      await waitGate(firstReload.entered.promise);
      assert.equal(
        (await raw.paper(PAPER_A))?.unreadCount,
        0,
        "the held reload has read the committed first mark",
      );
      second = gateway.mark({ paper: PAPER_A, work: "W2", read: false });
      void second.catch(() => undefined);
      currentReload = hold("summaries");
      const noticesBefore = [...f.notices];
      const readyBefore = gateway.projection.ready;
      if (failure) failRead = "summaries";
      firstReload.release.resolve();
      await waitGate(currentReload.entered.promise);
      const beforeCurrent = [...publications];
      const noticesAfter = [...f.notices];
      const ready = gateway.projection.ready;
      const prematureWaiter = waiterSettled;
      failRead = undefined;
      currentReload.release.resolve();
      await second;
      const fresh = (await raw.paper(PAPER_A))?.unreadCount;
      assert.equal(fresh, 1, "the second mark changed the durable result");
      assert.deepEqual(
        {
          beforeCurrent: beforeCurrent.map(
            (read) => settledValue(read)?.unreadCount,
          ),
          publications: publications.map(
            (read) => settledValue(read)?.unreadCount,
          ),
        },
        { beforeCurrent: [], publications: [fresh] },
        "the superseded reload never publishes and only the current result reaches subscribers",
      );
      assert.deepEqual(
        noticesAfter,
        noticesBefore,
        "an obsolete failure emits no suspension notice",
      );
      assert.equal(
        ready,
        readyBefore,
        "obsolete work cannot change projection readiness",
      );
      assert.isFalse(
        prematureWaiter,
        "the old waiter is still waiting while the covering reload is held",
      );
      assert.equal(
        (await outcomes)[0].status,
        "fulfilled",
        "the first waiter settles with its covering reload",
      );
    } finally {
      firstReload.release.resolve();
      currentReload?.release.resolve();
      heldRead = undefined;
      failRead = undefined;
      unsubscribe();
      await Promise.allSettled([first, second]);
    }
  }

  it("F1 keeps the monitored set across an unread mark and replaces it across monitoring changes and a reopen", async function () {
    const before = getEffectiveMonitoringSnapshot();
    const revision = getMonitoringStateRevision();
    await gateway.mark({ paper: PAPER_A, work: "W2", read: true });
    const after = getEffectiveMonitoringSnapshot();
    assert.isFalse(
      Boolean(before.pending || after.pending),
      "both set reads are ready",
    );
    const afterMark = {
      sameSet:
        "itemIdentities" in before &&
        "itemIdentities" in after &&
        after.itemIdentities === before.itemIdentities,
      sameItems:
        "items" in before && "items" in after && after.items === before.items,
      revision: getMonitoringStateRevision() - revision,
    };
    const change = async (write: Parameters<TrackerRuntime["write"]>[0]) => {
      const previous = getMonitoringStateRevision();
      await gateway.write(write);
      assert.equal(getMonitoringStateRevision(), previous + 1);
    };
    await change({ papers: [{ path: PAPER_A, monitored: false }] });
    assert.notInclude(getEffectiveMonitoredItems(), library.items[0]);
    await change({ collections: [{ path: COLLECTION_A, monitored: true }] });
    assert.include(getEffectiveMonitoredItems(), library.items[0]);
    await change({ collections: [{ path: COLLECTION_A, monitored: false }] });
    assert.notInclude(getEffectiveMonitoredItems(), library.items[0]);
    await change({ papers: [{ path: PAPER_A, monitored: true }] });
    assert.include(getEffectiveMonitoredItems(), library.items[0]);
    const previous = getMonitoringStateRevision();
    await stopTrackerRuntime();
    const closed = getMonitoringStateRevision();
    await running(f);
    assert.isAtLeast(closed, previous);
    assert.isAbove(getMonitoringStateRevision(), closed, "new runtime");
    assert.include(getEffectiveMonitoredItems(), library.items[0]);
    assert.deepEqual(afterMark, {
      sameSet: true,
      sameItems: true,
      revision: 0,
    });
  });

  it("F1 restores collection-only monitoring after caching the set while suspended", async function () {
    await gateway.write({
      papers: [PAPER_A, PAPER_B].map((path) => ({ path, monitored: false })),
      collections: [{ path: COLLECTION_A, monitored: true }],
    });
    const item = library.items[0];
    const shownCount = () =>
      renderStatusCell(
        Zotero.getMainWindow().document,
        citationStatusData(item),
      ).textContent;
    assert.isFalse(isPaperDirectlyMonitored(item));
    assert.include(getEffectiveMonitoredItems(), item);
    assert.equal(shownCount(), "1");
    const ready = getMonitoringStateRevision();
    failRead = "summaries";
    const failure = await gateway.write({}).catch((error: unknown) => error);
    assert.instanceOf(failure, Error);
    assert.isFalse(gateway.projection.ready);
    const suspended = getMonitoringStateRevision();
    // S1's readiness query is safe here even though no set can be read.
    getEffectiveMonitoringSnapshot();
    assert.equal(gateway.projection.summaries().kind, "failed");
    assert.equal(
      citationStatusData(item).kind,
      "store-unavailable",
      "the column withdraws the count while suspended",
    );
    failRead = undefined;
    await gateway.write({});
    assert.include(
      getEffectiveMonitoredItems(),
      item,
      "collection rule still applies",
    );
    assert.equal(shownCount(), "1", "the recovered count reaches the column");
    assert.equal(
      suspended,
      ready + 1,
      "suspension changes monitoring readiness",
    );
    assert.isAbove(
      getMonitoringStateRevision(),
      suspended,
      "recovery changes readiness",
    );
  });

  for (const scenario of [
    "single write",
    "overlapping writes",
    "failed write",
    "failed reread",
    "overtaken reread",
  ] as const) {
    it(`F2 announces availability changes to all four views through a ${scenario}`, async function () {
      const views: {
        row: UnreadView;
        view: MountedView;
        before: Presentation;
      }[] = [];
      for (const id of [
        "column",
        "collection-badges",
        "center-sidebar",
        "map",
      ]) {
        const row = registryRow(id);
        const view = await mount(row);
        views.push({
          row,
          view,
          before: await expectedCurrent(raw, row, view),
        });
      }
      const column = views[0];
      let paintedColumn = column.view.observe().fields;
      const previousStamp = access.unreadReadStamp({ index: true });
      const events: string[] = [];
      const checkpoints: { phase: string; notices: string[] }[] = [];
      const redraw = subscribeToCitationUiChanges((change) => {
        // Mirror the main window's invalidation wiring, with the matrix's
        // paint collector standing in for the native item tree's redraw.
        const plan = citationUiRefreshPlan(change);
        if (plan.trackingColumn !== "none") {
          events.push("column redraw");
          paintedColumn = column.view.observe().fields;
        }
        if (plan.collectionTree)
          refreshCollectionTreeCitationBadges(change.targets);
        if (change.kind === "monitoring") events.push(change.kind);
      });
      const unsubscribe = access.subscribeTrackerAvailability(() =>
        events.push("availability"),
      );
      const unpublish = gateway.projection.subscribe(() =>
        events.push("projection"),
      );
      const renders = new Map<object, number>();
      const render = CenterSidebar.prototype.render;
      CenterSidebar.prototype.render = function () {
        renders.set(this, (renders.get(this) ?? 0) + 1);
        render.call(this);
      };
      const commit = deferred();
      const release = deferred();
      const secondCommit = deferred();
      const releaseSecond = deferred();
      const reread = hold("summaries");
      const writes: Promise<unknown>[] = [];
      let replacement: ReturnType<typeof hold> | undefined;
      const observes = ({ row, view }: (typeof views)[number]) =>
        row.id === "column" ? paintedColumn : view.observe().fields;
      // Check the already-painted views while the write queue is stopped.
      // No refresh, filter change or call to the global idle seam can heal them.
      const intermediate = async (phase: string) => {
        assert.equal(
          access.unreadAvailability(previousStamp),
          "updating",
          phase,
        );
        for (const fixture of views) {
          const expected = fixture.before.map((field) =>
            expectedUpdating(fixture.row, field),
          );
          await until(
            () => {
              const actual = observes(fixture);
              return (
                actual.every(
                  ({ marker }, index) => marker === expected[index].marker,
                ) && matchesPresentation(actual, expected)
              );
            },
            fixture.row.id + " displays updating at " + phase,
          );
        }
        checkpoints.push({ phase, notices: events.splice(0).sort() });
      };
      const issue = (read: boolean, work = "W2") => {
        const result = gateway.mark({ paper: PAPER_A, work, read }).then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        );
        writes.push(result);
        return result;
      };
      try {
        if (scenario === "overlapping writes") {
          let commits = 0;
          f.files.onStep = async (step) => {
            if (step !== "after-commit") return;
            if (++commits === 1) {
              commit.resolve();
              await release.promise;
            } else {
              secondCommit.resolve();
              await releaseSecond.promise;
            }
          };
        }
        const first = issue(
          true,
          scenario === "failed write" ? "invalid" : "W2",
        );
        if (scenario === "overlapping writes") {
          await waitGate(commit.promise);
          await intermediate("first submission");
          issue(false);
          await intermediate("second submission");
          release.resolve();
          await waitGate(secondCommit.promise);
          await intermediate("first settlement");
          releaseSecond.resolve();
          await waitGate(reread.entered.promise);
          await intermediate("final settlement");
        } else {
          await waitGate(reread.entered.promise);
          await intermediate("settlement while reread is held");
          if (scenario === "overtaken reread") {
            replacement = hold("summaries");
            issue(false);
            await intermediate("second submission");
            reread.release.resolve();
            await waitGate(replacement.entered.promise);
            await intermediate("replacement reread is held");
          }
        }

        const failedReread = scenario === "failed reread";
        if (failedReread) failRead = "summaries";
        renders.clear();
        (replacement ?? reread).release.resolve();
        await Promise.all(writes);
        assert.equal(
          access.trackerStoreRevision(),
          previousStamp.store + 2 * writes.length,
          "each submission and settlement advances the generation",
        );
        const outcome = await first;
        if (failedReread || scenario === "failed write")
          assert.property(outcome, "error");
        else assert.deepEqual(outcome, { value: true });
        for (const fixture of views) {
          const { row, view, before } = fixture;
          await view.settled();
          const expected = failedReread
            ? before.map((field) => expectedUnavailable(row, field))
            : await expectedCurrent(raw, row, view);
          const actual = observes(fixture);
          assert.deepEqual(
            actual.map(({ marker }) => marker),
            expected.map(({ marker }) => marker),
            row.id +
              " paints the published availability without a retained marker",
          );
          comparePresentation(actual, expected, row.id + " after publication");
        }
        checkpoints.push({
          phase: "publication",
          notices: events.splice(0).sort(),
        });
        const notice = ["availability", "column redraw"];
        assert.deepEqual(checkpoints, [
          ...(scenario === "overlapping writes"
            ? [
                { phase: "first submission", notices: notice },
                { phase: "second submission", notices: notice },
                // The values stay updating: a settlement changes nothing.
                { phase: "first settlement", notices: [] },
                { phase: "final settlement", notices: [] },
              ]
            : [{ phase: "settlement while reread is held", notices: notice }]),
          ...(scenario === "overtaken reread"
            ? [
                { phase: "second submission", notices: notice },
                { phase: "replacement reread is held", notices: [] },
              ]
            : []),
          {
            phase: "publication",
            notices: [
              ...notice,
              ...(failedReread ? ["monitoring"] : []),
              "projection",
            ],
          },
        ]);
        assert.deepEqual(
          [...renders.values()],
          [1, 1],
          "one publication starts one repaint in each open Center",
        );
      } finally {
        f.files.onStep = undefined;
        release.resolve();
        releaseSecond.resolve();
        reread.release.resolve();
        replacement?.release.resolve();
        await Promise.all(writes);
        CenterSidebar.prototype.render = render;
        redraw();
        unsubscribe();
        unpublish();
      }
    });
  }

  it("F4 shares in-flight card reads and reads again after settlement, mutation and reopen", async function () {
    requestedCards.length = 0;
    const gate = hold("citations");
    const first = access.trackerCitations(PAPER_A);
    const second = access.trackerCitations(PAPER_A);
    const initial = await (async () => {
      try {
        await waitGate(gate.entered.promise);
        gate.release.resolve();
        const answers = await Promise.all([first, second]);
        for (const answer of answers)
          assert.sameMembers(
            settledValue(answer).map(({ work }) => work),
            ["W1", "W2"],
          );
        return requestedCards.length;
      } finally {
        heldRead = undefined;
        gate.release.resolve();
        await Promise.allSettled([first, second]);
      }
    })();
    settledValue(await access.trackerCitations(PAPER_A));
    assert.equal(
      requestedCards.length - initial,
      1,
      "settled answers are not cached",
    );
    await gateway.mark({ paper: PAPER_A, work: "W2", read: true });
    const fresh = settledValue(await access.trackerCitations(PAPER_A));
    assert.isFalse(fresh.find(({ work }) => work === "W2")?.unread);
    assert.equal(
      requestedCards.length - initial,
      2,
      "new generation reads the store",
    );
    await stopTrackerRuntime();
    await running(f);
    settledValue(await access.trackerCitations(PAPER_A));
    assert.deepEqual(requestedCards.slice(initial), [
      PAPER_A,
      PAPER_A,
      PAPER_A,
    ]);
    assert.equal(initial, 1, "two callers in flight consumed one store read");
  });

  it("W-8 shares a failed read with its waiter and lets a later call read again", async function () {
    const gate = hold("citations", new Error("shared card read failed"));
    requestedCards.length = 0;
    const first = gateway.citations(PAPER_A);
    const second = gateway.citations(PAPER_A);
    try {
      await waitGate(gate.entered.promise);
      // The in-flight read keeps its local gate. A subsequent store read
      // succeeds, so a silent retry by either caller is visible.
      heldRead = undefined;
      gate.release.resolve();
      const shared = await Promise.all([first, second]);
      assert.deepEqual(
        {
          reads: requestedCards.slice(),
          answers: shared.map(({ kind }) => kind),
        },
        { reads: [PAPER_A], answers: ["failed", "failed"] },
      );
      assert.equal((await gateway.citations(PAPER_A)).kind, "value");
      assert.deepEqual(requestedCards, [PAPER_A, PAPER_A]);
    } finally {
      heldRead = undefined;
      gate.release.resolve();
      await Promise.allSettled([first, second]);
    }
  });

  it("F4 invalidates both callers of a shared read when a write is submitted", async function () {
    requestedCards.length = 0;
    const gate = hold("citations");
    const first = access.trackerCitations(PAPER_A);
    const second = access.trackerCitations(PAPER_A);
    let write: Promise<boolean> | undefined;
    try {
      await waitGate(gate.entered.promise);
      write = gateway.mark({ paper: PAPER_A, work: "W2", read: true });
      assert.deepEqual(
        await waitGate(
          access.trackerCitations(PAPER_A),
          "a new-generation caller waited for the obsolete read",
        ),
        { kind: "pending" },
        "a new-generation caller cannot join the held read",
      );
      gate.release.resolve();
      assert.deepEqual(await Promise.all([first, second]), [
        { kind: "pending" },
        { kind: "pending" },
      ]);
      await write;
      assert.deepEqual(requestedCards, [PAPER_A]);
    } finally {
      gate.release.resolve();
      heldRead = undefined;
      await Promise.allSettled([first, second, write]);
    }
  });

  for (const cancel of [false, true]) {
    it(`F4 the API caller ${cancel ? "can cancel without cancelling the shared read" : "can order relations without mutating the shared cards"}`, async function () {
      const storeOrder = (await raw.citations(PAPER_A)).map(({ work }) => work);
      const expectedOrder = [...storeOrder].reverse();
      reverseCardRows = true;
      requestedCards.length = 0;
      const source = new StoreTrackerReadSource(
        "shared-card-read",
        access.trackerMonitoringPeek,
      );
      const controller = createZoteroAbortController();
      const gate = hold("citations");
      // Start the cancellable consumer first so its cancellation would affect
      // both callers if it controlled the lifetime of their shared read.
      const api = source
        .relations(a, "citations", 0, 20, controller.signal)
        .then(
          (value) => ({ value }),
          (error: unknown) => ({ error }),
        );
      const continuing = access.trackerCitations(PAPER_A);
      try {
        await waitGate(gate.entered.promise);
        if (cancel) controller.abort();
        gate.release.resolve();
        const outcome = await api;
        if (cancel) {
          assert.propertyVal(
            "error" in outcome && outcome.error,
            "code",
            "CANCELLED",
          );
        } else {
          assert.propertyVal(
            "value" in outcome && outcome.value,
            "state",
            "present",
          );
        }
        const cards = settledValue(await continuing);
        assert.deepEqual(
          cards.map(({ work }) => work),
          expectedOrder,
          "the other caller gets the original store order",
        );
        assert.deepEqual(requestedCards, [PAPER_A]);
      } finally {
        controller.abort();
        gate.release.resolve();
        heldRead = undefined;
        await Promise.allSettled([api, continuing]);
        reverseCardRows = false;
      }
    });
  }

  it("T3 a retained zero stays without a mark until the settlement read succeeds", async function () {
    const row = registryRow("column");
    await gateway.mark({ paper: PAPER_A, work: "W2", read: true });
    const view = await mount(row, false);
    const before = await expectedCurrent(raw, row, view);
    assert.isTrue(
      before.some(
        (field) => JSON.stringify(field.value) === JSON.stringify(bellPaths),
      ),
      "confirmed zero before the new reminder",
    );
    const committed = deferred();
    const releaseCommit = deferred();
    releases.push(releaseCommit.resolve);
    f.files.onStep = async (step) => {
      if (step === "after-commit") {
        committed.resolve();
        await releaseCommit.promise;
      }
    };
    const refresh = hold("summaries");
    const write = gateway.mark({ paper: PAPER_A, work: "W2", read: false });
    const assertRetained = () => {
      assertPresentation(
        row,
        view,
        before,
        "the retained zero has no mark, also during the settlement reread",
      );
    };
    try {
      await waitGate(committed.promise);
      assertRetained();
      releaseCommit.resolve();
      await waitGate(refresh.entered.promise);
      assertRetained();
      refresh.release.resolve();
      heldRead = undefined;
      await write;
      await view.settled();
      await expectFresh(raw, row, view);
      assert.isTrue(
        view
          .observe()
          .fields.some(
            (field) =>
              JSON.stringify(field.value) ===
              JSON.stringify([...bellPaths, "1"]),
          ),
        "view.observe().fields.some((field) => field.value === 1) must be true",
      );
    } finally {
      releaseCommit.resolve();
      refresh.release.resolve();
      await write.catch(() => undefined);
    }
  });

  it("T2 equal-count version correction rereads cards and cross-paper marks", async function () {
    const row = registryRow("center-detail");
    await gateway.recordCheck(
      check(f.files, PAPER_A, [
        "W1",
        { id: "W2", facts: PREPRINT },
        { id: "W3", facts: JOURNAL },
      ]),
    );
    await gateway.recordCheck(check(f.files, PAPER_B, ["W1", "W2", "W3"]));
    const view = await mount(row);
    const before = await raw.summaries();
    await gateway.recordCheck(
      check(f.files, PAPER_B, [
        "W1",
        "W2",
        { id: "W3", facts: { ...JOURNAL, firstAuthor: "Different Author" } },
      ]),
    );
    await view.settled();
    assert.deepEqual(
      (await raw.summaries()).map((p) => p.unreadCount),
      before.map((p) => p.unreadCount),
      "(await raw.summaries()).map((p) => p.unreadCount) must match before.map((p) => p.unreadCount)",
    );
    await expectFresh(raw, row, view);
    await gateway.mark({ paper: PAPER_B, work: "W2", read: true });
    await view.settled();
    await expectFresh(raw, row, view);
    view.select(PAPER_B);
    await view.settled();
    await expectFresh(raw, row, view, true);
    view.filter("all");
    await view.settled();
    await expectFresh(raw, row, view);
  });

  async function driveIndex({
    failure,
    order,
  }: {
    failure: boolean;
    order: "before" | "after";
  }) {
    const row = registryRow("collection-badges");
    const view = await mount(row);
    const before = await expectedCurrent(raw, row, view);
    const getAll = Zotero.Items.getAll;
    const oldEntered = deferred();
    const currentEntered = deferred();
    const releaseOld = deferred();
    const releaseCurrent = deferred();
    releases.push(releaseOld.resolve, releaseCurrent.resolve);
    let builds = 0;
    Zotero.Items.getAll = (async (...args: Parameters<typeof getAll>) => {
      if (++builds === 1) {
        const items = await getAll(...args);
        oldEntered.resolve();
        await releaseOld.promise;
        if (failure) throw new Error("old library index build failed");
        return items;
      }
      currentEntered.resolve();
      await releaseCurrent.promise;
      return [];
    }) as typeof getAll;
    const first = boundary()
      .rebuildTrackerLibraryIndex()
      .catch(() => undefined);
    let second: Promise<void> | undefined;
    let idle: Promise<void> | undefined;
    try {
      await waitGate(oldEntered.promise);
      second = boundary().rebuildTrackerLibraryIndex();
      await waitGate(currentEntered.promise);
      if (order === "after") {
        releaseCurrent.resolve();
        await second;
        scope.get(view)!.papers = [];
        await until(
          () => view.observe().fields[0].marker === false,
          "replacement index metadata painted",
        );
      }
      const beforeOld = view.observe().fields;
      const index = access.trackerLibraryIndex();
      assertReaderState(
        index,
        order === "before" ? "pending" : "value",
        "replacement library index before the obsolete build settles",
      );
      releaseOld.resolve();
      await first;
      let reportedIdle = false;
      idle = view.settled().then(() => {
        reportedIdle = true;
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      assert.deepEqual(
        access.trackerLibraryIndex(),
        index,
        "obsolete build cannot replace the current index",
      );
      comparePresentation(
        view.observe().fields,
        beforeOld,
        "obsolete build leaves paint untouched",
      );
      if (order === "before") {
        assert.isFalse(
          reportedIdle,
          "obsolete cleanup cannot withdraw the held index from idle tracking",
        );
        assertPresentation(
          row,
          view,
          before.map((field) => expectedUnavailable(row, field)),
          "old index completion cannot publish a dot or zero",
        );
      }
      releaseCurrent.resolve();
      await Promise.all([first, second]);
      await idle;
      await view.settled();
      scope.get(view)!.papers = [];
      await expectFresh(raw, row, view);
    } finally {
      releaseOld.resolve();
      releaseCurrent.resolve();
      await Promise.allSettled([first, second, idle]);
      Zotero.Items.getAll = getAll;
    }
  }

  for (const id of centerReads) {
    for (const invalidation of ["selection", "index", "store"] as const) {
      for (const failure of [false, true]) {
        it(`T3 ${id}: ${invalidation} alone invalidates a delayed ${failure ? "rejection" : "read"}`, async function () {
          const row = registryRow(id);
          const view = await mount(row);
          const gate = hold(
            "citations",
            failure ? new Error("obsolete view read rejected") : undefined,
          );
          view.select(PAPER_B);
          let change: Promise<unknown> | undefined;
          let current: ReturnType<typeof hold> | undefined;
          let publication:
            | ReturnType<NonNullable<MountedView["watchObsoletePublication"]>>
            | undefined;
          try {
            await waitGate(gate.entered.promise);
            if (invalidation === "selection") view.select(PAPER_A);
            else if (invalidation === "index")
              change = boundary().rebuildTrackerLibraryIndex();
            else
              change = gateway.mark({ paper: PAPER_A, work: "W2", read: true });
            // Capture the next read independently of the first gate. The
            // first result must be discarded even if the other generations
            // and selection are unchanged.
            current = hold("citations");
            // Start observing before the obsolete promise is released. Mutation
            // records retain even a current marker that the next read withdraws.
            // Invalidation must have withdrawn the earlier publication before
            // the held read returns. Do not treat its legitimate withdrawal as
            // the obsolete result being published.
            const currentPresentation = await expectedCurrent(raw, row, view);
            const unavailablePresentation = currentPresentation.map((field) =>
              expectedUnavailable(row, field),
            );
            const invalidated = () =>
              matchesPresentation(
                view.observe().fields,
                unavailablePresentation,
              );
            const deadline = Date.now() + 5000;
            while (!invalidated() && Date.now() < deadline)
              await new Promise<void>((resolve) => setTimeout(resolve, 20));
            assert.isTrue(
              invalidated(),
              id + " invalidation precedes release of the old read",
            );
            publication = view.watchObsoletePublication!(
              unavailablePresentation,
            );
            gate.release.resolve();
            await waitGate(current.entered.promise);
            publication.assertNone();
            publication.stop();
            assertPresentation(
              row,
              view,
              unavailablePresentation,
              "released obsolete read cannot publish before replacement",
            );
            current.release.resolve();
            heldRead = undefined;
            await change;
            await view.settled();
            if (id === map && failure && invalidation !== "store") {
              // The new map request can share the failed read. A map retry
              // is scheduled independently of the in-flight view work.
              const replacement = await expectedCurrent(raw, row, view, {
                shownFilter: view.shownFilter?.(),
              });
              await until(
                () => matchesPresentation(view.observe().fields, replacement),
                "the map's own retry paints the current result",
              );
            }
            await expectFresh(raw, row, view, true);
            if (id === "center-detail" && invalidation === "index") {
              view.filter("all");
              await view.settled();
            }
            await expectFresh(raw, row, view);
            if (id === "center-detail")
              assert.equal(
                maximumInFlight,
                1,
                "one selected-paper read in flight",
              );
          } finally {
            publication?.stop();
            gate.release.resolve();
            current?.release.resolve();
            await Promise.allSettled([change]);
          }
        });
      }
    }
  }

  async function driveCenterRead(
    id: string,
    {
      component,
      failure,
      order,
    }: { component: string; failure: boolean; order: "before" | "after" },
  ) {
    const row = registryRow(id);
    // Opening a Center rebuilds the shared index. Open the standby before
    // capturing the ticket so closing the first window isolates lifetime.
    const standby = component === "lifetime" ? await mount(row) : undefined;
    const heldPath = standby || component === "selection" ? PAPER_B : PAPER_A;
    const view = await mount(
      row,
      true,
      component === "selection" ? [PAPER_A] : [PAPER_A, PAPER_B],
    );
    await standby?.settled();
    if (standby)
      assert.notStrictEqual(view.window, standby.window, "two Center windows");
    const original = gateway;
    const read = original.citations.bind(original);
    const entered = deferred();
    const release = deferred();
    const returned = deferred();
    const currentEntered = deferred();
    const currentRelease = deferred();
    releases.push(release.resolve, currentRelease.resolve);
    let startup: ReturnType<typeof hold> | undefined;
    let opening: ReturnType<typeof startTrackerRuntime> | undefined;
    let calls = 0;
    let held = false;
    let replacing = false;
    const timerWindow = id === map ? view.window : undefined;
    const schedule = timerWindow?.setTimeout;
    let retries = 0;
    if (timerWindow && schedule) {
      timerWindow.setTimeout = ((...args: Parameters<typeof schedule>) => {
        if (args[1] === 2000) retries++;
        return schedule.apply(timerWindow, args);
      }) as typeof schedule;
    }
    const replacement = standby ?? view;
    const openReplacement = async () => {
      const started = await opening;
      assert.equal(started?.kind, "running", "replacement store opened");
      if (started?.kind === "running") gateway = started.runtime;
      await boundary().rebuildTrackerLibraryIndex();
      replacement.select(heldPath);
    };
    try {
      original.citations = async (path) => {
        calls++;
        const cards = await read(path);
        if (path === heldPath && !held) {
          held = true;
          entered.resolve();
          await release.promise;
          returned.resolve();
          if (failure)
            return failCitationValue(new Error("obsolete view read failed"));
          return mapCitationValue(cards, (value) =>
            value.map((card) => ({ ...card, unread: card.work === "W1" })),
          );
        }
        if (replacing && order === "before") {
          currentEntered.resolve();
          await currentRelease.promise;
        }
        return cards;
      };
      const refreshMap = id === map && heldPath === PAPER_A;
      if (refreshMap) await gateway.write({});
      const store = access.trackerStoreRevision();
      const index = access.trackerLibraryIndex();
      if (!refreshMap) view.select(heldPath);
      await waitGate(entered.promise);
      replacing = true;
      if (standby) {
        view.dispose();
        await until(() => view.window!.closed, "the original window closed");
        replacement.show();
        if (order === "after") replacement.select(heldPath);
      } else if (component === "opening") {
        await stopTrackerRuntime();
        startup = order === "before" ? hold("summaries") : undefined;
        opening = startTrackerRuntime(f.environment);
        if (startup) await waitGate(startup.entered.promise);
        else await openReplacement();
      } else if (component === "selection") view.select(PAPER_A);
      else if (component === "index")
        await boundary().rebuildTrackerLibraryIndex();
      else
        await gateway.recordCheck(check(f.files, heldPath, ["W1", "W2", "W3"]));

      if (order === "after") {
        // The standby's toolbar still describes A while its B read is in
        // flight. Compare B's paint against the oracle for the actual filter.
        const changingDetailFilter = id === detail && standby;
        const filters = changingDetailFilter
          ? row.filters
          : [replacement.shownFilter?.()];
        const expected = new Map(
          await Promise.all(
            filters.map(
              async (shownFilter) =>
                [
                  shownFilter,
                  await expectedCurrent(raw, row, replacement, { shownFilter }),
                ] as const,
            ),
          ),
        );
        await until(() => {
          const paint = expected.get(
            changingDetailFilter ? replacement.shownFilter?.() : filters[0],
          );
          return Boolean(
            paint && matchesPresentation(replacement.observe().fields, paint),
          );
        }, "the current render completes before the obsolete read settles");
      } else if (!startup && !standby) await waitGate(currentEntered.promise);
      const before = replacement.observe().fields;
      const beforeCount = calls;
      const beforeRetries = retries;
      release.resolve();
      await waitGate(returned.promise);
      if (order === "after") {
        if (standby) await view.settled();
        await replacement.settled();
      } else await new Promise<void>((resolve) => setTimeout(resolve, 0));

      if (component !== "store" && component !== "opening")
        assert.equal(
          access.trackerStoreRevision(),
          store,
          "no intervening store change",
        );
      if (component !== "index" && component !== "opening")
        assert.strictEqual(
          access.trackerLibraryIndex(),
          index,
          "same published index",
        );
      assert.equal(
        calls,
        beforeCount,
        "obsolete settlement cannot start another read",
      );
      assert.equal(
        retries,
        beforeRetries,
        "obsolete failure cannot schedule a map card retry",
      );
      if (id === map) {
        // Both sides are observations, including the exact graph drawing.
        assert.deepEqual(
          replacement.observe().fields,
          before,
          "map whole unread presentation: obsolete completion leaves the current render intact",
        );
      } else {
        assertPresentation(
          row,
          replacement,
          before,
          "obsolete completion leaves the current render intact",
        );
      }
      currentRelease.resolve();
      if (standby && order === "before") replacement.select(heldPath);
      if (startup) {
        startup.release.resolve();
        heldRead = undefined;
        await openReplacement();
      }
      await replacement.settled();
      await expectFresh(raw, row, replacement, true);
    } finally {
      release.resolve();
      currentRelease.resolve();
      startup?.release.resolve();
      heldRead = undefined;
      await opening;
      original.citations = read;
      if (timerWindow && schedule && !timerWindow.closed)
        timerWindow.setTimeout = schedule;
    }
  }
  async function driveRepeatedRead(
    id: string,
    {
      component,
      failure,
      order,
    }: { component: string; failure: boolean; order: "before" | "after" },
  ) {
    const row = registryRow(id);
    const view = await mount(row);
    const initial = await expectedCurrent(raw, row, view);
    const distinguishPayload = component === "request";
    const replacementCards = async (path: ObjectPath) =>
      (await raw.citations(path)).map((card) =>
        path === PAPER_A ? { ...card, unread: false } : card,
      );
    const replacementStore: TrackerStore = Object.create(raw, {
      citations: { value: replacementCards },
    });
    const payload = distinguishPayload
      ? await expectedCurrent(replacementStore, row, view)
      : initial;
    const keepsLatest = id === menu && distinguishPayload;
    const current = keepsLatest
      ? payload.map((field) =>
          field.id === "a-latest"
            ? {
                ...field,
                extra: [getString("menu-most-recent-unread-citation")],
              }
            : field,
        )
      : payload;
    if (distinguishPayload)
      assert.isFalse(
        matchesPresentation(view.observe().fields, current),
        "the replacement oracle differs from the initial paint",
      );
    const read = gateway.citations.bind(gateway);
    const originalRuntime = gateway;
    const oldEntered = deferred();
    const oldRelease = deferred();
    const oldReturned = deferred();
    const nextEntered = deferred();
    const nextRelease = deferred();
    const generation = access.trackerStoreRevision();
    const index = access.trackerLibraryIndex();
    const relevantFields = (fields: Presentation) =>
      id === menu
        ? fields.filter((field) => field.paths.includes(PAPER_A))
        : fields;
    const requestCurrent = async (dropMenuRead = false) => {
      if (id === detail)
        notifyCitationUiChanged({ kind: "citation-results", targets: [a] });
      else {
        if (dropMenuRead) await rebuildUnreadCitationActionIndex();
        view.select(PAPER_A);
      }
    };
    let reads = 0;
    let restoreReplacement: (() => void) | undefined;
    try {
      const controlRead =
        (source: typeof read): typeof read =>
        async (path) => {
          if (path !== PAPER_A) return source(path);
          const attempt = ++reads;
          const cards = await source(path);
          if (attempt === 1) {
            oldEntered.resolve();
            await oldRelease.promise;
            oldReturned.resolve();
            if (failure)
              return failCitationValue(
                new Error("obsolete view read rejected"),
              );
            return mapCitationValue(cards, (value) =>
              value.map((card) => ({ ...card, unread: card.work === "W1" })),
            );
          }
          if (attempt === 2) {
            nextEntered.resolve();
            await nextRelease.promise;
            if (distinguishPayload)
              return mapCitationValue(cards, (value) =>
                value.map((card) => ({ ...card, unread: false })),
              );
          }
          return cards;
        };
      originalRuntime.citations = controlRead(read);
      const oldOperation = requestCurrent(true);
      void oldOperation.catch(() => undefined);
      await waitGate(oldEntered.promise);
      if (component === "store") {
        await gateway.write({});
        if (id === menu) await requestCurrent();
      }
      if (component === "opening") {
        await stopTrackerRuntime();
        // Install the new store's gate before opening its item menu.
        const openedStore = f.environment.onStoreOpened;
        let restoreCitations: (() => void) | undefined;
        f.environment.onStoreOpened = (store) => {
          openedStore?.(store);
          const descriptor = Object.getOwnPropertyDescriptor(
            store,
            "citations",
          )!;
          const source = store.citations.bind(store);
          Object.defineProperty(store, "citations", {
            ...descriptor,
            value: async (path: ObjectPath) => {
              if (path === PAPER_A) {
                nextEntered.resolve();
                await nextRelease.promise;
              }
              return source(path);
            },
          });
          restoreCitations = () =>
            Object.defineProperty(store, "citations", descriptor);
        };
        restoreReplacement = () => {
          f.environment.onStoreOpened = openedStore;
          restoreCitations?.();
        };
        gateway = (await running(f)) as Gateway;
        if (id === menu) await requestCurrent();
      }
      if (component === "request")
        void requestCurrent(true).catch(() => undefined);
      await waitGate(nextEntered.promise);
      if (component === "request")
        assert.equal(
          access.trackerStoreRevision(),
          generation,
          "request identity changes without a store generation change",
        );
      if (component === "request")
        assert.strictEqual(
          access.trackerLibraryIndex(),
          index,
          "same index at both submissions",
        );
      if (order === "after") {
        nextRelease.resolve();
        await until(
          () =>
            matchesPresentation(
              relevantFields(view.observe().fields),
              relevantFields(current),
            ),
          "the newer request paints while the old request is held",
        );
      } else {
        await until(
          () =>
            relevantFields(view.observe().fields).some(({ marker }) =>
              Boolean(marker),
            ),
          "the held replacement is explicitly unavailable or updating",
        );
      }
      // Observing opens the menu of the other paper too. Its read is not held, so
      // its entry may change at any moment.
      const before = relevantFields(view.observe().fields);
      oldRelease.resolve();
      await waitGate(oldReturned.promise);
      // Let the released read's continuations run without waiting for the
      // entire view to settle while its replacement is still held.
      await new Promise<void>((resolve) =>
        Services.tm.dispatchToMainThread(resolve),
      );
      comparePresentation(
        relevantFields(view.observe().fields),
        before,
        row.id +
          ": obsolete completion leaves counts, cards, readiness and actions alone",
      );
      nextRelease.resolve();
      // Settling the adapter opens fresh menus. F2 applies to the opening
      // that showed the entry while the replacement read was updating.
      if (keepsLatest) {
        await whenLatestMenuSettled();
        assert.deepEqual(
          view.latestEntry?.(PAPER_A),
          { visible: true, enabled: false },
          "the same latest entry stays visible and disabled without a citation",
        );
      } else await view.settled();
      if (distinguishPayload) {
        assertPresentation(
          row,
          view,
          current,
          "the replacement payload paints",
        );
        gateway.citations = read;
        if (id === menu) await rebuildUnreadCitationActionIndex();
        view.select(PAPER_A);
        await view.settled();
      }
      await expectFresh(raw, row, view);
    } finally {
      oldRelease.resolve();
      nextRelease.resolve();
      await view.settled().catch(() => undefined);
      restoreReplacement?.();
      originalRuntime.citations = read;
    }
  }

  async function driveReadApi({
    component,
    failure,
    order,
  }: {
    component: string;
    failure: boolean;
    order: "before" | "after";
  }) {
    const instance = globals.addon as {
      api: { trackerRead?: TrackerReadAPI };
    };
    const dispose = startTrackerReadRuntime(() => {});
    let disposeReplacement: (() => void) | undefined;
    let replacementSource: TrackerReadAPI | undefined;
    const api = instance.api.trackerRead!;
    const signal = createZoteroAbortController().signal;
    const relationQuery: TrackerReadQuery = {
      kind: "relations",
      item: { libraryID: a.libraryID, key: a.key },
      direction: "citations",
      offset: 0,
      limit: 20,
    };
    const recordsQuery = { kind: "records", offset: 0, limit: 20 } as const;
    const query = (
      handle: TrackerReadAPI,
      stamp = handle.stamp(),
      request: TrackerReadQuery = relationQuery,
    ) => handle.read(request, stamp, signal, 1024 * 1024, () => {});
    const original = gateway;
    const read = original.citations.bind(original);
    const entered = deferred();
    const release = deferred();
    const freshEntered = deferred();
    const freshRelease = deferred();
    let reads = 0;
    let old: Promise<unknown> | undefined;
    let fresh: ReturnType<typeof query> | undefined;
    let restoreReplacementRead: (() => void) | undefined;
    try {
      const controlRead =
        (source: typeof read): typeof read =>
        async (path) => {
          const attempt = ++reads;
          const cards = await source(path);
          if (attempt === 1) {
            entered.resolve();
            await release.promise;
            if (failure)
              return failCitationValue(
                new Error("obsolete relation read rejected"),
              );
          } else if (attempt === 2) {
            freshEntered.resolve();
            await freshRelease.promise;
          }
          return cards;
        };
      original.citations = controlRead(read);
      const oldStamp = api.stamp();
      old = query(api, oldStamp).then(
        () => "published",
        (error: { code?: string }) => error.code,
      );
      await waitGate(entered.promise);
      if (component === "store") {
        await gateway.recordCheck(check(f.files, PAPER_A, ["W1", "W2", "W3"]));
      } else if (component === "opening") {
        // Keep the old API undisposed to exercise the source's opening check.
        await stopTrackerRuntime();
        gateway = (await running(f)) as Gateway;
        const reopened = gateway;
        assert.strictEqual(
          instance.api.trackerRead,
          api,
          "same API handle after the store reopens",
        );
        assert.isFalse(api.disposed, "the original API lifetime is still live");
        assert.strictEqual(access.activeTrackerRuntime(), reopened);
        assert.isFalse(reopened.stopped);
        const epoch = Services.uuid
          .generateUUID()
          .toString()
          .replace(/[{}-]/g, "");
        replacementSource = createTrackerReadAPI(
          new StoreTrackerReadSource(epoch, access.trackerMonitoringPeek),
          epoch,
        );
        // Prove readability before arming the replacement's settlement gate.
        const currentStamp = replacementSource.stamp();
        const { result: records } = await query(
          replacementSource,
          currentStamp,
          recordsQuery,
        );
        assert.deepInclude(
          (records as { rows: TrackerReadRow[] }).rows.map(({ item }) => item),
          relationQuery.item,
          "the replacement API reads the fixture record",
        );
        const { result: relations } = await query(
          replacementSource,
          currentStamp,
        );
        assert.propertyVal(relations, "state", "present");

        const currentRead = reopened.citations;
        const projection = reopened.projection;
        const summaries = projection.summaries;
        let summaryReads = 0;
        let citationReads = 0;
        restoreReplacementRead = () => {
          reopened.citations = currentRead;
          projection.summaries = summaries;
        };
        projection.summaries = () => {
          summaryReads++;
          return summaries.call(projection);
        };
        reopened.citations = (path) => {
          citationReads++;
          return currentRead.call(reopened, path);
        };
        // Match every revision field other than the public API handle's epoch.
        const matchingStamp = {
          ...currentStamp,
          runtimeEpoch: api.runtimeEpoch,
        };
        let stampOutcome: unknown = "published";
        try {
          api.stamp();
        } catch (error) {
          stampOutcome = (error as { code?: string }).code;
        }
        const requests: TrackerReadQuery[] = [
          recordsQuery,
          { kind: "detail", item: relationQuery.item },
          relationQuery,
          { ...relationQuery, direction: "references" },
        ];
        const [
          recordsOutcome,
          detailOutcome,
          citationsOutcome,
          referencesOutcome,
        ] = await Promise.all(
          requests.map((request) =>
            query(api, matchingStamp, request).then(
              () => "published",
              (error: { code?: string }) => error.code,
            ),
          ),
        );
        assert.deepEqual(
          {
            stamp: stampOutcome,
            records: recordsOutcome,
            detail: detailOutcome,
            citations: citationsOutcome,
            references: referencesOutcome,
          },
          {
            stamp: "PROVIDER_UNAVAILABLE",
            records: "PROVIDER_UNAVAILABLE",
            detail: "PROVIDER_UNAVAILABLE",
            citations: "PROVIDER_UNAVAILABLE",
            references: "PROVIDER_UNAVAILABLE",
          },
          "the held API rejects its stamp and every matching-revision read after reopening",
        );
        for (const request of [recordsQuery, relationQuery]) {
          const outcome = await query(api, oldStamp, request).then(
            () => "published",
            (error: { code?: string }) => error.code,
          );
          assert.include(
            ["STATE_CHANGED", "PROVIDER_UNAVAILABLE"],
            outcome,
            "the old API rejects " + request.kind + " after reopening",
          );
        }
        assert.equal(
          summaryReads,
          0,
          "the old source never reads replacement summaries",
        );
        assert.equal(
          citationReads,
          0,
          "the old source never reads replacement citations",
        );
        assert.equal(reads, 1, "the old source never reads replacement cards");
        restoreReplacementRead();
        reopened.citations = controlRead(currentRead.bind(reopened));
      } else {
        dispose();
        disposeReplacement = startTrackerReadRuntime(() => {});
      }
      fresh = query(replacementSource ?? instance.api.trackerRead!);
      void fresh.catch(() => undefined);
      await waitGate(freshEntered.promise);
      if (order === "after") {
        freshRelease.resolve();
        await fresh;
      }
      release.resolve();
      assert.equal(
        await old,
        component === "store" ? "STATE_CHANGED" : "PROVIDER_UNAVAILABLE",
        "the old revision cannot return stale relations or report a current read failure",
      );
      freshRelease.resolve();
      const { result } = await fresh;
      const relation = result as {
        edges: { citingWorkId: string; unread: boolean }[];
      };
      assert.sameMembers(
        relation.edges
          .filter(({ unread }) => unread)
          .map(({ citingWorkId }) => citingWorkId),
        component === "store" ? ["W2", "W3"] : ["W2"],
        "the new API revision includes every durable unread relation",
      );
    } finally {
      release.resolve();
      freshRelease.resolve();
      await Promise.allSettled([old, fresh]);
      original.citations = read;
      restoreReplacementRead?.();
      replacementSource?.dispose();
      disposeReplacement?.();
      dispose();
    }
  }

  const drivers = {
    reload: driveReload,
    collectionIndex: driveIndex,
    detailRead: (test) =>
      test.component === "request"
        ? driveRepeatedRead(detail, test)
        : driveCenterRead(detail, test),
    mapRead: (test) => driveCenterRead(map, test),
    menuRead: (test) => driveRepeatedRead(menu, test),
    readApi: driveReadApi,
  } satisfies PublicationDrivers<"matrix">;
  for (const { title, run } of effectCases)
    it(title, function () {
      return run(drivers);
    });
});

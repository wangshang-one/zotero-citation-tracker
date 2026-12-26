import { assert } from "chai";
import {
  citationCenterPaperDetail,
  citationCenterWorkCard,
  citationCenterSidebarPaperOpacity,
  citationCenterShell,
  type CitationCenterPaperDetailLabels,
  type CitationCenterShellLabels,
} from "../src/modules/citationCenterView";

const shellLabels: CitationCenterShellLabels = {
  recent: "Recent",
  monitored: "Monitored",
  unread: "Unread",
  refreshAll: "Check All",
  resizeSidebar: "Resize sidebar",
  cancel: "Cancel",
  collapseSidebar: "Collapse the left column",
  expandSidebar: "Expand the left column",
};

const detailLabels: CitationCenterPaperDetailLabels = {
  loadMore: "Load More",
};

interface ViewNode {
  tag?: string;
  namespace?: string;
  classList?: string[];
  attributes?: Record<string, string>;
  properties?: {
    disabled?: boolean;
    textContent?: string;
  };
  children?: unknown[];
  styles?: Record<string, string>;
  listeners?: Array<{
    type: string;
    listener: (event: Event) => unknown;
  }>;
}

function viewNodes(value: unknown): ViewNode[] {
  if (!value || typeof value !== "object") return [];
  const node = value as ViewNode;
  return [node, ...(node.children || []).flatMap((child) => viewNodes(child))];
}

function nodeByID(root: unknown, id: string): ViewNode {
  const node = viewNodes(root).find(
    (candidate) => candidate.attributes?.id === id,
  );
  assert.exists(node, `Expected Citation Center view node #${id}`);
  return node!;
}

function click(root: unknown, id: string): void {
  const listener = nodeByID(root, id).listeners?.find(
    (candidate) => candidate.type === "click",
  );
  assert.exists(listener, `Expected click listener on #${id}`);
  listener!.listener({} as Event);
}

describe("Citation Center view contract", function () {
  it("shows cached citing-work DOI and labels an alternate source accurately", function () {
    const globals = globalThis as unknown as Record<string, unknown>;
    const originalAddon = globals.addon;
    globals.addon = {
      data: {
        locale: {
          current: {
            formatMessagesSync: (
              requests: { id: string; args?: Record<string, unknown> }[],
            ) =>
              requests.map(({ id, args }) => ({
                value: id.endsWith("citation-center-alternate-source")
                  ? `Source: ${args?.source}`
                  : id,
                attributes: null,
              })),
          },
        },
      },
    };
    try {
      const work = {
        id: "https://openalex.org/W123",
        title: "A citing work",
        publication_date: "2021-10-18",
        doi: "https://doi.org/10.1000/EXAMPLE",
        primary_location: null,
        best_oa_location: {
          landing_page_url: null,
          pdf_url: null,
          source: { display_name: "Thesis repository" },
        },
      };
      const status = {
        kind: "not-in-library" as const,
        normalizedDoi: "10.1000/example",
        matches: [],
        targetLibraryMatches: [],
        otherLibraryMatches: [],
        targetLibraryLocations: [],
        otherLibraryLocations: [],
      };
      const card = citationCenterWorkCard(work, "baseline", status, 1, "W456");
      const metadata = viewNodes(card)
        .filter((node) => node.classList?.includes("cc-card-meta"))
        .map((node) => node.properties?.textContent);
      assert.deepEqual(metadata, [
        "2021-10-18 · Source: Thesis repository",
        "DOI: 10.1000/example",
      ]);
      assert.notInclude(JSON.stringify(card), "reference-center-more");

      const primary = citationCenterWorkCard(
        {
          ...work,
          primary_location: {
            landing_page_url: null,
            pdf_url: null,
            source: { display_name: "Journal of Optics" },
          },
        },
        "baseline",
        status,
        1,
        "W456",
      );
      assert.include(JSON.stringify(primary), "2021-10-18 · Journal of Optics");
      assert.notInclude(JSON.stringify(primary), "Source: Thesis repository");

      const unknown = citationCenterWorkCard(
        { ...work, doi: null, best_oa_location: null },
        "baseline",
        status,
        1,
        "W456",
      );
      assert.notInclude(JSON.stringify(unknown), "DOI:");
      assert.notInclude(JSON.stringify(unknown), "Source:");

      const unreadCard = citationCenterWorkCard(
        work,
        "unread",
        status,
        1,
        "W456",
        "ITEM1",
      );
      const markRead = viewNodes(unreadCard).find(
        (node) => node.attributes?.["data-citation-read-action"] === "read",
      );
      assert.match(
        String(markRead?.properties?.textContent),
        /action-mark-read$/,
      );
      assert.deepEqual(
        viewNodes(unreadCard)
          .filter((node) => node.tag === "button")
          .map((node) => node.attributes?.["data-card-action"]),
        ["add", "official-page", "openalex", "read"],
        "each button of a card says its action",
      );
      const readOnlyCard = citationCenterWorkCard(
        work,
        "known",
        status,
        1,
        "W456",
        "ITEM1",
        false,
        true,
      );
      assert.isUndefined(
        viewNodes(readOnlyCard).find(
          (node) => node.attributes?.["data-citation-read-action"],
        ),
      );
      assert.lengthOf(
        viewNodes(readOnlyCard).filter((node) =>
          node.classList?.includes("cc-badge"),
        ),
        1,
        "an unmonitored read-only paper has no read status",
      );
    } finally {
      if (originalAddon === undefined) delete globals.addon;
      else globals.addon = originalAddon;
    }
  });

  it("de-emphasizes read papers without dimming unread or selected papers", function () {
    assert.equal(citationCenterSidebarPaperOpacity(0, false), ".68");
    assert.equal(citationCenterSidebarPaperOpacity(1, false), "1");
    assert.equal(citationCenterSidebarPaperOpacity(0, true), "1");
  });

  it("keeps every controller-owned shell target unique and available", function () {
    const shell = citationCenterShell(
      400,
      {
        setSidebarFilter: () => {},
        refreshAll: () => {},
        toggleSidebar: () => {},
      },
      shellLabels,
    );
    const ids = viewNodes(shell)
      .map((node) => node.attributes?.id)
      .filter((id): id is string => Boolean(id));
    const controllerTargets = [
      "citation-center-layout",
      "citation-center-projection-status",
      "citation-center-sidebar-toggle",
      "citation-center-filter-recent",
      "citation-center-filter-all",
      "citation-center-filter-unread",
      "citation-center-refresh-all",
      "citation-center-paper-list",
      // Each pane ends in a footer mount; the controller's PaneFooter (progress
      // row with its Cancel control, statuses, messages) is built into it.
      "citation-center-sidebar-footer",
      "citation-center-splitter",
      "citation-center-splitter-line",
      "citation-center-detail-toolbar",
      "citation-center-detail",
      "citation-center-detail-footer",
    ];

    assert.sameMembers(ids, controllerTargets);
    assert.equal(new Set(ids).size, ids.length);
    assert.include(JSON.stringify(shell), "400px 8px minmax(0, 1fr)");
    // Scrolling and pane layout are stylesheet contracts in
    // citationCenter.css; the props carry only runtime-computed styles.
    assert.isUndefined(nodeByID(shell, "citation-center-detail").styles);
    assert.isUndefined(nodeByID(shell, "citation-center-paper-list").styles);
    assert.hasAllKeys(nodeByID(shell, "citation-center-layout").styles ?? {}, [
      "gridTemplateColumns",
      "minWidth",
    ]);
  });

  it("keeps the three peer sidebar actions wired to their own commands", function () {
    const filters: string[] = [];
    let refreshes = 0;
    let toggles = 0;
    const shell = citationCenterShell(
      360,
      {
        setSidebarFilter: (filter) => filters.push(filter),
        refreshAll: () => {
          refreshes += 1;
        },
        toggleSidebar: () => {
          toggles += 1;
        },
      },
      shellLabels,
    );

    click(shell, "citation-center-filter-recent");
    click(shell, "citation-center-filter-all");
    click(shell, "citation-center-filter-unread");
    click(shell, "citation-center-refresh-all");
    click(shell, "citation-center-sidebar-toggle");

    assert.deepEqual(filters, ["recent", "monitored", "unread"]);
    assert.equal(refreshes, 1);
    assert.equal(toggles, 1);
    assert.equal(
      nodeByID(shell, "citation-center-sidebar-toggle").attributes?.[
        "aria-label"
      ],
      "Collapse the left column",
    );
    assert.equal(
      nodeByID(shell, "citation-center-refresh-all").properties?.textContent,
      "Check All",
    );
  });

  it("puts the paper information block first and keeps view actions out of the scrolling detail", function () {
    const detail = citationCenterPaperDetail(
      {
        title: "A monitored paper",
        published: "2026-04-27 · Optics Letters",
        doi: "10.1000/example",
        meta: ["Monitoring since: 2026-08-15", "Last checked: 2026-09-02"],
      },
      detailLabels,
    );

    const children = (detail.children ?? []) as ViewNode[];
    assert.include(children[0].classList ?? [], "cc-detail-info");
    assert.deepEqual(
      children.slice(1).map((node) => node.attributes?.id),
      [
        "citation-paper-results-status",
        "citation-paper-results-items",
        "citation-paper-results-more",
      ],
    );
    const serialized = JSON.stringify(detail);
    // Title, then "date · venue", then the DOI, then the monitoring dates.
    assert.isBelow(
      serialized.indexOf("A monitored paper"),
      serialized.indexOf("2026-04-27 · Optics Letters"),
    );
    assert.isBelow(
      serialized.indexOf("2026-04-27 · Optics Letters"),
      serialized.indexOf("DOI: 10.1000/example"),
    );
    assert.include(serialized, "Monitoring since: 2026-08-15");
    assert.include(serialized, "cc-detail-meta");
    // An unmonitored paper's block keeps to the core lines: no meta row.
    const core = JSON.stringify(
      citationCenterPaperDetail(
        {
          title: "A remote paper",
          published: "",
          doi: "10.1000/remote",
          meta: [],
        },
        detailLabels,
      ),
    );
    assert.include(core, "DOI: 10.1000/remote");
    assert.notInclude(core, "cc-detail-meta");
    assert.notInclude(serialized, "citation-center-mark-all-read");
    assert.notInclude(serialized, "citation-center-refresh-selected");
    assert.notInclude(serialized, "data-citation-result-filter");
    assert.include(serialized, "A monitored paper");
    assert.include(JSON.stringify(detail), "DOI: 10.1000/example");
    assert.notProperty(
      nodeByID(detail, "citation-center-paper-detail").styles || {},
      "maxWidth",
    );
  });
});

import { assert } from "chai";
import {
  citationCenterPaperDetail,
  citationCenterWorkCard,
  citationCenterShell,
  type CitationCenterShellLabels,
} from "../src/modules/citationCenterView";

const shellLabels: CitationCenterShellLabels = {
  parts: "Papers",
  all: "All",
  unread: "Unread",
  refreshAll: "Check All",
  checking: "Checking",
  resizeSidebar: "Resize sidebar",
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

function words(root: unknown): string {
  return viewNodes(root)
    .map((node) => node.properties?.textContent ?? "")
    .join("");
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
        .flatMap((node) => node.children!.map(words));
      assert.deepEqual(metadata, [
        "2021-10-18 · Source: Thesis repository",
        "DOI: 10.1000/example",
      ]);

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
      assert.include(words(primary), "2021-10-18 · Journal of Optics");
      assert.notInclude(words(primary), "Source: Thesis repository");

      const unknown = citationCenterWorkCard(
        { ...work, doi: null, best_oa_location: null },
        "baseline",
        status,
        1,
        "W456",
      );
      assert.notInclude(words(unknown), "10.1000");
      assert.notInclude(JSON.stringify(unknown), "Source:");
      for (const id of ["W123", "W456"]) {
        const missing = citationCenterWorkCard(
          {
            id: `https://openalex.org/${id}`,
            title: null,
            doi: null,
            publication_date: null,
            primary_location: null,
            best_oa_location: null,
          },
          "baseline",
          status,
          1,
          "W789",
        );
        assert.include(words(missing), "result-untitled-work");
        assert.match(
          words(
            viewNodes(missing).find((node) =>
              node.classList?.includes("cc-card-meta"),
            ),
          ),
          new RegExp(`^${id}$`),
        );
      }
      assert.notInclude(metadata.join(""), "W123");
      for (const [date, venue, expected] of [
        [null, null, []],
        ["2021-10-18", null, ["2021-10-18"]],
        [null, "Optics", ["Optics"]],
      ] as const) {
        const row = citationCenterWorkCard(
          {
            ...work,
            publication_date: date,
            primary_location: venue
              ? {
                  landing_page_url: null,
                  pdf_url: null,
                  source: { display_name: venue },
                }
              : null,
            best_oa_location: null,
            doi: null,
          },
          "baseline",
          status,
          1,
          "W456",
        );
        assert.deepEqual(
          viewNodes(row)
            .filter((node) => node.classList?.includes("cc-card-meta"))
            .flatMap((node) => node.children!.map(words)),
          [...expected],
        );
      }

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
      assert.match(words(markRead), /action-mark-read$/);
      assert.deepEqual(
        viewNodes(unreadCard)
          .filter((node) => node.tag === "button")
          .map((node) => node.attributes?.["data-card-action"]),
        ["read", "add", "official", "openalex"],
        "each button of a row says its action, in the order of the columns",
      );
      const readOnlyCard = citationCenterWorkCard(
        work,
        "known",
        status,
        1,
        "W456",
        "ITEM1",
        true,
      );
      assert.isUndefined(
        viewNodes(readOnlyCard).find(
          (node) => node.attributes?.["data-citation-read-action"],
        ),
      );
      assert.lengthOf(
        viewNodes(readOnlyCard).filter((node) =>
          node.classList?.includes("cc-state"),
        ),
        1,
        "an unmonitored read-only paper has no read status",
      );
    } finally {
      if (originalAddon === undefined) delete globals.addon;
      else globals.addon = originalAddon;
    }
  });

  it("keeps every controller-owned shell target unique and available", function () {
    const shell = citationCenterShell(
      400,
      {
        setSidebarFilter: () => {},
        refreshAll: () => {},
      },
      shellLabels,
    );
    const ids = viewNodes(shell)
      .map((node) => node.attributes?.id)
      .filter((id): id is string => Boolean(id));
    const controllerTargets = [
      "citation-center-layout",
      "citation-center-projection-status",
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

  it("keeps the three actions in the head of the list wired to their own commands", function () {
    const filters: string[] = [];
    let refreshes = 0;
    const shell = citationCenterShell(
      360,
      {
        setSidebarFilter: (filter) => filters.push(filter),
        refreshAll: () => {
          refreshes += 1;
        },
      },
      shellLabels,
    );

    click(shell, "citation-center-filter-all");
    click(shell, "citation-center-filter-unread");
    click(shell, "citation-center-refresh-all");

    assert.deepEqual(filters, ["monitored", "unread"]);
    assert.equal(refreshes, 1);
    assert.equal(
      nodeByID(shell, "citation-center-refresh-all").attributes?.["aria-label"],
      "Check All",
    );
  });

  it("keeps the toolbar and the card of the open work out of the scrolling detail", function () {
    const detail = citationCenterPaperDetail("Load More");
    assert.deepEqual(
      ((detail.children ?? []) as ViewNode[]).map(
        (node) => node.attributes?.id,
      ),
      [
        "citation-paper-results-status",
        "citation-paper-results-items",
        "citation-paper-results-more",
      ],
    );
  });
});

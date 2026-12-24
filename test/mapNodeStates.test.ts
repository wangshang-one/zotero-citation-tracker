import { assert } from "chai";
import { unreadCitationNodes } from "../src/modules/mapNodeStates";
import type { GraphEdge } from "../src/modules/citationGraph";

const edge = (citing: string, referenced: string): GraphEdge => ({
  citing,
  referenced,
  evidence: [],
  disputed: false,
});

describe("Map node states", function () {
  it("stars the unread citations of monitored papers reached through the map's edges", function () {
    const edges = [
      edge("W2", "W1"),
      edge("W3", "W1"),
      edge("W4", "W3"),
      edge("W5", "W9"),
    ];
    const unread = unreadCitationNodes(
      edges,
      new Map([
        ["W1", new Set(["W2", "W7"])],
        ["W3", new Set(["W4"])],
      ]),
    );
    assert.sameMembers(
      [...unread],
      ["W2", "W4"],
      "W3 is read, W7 has no edge in the map, W9 is not monitored",
    );
    assert.isEmpty(unreadCitationNodes(edges, new Map()));
  });
});

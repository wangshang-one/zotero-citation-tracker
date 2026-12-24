import { assert } from "chai";
import {
  buildCenterEntries,
  type MonitoredCandidate,
} from "../src/modules/centerEntries";
import type { RecentPaperRecord } from "../src/modules/recentPapers";

const monitored = (
  key: string,
  unreadCount: number,
  lastCheckedAt: string,
  isMonitored = true,
): MonitoredCandidate => ({
  key,
  title: key,
  local: { libraryID: 1, itemKey: key.split(":")[1] },
  unreadCount,
  lastCheckedAt,
  monitored: isMonitored,
});
const viewed = (
  key: string,
  viewedAt: string,
  remote?: { id: string; doi: string },
): RecentPaperRecord => ({
  key,
  viewedAt,
  title: `Viewed ${key}`,
  local: remote ? undefined : { libraryID: 1, itemKey: key.split(":")[1] },
  remote,
});

describe("Center entries (unified left list)", function () {
  it("unites monitored papers and viewed papers under one key each", function () {
    const entries = buildCenterEntries(
      [monitored("1:A", 2, "2026-09-02"), monitored("1:B", 0, "2026-09-01")],
      [
        viewed("1:A", "2026-09-23T10:00:00Z"),
        viewed("1:C", "2026-09-22T10:00:00Z"),
        viewed("remote:id:W9", "2026-09-21T10:00:00Z", { id: "W9", doi: "" }),
        { key: "broken", viewedAt: "2026-09-20T10:00:00Z", title: "" },
      ],
    );
    assert.deepEqual(
      entries.map((entry) => [entry.key, entry.monitored, entry.unreadCount]),
      [
        ["1:A", true, 2],
        ["1:B", true, 0],
        ["1:C", false, 0],
        ["remote:id:W9", false, 0],
      ],
    );
    assert.equal(entries[0].title, "1:A", "status wins over the history title");
    assert.deepEqual(entries[3].remote, { id: "W9", doi: "" });
  });
});

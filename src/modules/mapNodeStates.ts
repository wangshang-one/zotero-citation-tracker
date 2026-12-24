import type { GraphEdge } from "./citationGraph";

/**
 * The nodes that carry the alert corona (user decision 2026-09-25, after
 * the red star of 2026-09-24 and the ring system that replaced it): a node is an
 * unread citation when it cites a monitored paper in the map whose unread
 * set holds it. The map's own edges decide; a node admitted without an
 * edge to the monitored paper is not one of its unread citations here.
 */
export function unreadCitationNodes(
  edges: readonly GraphEdge[],
  unreadByMonitored: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  const unread = new Set<string>();
  for (const edge of edges)
    if (unreadByMonitored.get(edge.referenced)?.has(edge.citing))
      unread.add(edge.citing);
  return unread;
}

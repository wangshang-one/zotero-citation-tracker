import type { PaperMonitoringSource } from "./effectiveMonitoring";

export type PaperImmediateCitationAction = "check" | "refresh";
export type PaperMonitoringMenuAction =
  "monitor" | "monitor-independent" | "stop" | "stop-independent" | null;

export interface PaperCitationMenuState {
  immediateAction: PaperImmediateCitationAction;
  monitoringAction: PaperMonitoringMenuAction;
}

export function paperCitationMenuState(
  source: PaperMonitoringSource | "unknown",
): PaperCitationMenuState {
  switch (source) {
    // The command that says nothing of monitoring, and the Monitor entry,
    // which the menu disables until the set is known.
    case "unknown":
      return {
        immediateAction: "check",
        monitoringAction: "monitor",
      };
    case "none":
      return {
        immediateAction: "check",
        monitoringAction: "monitor",
      };
    case "collection":
      return {
        immediateAction: "refresh",
        monitoringAction: "monitor-independent",
      };
    case "direct":
      return {
        immediateAction: "refresh",
        monitoringAction: "stop",
      };
    case "both":
      return {
        immediateAction: "refresh",
        monitoringAction: "stop-independent",
      };
  }
}

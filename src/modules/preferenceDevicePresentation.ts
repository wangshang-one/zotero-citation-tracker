import type { SupabaseSyncDevice } from "./supabaseSyncClient";
import { getString } from "../utils/locale";
import type { FluentMessageId } from "../../typings/i10n";

const HTML_NS = "http://www.w3.org/1999/xhtml";

export interface DevicePresentationActions {
  rename(device: SupabaseSyncDevice): void;
  retire(device: SupabaseSyncDevice): void;
}

export interface DevicePresentationContext {
  currentDeviceId: string | undefined;
  currentAppVersion: string;
  currentConnectionStatus: string;
  currentLastSync: string;
}

export type DevicePreferenceLocalizer = (
  id: FluentMessageId,
  options?: { args?: Record<string, unknown> },
) => string;

const defaultLocalizer: DevicePreferenceLocalizer = (id, options) =>
  getString(id, options ?? {});

function xulButton(doc: Document, label: string): XULElement {
  const button = doc.createXULElement("button") as XULElement;
  button.setAttribute("label", label);
  return button;
}

export function renderHostedSyncDevices(
  doc: Document,
  container: HTMLElement,
  devices: SupabaseSyncDevice[],
  context: DevicePresentationContext,
  actions: DevicePresentationActions,
  localize: DevicePreferenceLocalizer = defaultLocalizer,
): void {
  container.replaceChildren();
  const activeDevices = devices
    .filter((device) => !device.retiredAt)
    .sort((left, right) => {
      const leftCurrent = left.deviceId === context.currentDeviceId;
      const rightCurrent = right.deviceId === context.currentDeviceId;
      if (leftCurrent !== rightCurrent) return leftCurrent ? -1 : 1;
      return left.displayName.localeCompare(right.displayName);
    });
  for (const device of activeDevices) {
    const isCurrent = device.deviceId === context.currentDeviceId;
    const row = doc.createElementNS(HTML_NS, "div");
    row.className = "citationtracker-device-row";

    const summary = doc.createElementNS(HTML_NS, "div");
    summary.className = "citationtracker-device-summary";
    const name = doc.createElementNS(HTML_NS, "span");
    name.className = "citationtracker-device-name";
    const state = localize(
      isCurrent ? "pref-sync-device-current" : "pref-sync-device-active",
    );
    name.textContent = `${device.displayName} · ${state}`;

    const environment = doc.createElementNS(HTML_NS, "span");
    environment.className = "citationtracker-device-detail";
    environment.textContent = localize("pref-sync-device-environment", {
      args: {
        platform: device.platform,
        version: isCurrent ? context.currentAppVersion : device.appVersion,
      },
    });
    const id = doc.createElementNS(HTML_NS, "span");
    id.className = "citationtracker-device-detail";
    id.textContent = localize("pref-sync-device-id", {
      args: { id: device.deviceId },
    });
    summary.append(name, environment, id);

    if (isCurrent) {
      const connection = doc.createElementNS(HTML_NS, "span");
      connection.className = "citationtracker-device-detail";
      connection.textContent = context.currentConnectionStatus;
      const lastSync = doc.createElementNS(HTML_NS, "span");
      lastSync.className = "citationtracker-device-detail";
      lastSync.textContent = localize("pref-sync-device-last-sync", {
        args: { time: context.currentLastSync },
      });
      summary.append(connection, lastSync);
    } else {
      const lastSeen = doc.createElementNS(HTML_NS, "span");
      lastSeen.className = "citationtracker-device-detail";
      lastSeen.textContent = localize("pref-sync-device-last-seen", {
        args: { time: new Date(device.lastSeenAt).toLocaleString() },
      });
      summary.append(lastSeen);
    }

    const buttons = doc.createXULElement("hbox");
    buttons.className =
      "citationtracker-button-row citationtracker-device-actions";
    const rename = xulButton(doc, localize("pref-sync-device-rename"));
    rename.addEventListener("command", () => actions.rename(device));
    const retire = xulButton(doc, localize("pref-sync-device-retire"));
    if (isCurrent) {
      retire.setAttribute("disabled", "true");
    } else {
      retire.addEventListener("command", () => actions.retire(device));
    }

    buttons.append(rename, retire);
    row.append(summary, buttons);
    container.append(row);
  }
}

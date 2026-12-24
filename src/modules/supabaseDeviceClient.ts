import { SupabaseSyncTransport } from "./supabaseSyncTransport";
import type { SupabaseSyncDevice } from "./supabaseSyncTypes";
import {
  assertBoundedText,
  assertUuid,
  invalidConfiguration,
  invalidResponse,
  parseDeviceRow,
  unwrapRpcRow,
} from "./supabaseSyncRows";

export class SupabaseDeviceClient {
  constructor(private readonly transport: SupabaseSyncTransport) {}

  async registerDevice(
    accessToken: string,
    device: {
      deviceId: string;
      displayName: string;
      platform: string;
      appVersion: string;
    },
  ): Promise<SupabaseSyncDevice> {
    assertUuid(device.deviceId, "device ID");
    assertBoundedText(device.displayName, "device display name", 100);
    assertBoundedText(device.platform, "device platform", 50);
    assertBoundedText(device.appVersion, "application version", 64);
    const payload = await this.transport.requestJson(
      "POST",
      "/rest/v1/rpc/citation_tracker_register_device",
      {
        p_device_id: device.deviceId,
        p_display_name: device.displayName.trim(),
        p_platform: device.platform.trim(),
        p_app_version: device.appVersion.trim(),
      },
      true,
      accessToken,
    );
    return parseDeviceRow(unwrapRpcRow(payload));
  }

  async listDevices(accessToken: string): Promise<SupabaseSyncDevice[]> {
    const select = [
      "user_id",
      "device_id",
      "display_name",
      "platform",
      "app_version",
      "last_seen_at",
      "created_at",
      "retired_at",
      "retired_by_device_id",
    ].join(",");
    const payload = await this.transport.requestJson(
      "GET",
      `/rest/v1/citation_tracker_devices?select=${select}&order=retired_at.asc.nullsfirst,created_at.asc,device_id.asc`,
      undefined,
      true,
      accessToken,
    );
    if (!Array.isArray(payload)) throw invalidResponse();
    return payload.map(parseDeviceRow);
  }

  async renameDevice(
    accessToken: string,
    deviceId: string,
    displayName: string,
  ): Promise<SupabaseSyncDevice> {
    assertUuid(deviceId, "device ID");
    assertBoundedText(displayName, "device display name", 100);
    const payload = await this.transport.requestJson(
      "POST",
      "/rest/v1/rpc/citation_tracker_rename_device",
      { p_device_id: deviceId, p_display_name: displayName.trim() },
      true,
      accessToken,
    );
    return parseDeviceRow(unwrapRpcRow(payload));
  }

  async retireDevice(
    accessToken: string,
    retiringDeviceId: string,
    deviceId: string,
  ): Promise<SupabaseSyncDevice> {
    assertUuid(retiringDeviceId, "retiring device ID");
    assertUuid(deviceId, "device ID");
    if (retiringDeviceId === deviceId) {
      throw invalidConfiguration("The current device cannot retire itself.");
    }
    const payload = await this.transport.requestJson(
      "POST",
      "/rest/v1/rpc/citation_tracker_retire_device",
      {
        p_retiring_device_id: retiringDeviceId,
        p_device_id: deviceId,
      },
      true,
      accessToken,
    );
    return parseDeviceRow(unwrapRpcRow(payload));
  }
}

import { SupabaseSyncTransport } from "./supabaseSyncTransport";
import {
  SupabaseSyncError,
  type SupabaseSyncAccountV2,
  type SupabaseSyncContractStatus,
  type SupabaseSyncSession,
} from "./supabaseSyncTypes";
import {
  asRecord,
  parseAccountV2Row,
  parseSession,
  readBoolean,
  readOptionalBoolean,
  readPositiveInteger,
  unwrapRpcRow,
} from "./supabaseSyncRows";

export class SupabaseAccountClient {
  constructor(
    private readonly transport: SupabaseSyncTransport,
    private readonly now: () => number,
  ) {}

  async signInWithPassword(
    email: string,
    password: string,
  ): Promise<SupabaseSyncSession> {
    if (!email.trim() || !password) {
      throw new SupabaseSyncError(
        "configuration",
        "Email and password are required.",
      );
    }
    const payload = await this.transport.requestJson(
      "POST",
      "/auth/v1/token?grant_type=password",
      { email: email.trim(), password },
      false,
    );
    return parseSession(payload, this.now());
  }

  async refreshSession(refreshToken: string): Promise<SupabaseSyncSession> {
    if (!refreshToken) {
      throw new SupabaseSyncError(
        "configuration",
        "A refresh token is required.",
      );
    }
    const payload = await this.transport.requestJson(
      "POST",
      "/auth/v1/token?grant_type=refresh_token",
      { refresh_token: refreshToken },
      false,
    );
    return parseSession(payload, this.now());
  }

  async checkContract(
    accessToken: string,
  ): Promise<SupabaseSyncContractStatus> {
    const payload = await this.transport.requestJson(
      "POST",
      "/rest/v1/rpc/citation_tracker_check_contract",
      {},
      true,
      accessToken,
    );
    const row = asRecord(unwrapRpcRow(payload));
    const contractVersion = readPositiveInteger(row, "contract_version");
    const schemaVersion = readPositiveInteger(row, "schema_version");
    if (contractVersion !== 2 || schemaVersion !== 2) {
      throw new SupabaseSyncError(
        "unsupported-schema",
        "This client requires the Citation Tracker hosted-sync v2 contract.",
      );
    }
    const schemaReady = readBoolean(row, "schema_ready");
    const rlsReady = readBoolean(row, "rls_ready");
    const guardedWritesReady = readBoolean(row, "guarded_writes_ready");
    const realtimeReady = readBoolean(row, "realtime_ready");
    const deviceManagementReady = readBoolean(row, "device_management_ready");
    return {
      contractVersion: 2,
      schemaVersion: 2,
      schemaReady,
      rlsReady,
      guardedWritesReady,
      realtimeReady,
      deviceManagementReady,
      storageMaintenanceReady: readOptionalBoolean(
        row,
        "storage_maintenance_ready",
      ),
      storageSummaryReady: readOptionalBoolean(row, "storage_summary_ready"),
      ready:
        schemaReady &&
        rlsReady &&
        guardedWritesReady &&
        realtimeReady &&
        deviceManagementReady,
    };
  }

  async getAccountV2(accessToken: string): Promise<SupabaseSyncAccountV2> {
    const select = "user_id,document_id,created_at,updated_at";
    const payload = await this.transport.requestJson(
      "GET",
      `/rest/v1/citation_tracker_accounts?select=${select}&limit=1`,
      undefined,
      true,
      accessToken,
    );
    return parseAccountV2Row(unwrapRpcRow(payload));
  }
}

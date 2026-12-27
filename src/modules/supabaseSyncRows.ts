import { isSyncUuid } from "./syncUuid";
import {
  SupabaseSyncError,
  type SupabaseSyncSession,
} from "./supabaseSyncTypes";

export function parseSession(
  value: unknown,
  nowMs: number,
): SupabaseSyncSession {
  const row = asRecord(value);
  const accessToken = readString(row, "access_token");
  const refreshToken = readString(row, "refresh_token");
  const user = asRecord(row.user);
  const userId = readUuid(user, "id");
  let expiresAt = readOptionalNumber(row, "expires_at");
  if (expiresAt === undefined) {
    const expiresIn = readOptionalNumber(row, "expires_in");
    if (expiresIn === undefined || expiresIn <= 0) throw invalidResponse();
    expiresAt = Math.floor(nowMs / 1_000) + expiresIn;
  }
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    throw invalidResponse();
  }
  return { accessToken, refreshToken, expiresAt, userId };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw invalidResponse();
  }
  return value as Record<string, unknown>;
}

function readString(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== "string" || !value) throw invalidResponse();
  return value;
}

function readUuid(row: Record<string, unknown>, key: string): string {
  const value = readString(row, key);
  if (!isSyncUuid(value)) throw invalidResponse();
  return value.toLowerCase();
}

function readOptionalNumber(
  row: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = row[key];
  return typeof value === "number" ? value : undefined;
}

function invalidResponse(): SupabaseSyncError {
  return new SupabaseSyncError(
    "response",
    "The hosted-sync service returned an invalid response.",
  );
}

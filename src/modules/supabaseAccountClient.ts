import { SupabaseSyncTransport } from "./supabaseSyncTransport";
import {
  SupabaseSyncError,
  type SupabaseSyncSession,
} from "./supabaseSyncTypes";
import { parseSession } from "./supabaseSyncRows";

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
    return this.requestSession("password", { email: email.trim(), password });
  }

  async refreshSession(refreshToken: string): Promise<SupabaseSyncSession> {
    if (!refreshToken) {
      throw new SupabaseSyncError(
        "configuration",
        "A refresh token is required.",
      );
    }
    return this.requestSession("refresh_token", {
      refresh_token: refreshToken,
    });
  }

  /**
   * Supabase answers a wrong password, and a session that has expired, was used or was
   * revoked, with 400 or 422 and not with 401. Both mean that the user has to sign in.
   */
  private async requestSession(
    grant: "password" | "refresh_token",
    body: object,
  ): Promise<SupabaseSyncSession> {
    try {
      const payload = await this.transport.requestJson(
        "POST",
        `/auth/v1/token?grant_type=${grant}`,
        body,
        false,
      );
      return parseSession(payload, this.now());
    } catch (error) {
      if (
        error instanceof SupabaseSyncError &&
        (error.status === 400 || error.status === 422)
      )
        throw new SupabaseSyncError(
          "authentication",
          error.message,
          error.status,
          error.databaseCode,
          error,
          error.details,
        );
      throw error;
    }
  }
}

import { SupabaseAccountClient } from "./supabaseAccountClient";
import { SupabaseSyncTransport } from "./supabaseSyncTransport";
import type {
  SupabaseSyncClientOptions,
  SupabaseSyncConfig,
  SupabaseSyncSession,
} from "./supabaseSyncTypes";

export * from "./supabaseSyncTypes";

export class SupabaseSyncClient {
  private readonly account: SupabaseAccountClient;

  constructor(
    config: SupabaseSyncConfig,
    options: SupabaseSyncClientOptions = {},
  ) {
    const transport = new SupabaseSyncTransport(config, options.request);
    this.account = new SupabaseAccountClient(
      transport,
      options.now ?? Date.now,
    );
  }

  signInWithPassword(
    email: string,
    password: string,
  ): Promise<SupabaseSyncSession> {
    return this.account.signInWithPassword(email, password);
  }

  refreshSession(refreshToken: string): Promise<SupabaseSyncSession> {
    return this.account.refreshSession(refreshToken);
  }
}

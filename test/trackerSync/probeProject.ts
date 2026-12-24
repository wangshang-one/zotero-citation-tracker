/**
 * The project of the probe on this computer: the functions, the rights and the time limit
 * are real, behind PostgREST (scripts/sync-server/services.mjs). Made up are the sign-in
 * service and Realtime, which cannot run here. The sign-in service follows Supabase's
 * documentation: a refresh token serves once and for 10 s more, the one before the
 * present one longer, and the use of an older one ends the session.
 */
import { RealtimeServer } from "../realtimeServer";
import { type AuthAnswer, AuthService, refusal } from "../settingsPage";
import { Clock } from "../testClock";
import { Account, type Host, hostAddress } from "./fixtures";
import type { Project } from "./probe";

const URL_ = "https://project.test";
/** Of an access token, in seconds. The client renews one in its last 60 s. */
const LIFE = 65;
const REUSE_MS = 10_000;

interface Request {
  headers: Record<string, string>;
  body?: string;
}

interface Session {
  /** All refresh tokens, the present one last. */
  tokens: { text: string; since: number }[];
}

export class LocalProject {
  readonly fields: Project;
  host: Host = "sync";
  /** What the sign-in service says in place of its own answer. */
  auth?: (sent: Record<string, string>) => AuthAnswer | undefined;
  /** Whether this notice, counted from 1, gets lost. */
  loses: (notice: number) => boolean = () => false;
  /** Before a request goes on, by the last part of its address. */
  onRequest?: (name: string, sent: Request) => Promise<void> | void;
  readonly realtime = new RealtimeServer(new Clock());
  private sessions: Session[] = [];
  private changes = 0;
  private readonly service: AuthService;

  private constructor(readonly account: Account) {
    this.fields = {
      url: URL_,
      key: "sb_publishable_for_the_probe_only",
      email: "probe@example.com",
      password: "correct horse 7391",
    };
    this.service = new AuthService(
      (sent) => this.auth?.(sent) ?? this.answer(sent),
    );
  }

  static async create(): Promise<LocalProject> {
    return new LocalProject(await Account.create({ joined: false }));
  }

  private async answer(sent: Record<string, string>): Promise<AuthAnswer> {
    const { email, password } = this.fields;
    if ("password" in sent) {
      if (sent.email !== email || sent.password !== password)
        return refusal("invalid_credentials");
      const session: Session = { tokens: [] };
      this.sessions.push(session);
      return this.renewed(session);
    }
    if (!("refresh_token" in sent)) {
      this.signOutEverywhere();
      return { status: 204, body: {} };
    }
    const session = this.sessions.find(({ tokens }) =>
      tokens.some(({ text }) => text === sent.refresh_token),
    );
    if (!session) return refusal("refresh_token_not_found");
    const { tokens } = session;
    const at = tokens.findIndex(({ text }) => text === sent.refresh_token);
    if (at === tokens.length - 1) return this.renewed(session);
    // Its successor came when it was used.
    if (
      at === tokens.length - 2 ||
      Date.now() - tokens[at + 1].since < REUSE_MS
    )
      return this.given(session);
    this.sessions = this.sessions.filter((each) => each !== session);
    return refusal("refresh_token_already_used");
  }

  private renewed(session: Session): Promise<AuthAnswer> {
    const text = Services.uuid.generateUUID().toString().slice(1, -1);
    session.tokens.push({ text, since: Date.now() });
    return this.given(session);
  }

  private async given({ tokens }: Session): Promise<AuthAnswer> {
    const exp = Math.floor(Date.now() / 1000) + LIFE;
    return {
      status: 200,
      body: {
        access_token: await this.account.token({ exp }),
        refresh_token: tokens.at(-1)!.text,
        expires_at: exp,
        user: { id: this.account.id },
      },
    };
  }

  signOutEverywhere(): void {
    this.sessions = [];
  }

  /** In place of `Zotero.HTTP.request`. */
  readonly send = (async (method: string, url: string, options: object) => {
    const name = new URL(url).pathname.split(/[_/]/).at(-1)!;
    await this.onRequest?.(name, options as Request);
    const address = url.startsWith(`${URL_}/auth/`)
      ? this.service.address(url)
      : url.replace(`${URL_}/rest/v1`, hostAddress(this.host));
    const answer = await Zotero.HTTP.request(method, address, options);
    const { previous, revision } = (answer.response ?? {}) as Record<
      string,
      number
    >;
    // The real service reads the change from the database's log.
    if (name === "push" && revision > previous && !this.loses(++this.changes))
      for (const socket of this.realtime.sockets)
        if (socket.readyState === 1)
          this.realtime.soon(() =>
            socket.change({ revision }, { revision: "int8" }),
          );
    return answer;
  }) as typeof Zotero.HTTP.request;

  leave(): void {
    this.service.close();
    this.realtime.remove();
  }
}

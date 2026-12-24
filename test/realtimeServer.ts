/**
 * Made up: the other end of `@supabase/realtime-js`. Supabase's Realtime service
 * cannot run here. The library is the real one; only the socket below it is the
 * test's, and it answers in version 2 of the library's protocol: a frame is
 * `[join reference, reference, topic, event, payload]`. Package 4 of the plan sees the
 * real service for the first time.
 */
import type { Clock } from "./testClock";

type Frame = [
  join: string | null,
  reference: string | null,
  topic: string,
  event: string,
  payload: Record<string, unknown>,
];

/** What the client asks for when it joins. */
export interface Joined {
  topic: string;
  accessToken: unknown;
  changes: { event: string; schema: string; table: string }[];
}

type Handler = ((event: unknown) => void) | null;

export class Socket {
  onopen: Handler = null;
  onmessage: Handler = null;
  onclose: Handler = null;
  onerror: Handler = null;
  binaryType = "blob";
  readyState = 0;
  readonly joined: Joined[] = [];
  private readonly listeners: ((event: { data: string }) => void)[] = [];
  private answers: (() => void)[] = [];

  constructor(
    private readonly server: RealtimeServer,
    readonly url: string,
  ) {
    server.sockets.push(this);
    server.soon(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.({});
    });
  }

  send(text: string): void {
    if (this.server.silent) return;
    const [join, reference, topic, event, payload] = JSON.parse(text) as Frame;
    const reply = (status: string, response: object) =>
      this.server.soon(() =>
        this.deliver([
          join,
          reference,
          topic,
          "phx_reply",
          { status, response },
        ]),
      );
    const accept = (response: object) => reply("ok", response);
    if (event === "phx_join") {
      const { config, access_token: accessToken } = payload as {
        config: {
          postgres_changes?: Joined["changes"];
          postgres_changes_options?: { wait?: boolean };
        };
        access_token: unknown;
      };
      const { refuses } = this.server;
      if (refuses) {
        reply("error", { reason: refuses });
        return;
      }
      const changes = config.postgres_changes ?? [];
      this.joined.push({ topic, accessToken, changes });
      this.answers.push(() => {
        accept({
          postgres_changes: changes.map((change, index) => ({
            id: index + 1,
            ...change,
          })),
        });
        const { drops } = this.server;
        if (drops === "connection") this.server.soon(() => this.lose());
        const fail = () => this.deliver([join, null, topic, "phx_error", {}]);
        this.failChannel = fail;
        if (drops === "channel") this.server.soon(fail);
      });
      const waits =
        this.server.slowSubscription && config.postgres_changes_options?.wait;
      if (!this.server.holdJoins && !waits) this.answer();
    } else if (event === "heartbeat" || event === "phx_leave") accept({});
  }

  /** The service gives up the channel; the connection stays. */
  failChannel = (): void => {};

  addEventListener(_: string, listener: (event: { data: string }) => void) {
    this.listeners.push(listener);
  }

  /** Accepts what wants to join. */
  answer(): void {
    for (const give of this.answers.splice(0)) give();
  }

  close(code = 1000): void {
    if (this.readyState === 3) return;
    if (this.server.silent) {
      this.readyState = 2;
      return;
    }
    this.readyState = 3;
    this.server.soon(() => this.onclose?.({ code, wasClean: true }));
  }

  /** The connection breaks. */
  lose(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.({ code: 1006, wasClean: false });
  }

  /** A row of the table has changed. The client gets it now, whatever it did since it
   * joined: a message can be on its way when the client leaves. */
  change(row: Record<string, unknown>, types: Record<string, string>): void {
    for (const { topic, changes } of this.joined)
      this.deliver([
        null,
        null,
        topic,
        "postgres_changes",
        {
          ids: changes.map((_, index) => index + 1),
          data: {
            schema: "public",
            table: changes[0].table,
            commit_timestamp: "2026-12-24T10:00:00.000Z",
            type: "UPDATE",
            columns: Object.entries(types).map(([name, type]) => ({
              name,
              type,
            })),
            record: row,
            old_record: {},
            errors: null,
          },
        },
      ]);
  }

  private deliver(frame: Frame): void {
    const event = { data: JSON.stringify(frame) };
    for (const listener of this.listeners) listener(event);
    this.onmessage?.(event);
  }
}

export class RealtimeServer {
  readonly sockets: Socket[] = [];
  /** Lets those who want to join wait for `Socket.answer`. */
  holdJoins = false;
  /** Refuses whoever wants to join, with this reason. */
  refuses: string | undefined;
  /** The changes of the table come only after a while. As the service does it, a client
   * that wants to wait for them is accepted then (`Socket.answer`), any other at once. */
  slowSubscription = false;
  /** Breaks off as soon as somebody has joined: the whole connection, or the channel. */
  drops: "connection" | "channel" | undefined;
  /** The network swallows everything: no answer to a heartbeat, none to a goodbye. */
  silent = false;
  private underWay = 0;
  private readonly restore: () => void;

  /** Takes the place of the main window's WebSocket until `remove`. */
  constructor(clock: Clock) {
    clock.busy.push(() => this.underWay > 0);
    const window = Zotero.getMainWindow() as unknown as { WebSocket: unknown };
    const present = window.WebSocket;
    const open = (url: string) => new Socket(this, String(url));
    window.WebSocket = function (url: string) {
      return open(url);
    };
    this.restore = () => (window.WebSocket = present);
  }

  get last(): Socket {
    return this.sockets.at(-1)!;
  }

  soon(action: () => void): void {
    this.underWay++;
    void Zotero.Promise.delay(0).then(() => {
      this.underWay--;
      action();
    });
  }

  remove(): void {
    this.restore();
  }
}

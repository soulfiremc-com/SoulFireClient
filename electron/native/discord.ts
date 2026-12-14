import { createRequire } from "node:module";
import { DateTime, Effect } from "effect";
import { attemptMainProcessCall } from "./integrated-server-process";

export interface DiscordRpcClient {
  login: () => Promise<void>;
  on: (event: "disconnected", handler: () => void) => void;
  readonly user:
    | {
        setActivity: (activity: Record<string, unknown>) => Promise<unknown>;
      }
    | undefined;
}

const require = createRequire(__filename);
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- @xhayper/discord-rpc is loaded with require so its types are declared here
const DiscordRpc = require("@xhayper/discord-rpc") as {
  Client: new (options: { clientId: string }) => DiscordRpcClient;
};

const CLIENT_ID = "1248603974475583608";

export class DiscordPresenceManager {
  private readonly client: DiscordRpcClient;

  private readonly startedAt = Math.floor(
    DateTime.toEpochMillis(DateTime.nowUnsafe()) / 1000,
  );

  private loginPromise: Promise<void> | null = null;

  constructor(
    client: DiscordRpcClient = new DiscordRpc.Client({ clientId: CLIENT_ID }),
  ) {
    this.client = client;
    // Discord can quit or restart while SoulFire runs. Log in again on the
    // next update instead of sending activity to a closed connection.
    this.client.on("disconnected", () => {
      this.loginPromise = null;
    });
  }

  /** Sends the activity. A failure is logged, so this Effect never fails. */
  update(state: string, details?: string | null): Effect.Effect<void> {
    const { client, startedAt } = this;
    const connect = this.ensureConnected();
    return Effect.gen(function* () {
      yield* connect;
      const { user } = client;
      if (user === undefined) return;
      yield* attemptMainProcessCall(() =>
        user.setActivity({
          state,
          details: details ?? undefined,
          startTimestamp: startedAt,
          largeImageKey: "logo",
          largeImageText: "SoulFire 🧙",
          buttons: [
            {
              label: "Learn more",
              url: "https://soulfiremc.com",
            },
          ],
        }),
      );
    }).pipe(
      Effect.catch((error) =>
        Effect.logError("Failed to update Discord activity", error.cause),
      ),
    );
  }

  private ensureConnected() {
    return Effect.suspend(() => {
      let login: Promise<void> | null = null;
      return attemptMainProcessCall(() => {
        this.loginPromise ??= this.client.login();
        login = this.loginPromise;
        return login;
      }).pipe(
        // Discord may not be running yet. Try again on the next update.
        Effect.tapError(() =>
          Effect.sync(() => {
            if (login !== null && this.loginPromise === login)
              this.loginPromise = null;
          }),
        ),
      );
    });
  }
}

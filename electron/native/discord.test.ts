import assert from "node:assert/strict";
import { Effect } from "effect";
import { FixtureError, effectTest, runTestPromise } from "@/tests/effect-test";
import { DiscordPresenceManager, type DiscordRpcClient } from "./discord";

function createClient() {
  const activities: Record<string, unknown>[] = [];
  let disconnect: (() => void) | undefined;
  let failLogin = false;
  let logins = 0;
  const client: DiscordRpcClient = {
    login: () =>
      runTestPromise(
        Effect.suspend(() => {
          logins++;
          return failLogin
            ? Effect.fail(
                FixtureError.make({ message: "Discord is not running" }),
              )
            : Effect.void;
        }),
      ),
    on: (_event, handler) => {
      disconnect = handler;
    },
    user: {
      setActivity: (activity) =>
        runTestPromise(
          Effect.sync(() => {
            activities.push(activity);
          }),
        ),
    },
  };
  return {
    client,
    activities,
    logins: () => logins,
    disconnect: () => {
      disconnect?.();
    },
    setFailLogin: (value: boolean) => {
      failLogin = value;
    },
  };
}

effectTest("presence logs in once and sends each activity", () =>
  Effect.gen(function* () {
    const discord = createClient();
    const presence = new DiscordPresenceManager(discord.client);
    yield* presence.update("Dashboard", "Instance");
    yield* presence.update("Bots");
    assert.equal(discord.logins(), 1);
    assert.deepEqual(
      discord.activities.map((activity) => [
        activity["state"],
        activity["details"],
      ]),
      [
        ["Dashboard", "Instance"],
        ["Bots", undefined],
      ],
    );
  }),
);

effectTest("presence reconnects after Discord closes or was not running", () =>
  Effect.gen(function* () {
    const discord = createClient();
    discord.setFailLogin(true);
    const presence = new DiscordPresenceManager(discord.client);
    yield* presence.update("Dashboard");
    assert.equal(discord.activities.length, 0);

    discord.setFailLogin(false);
    yield* presence.update("Dashboard");
    assert.equal(discord.logins(), 2);
    assert.equal(discord.activities.length, 1);

    discord.disconnect();
    yield* presence.update("Bots");
    assert.equal(discord.logins(), 3);
    assert.equal(discord.activities.length, 2);
  }),
);

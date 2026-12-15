import { expect, mock } from "bun:test";
import { createRouterTransport, type Transport } from "@connectrpc/connect";
import { QueryClient } from "@tanstack/react-query";
import { Effect, Layer } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import {
  BotDesiredState,
  BotService,
  type RestartBotsRequest,
  type SetBotsDesiredStateRequest,
} from "@/generated/soulfire/bot_pb";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import { gatedCalls } from "@/tests/gated-calls";

// i18n.ts and posthog.ts need Vite build-time globals. This matches the mocks
// in web-rpc.test.ts, because bun keeps module mocks for the whole process.
void mock.module("@/lib/i18n.ts", () => ({
  default: { t: (key: string) => key },
}));
void mock.module("@/lib/posthog.ts", () => ({
  analyticsConsent: { resetIdentity: () => undefined },
  captureEvent: () => undefined,
  reportBotStart: () => undefined,
  isPostHogConfigured: false,
}));

const { appRuntime, ServerTransport } = await import("@/lib/atom-runtime.ts");
const { botStateScope } = await import("@/lib/operation-scope.ts");
const { paletteOperationAtom, paletteOperationPendingAtom } =
  await import("@/lib/command-palette-operations.ts");
const { botMenuActionAtom, restartFailureGroupAtom, stopBotsAtom } =
  await import("./bot-state-atoms.ts");

function makeRegistry(transport: Transport) {
  return AtomRegistry.make({
    initialValues: [
      [
        appRuntime.layer,
        Layer.succeed(ServerTransport, { current: Effect.succeed(transport) }),
      ],
    ],
  });
}

/** A bot service whose requests wait until the test releases them. */
function gatedBotService() {
  const calls = gatedCalls();
  const transport = createRouterTransport((router) => {
    router.service(BotService, {
      setBotsDesiredState: (request: SetBotsDesiredStateRequest) =>
        runTestPromise(
          Effect.gen(function* () {
            const state =
              request.desiredState === BotDesiredState.RUNNING
                ? "start"
                : "stop";
            yield* calls.hold(`${state} ${request.botIds.join(",")}`);
            return {
              bots: request.botIds.map((profileId) => ({ profileId })),
            };
          }),
        ),
      restartBots: (request: RestartBotsRequest) =>
        runTestPromise(
          Effect.gen(function* () {
            yield* calls.hold(`restart ${request.botIds.join(",")}`);
            return {
              bots: request.botIds.map((profileId) => ({ profileId })),
            };
          }),
        ),
    });
  });
  return { transport, order: calls.order, releaseNext: calls.releaseNext };
}

effectTest(
  "bot controls, bot menus and the palette share one queue per instance",
  () =>
    Effect.gen(function* () {
      const server = gatedBotService();
      const registry = makeRegistry(server.transport);
      const queryClient = new QueryClient();
      const stop = stopBotsAtom("farm");
      const menu = botMenuActionAtom("farm");
      registry.mount(stop);
      registry.mount(menu);
      registry.mount(paletteOperationAtom);

      registry.set(stop, { queryClient, botIds: ["a"] });
      registry.set(paletteOperationAtom, {
        queryClient,
        operation: {
          kind: "bot",
          instanceId: "farm",
          botIds: ["b"],
          action: "start",
        },
      });
      registry.set(menu, { queryClient, botId: "c", action: "restart" });

      const paletteBusy = paletteOperationPendingAtom({
        kind: "bot",
        instanceId: "farm",
        botIds: ["z"],
        action: "stop",
      });
      expect(registry.get(botStateScope.pending("farm"))).toBe(true);
      expect(registry.get(paletteBusy)).toBe(true);
      expect(registry.get(botStateScope.pending("other"))).toBe(false);

      yield* server.releaseNext;
      yield* server.releaseNext;
      expect(registry.get(botStateScope.pending("farm"))).toBe(true);
      yield* server.releaseNext;

      expect(server.order).toEqual([
        "start stop a",
        "end stop a",
        "start start b",
        "end start b",
        "start restart c",
        "end restart c",
      ]);
      expect(registry.get(botStateScope.pending("farm"))).toBe(false);
      expect(registry.get(paletteBusy)).toBe(false);
    }),
);

effectTest(
  "a failure group restart shows its own pending state and keeps its place in the queue",
  () =>
    Effect.gen(function* () {
      const server = gatedBotService();
      const registry = makeRegistry(server.transport);
      const queryClient = new QueryClient();
      const invalidated: unknown[] = [];
      queryClient.invalidateQueries = (filters) => {
        invalidated.push(filters?.queryKey);
        return Promise.resolve();
      };
      const stop = stopBotsAtom("farm");
      const timeouts = restartFailureGroupAtom({
        instanceId: "farm",
        groupId: "timeout",
      });
      const kicked = restartFailureGroupAtom({
        instanceId: "farm",
        groupId: "kicked",
      });
      registry.mount(stop);
      registry.mount(timeouts);
      registry.mount(kicked);

      registry.set(stop, { queryClient, botIds: ["a"] });
      registry.set(timeouts, { queryClient, botIds: ["b", "c"] });

      // The restart waits behind the stop, so the group shows it as pending.
      expect(registry.get(timeouts).waiting).toBe(true);
      expect(registry.get(kicked).waiting).toBe(false);
      yield* server.releaseNext;
      expect(server.order).toEqual([
        "start stop a",
        "end stop a",
        "start restart b,c",
      ]);
      yield* server.releaseNext;

      expect(AsyncResult.isSuccess(registry.get(timeouts))).toBe(true);
      expect(registry.get(timeouts).waiting).toBe(false);
      expect(invalidated.at(-1)).toEqual(["bot-status", "farm"]);
    }),
);

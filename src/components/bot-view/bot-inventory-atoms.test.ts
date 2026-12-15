import { expect, mock } from "bun:test";
import { createRouterTransport, type Transport } from "@connectrpc/connect";
import { Effect, Layer } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { toast } from "sonner";
import {
  type BotCloseContainerRequest,
  type BotInventoryClickRequest,
  BotService,
  type BotSetContainerTextRequest,
  ClickType,
} from "@/generated/soulfire/bot_pb";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import { deferred } from "@/tests/deferred";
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
const { botContainerScope, containerScopeKey } =
  await import("@/lib/operation-scope.ts");
const { containerActionAtom } = await import("./bot-inventory-atoms.ts");

const settle = Effect.sleep("10 millis");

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

/** A bot service whose container actions wait until the test releases them. */
function gatedBotService(options?: { rejectClicks?: boolean }) {
  const calls = gatedCalls();
  const transport = createRouterTransport((router) => {
    router.service(BotService, {
      setContainerText: (request: BotSetContainerTextRequest) =>
        runTestPromise(
          Effect.gen(function* () {
            yield* calls.hold(`text ${request.expectedMenuId} ${request.text}`);
            return { success: true };
          }),
        ),
      clickInventorySlot: (request: BotInventoryClickRequest) =>
        runTestPromise(
          Effect.gen(function* () {
            yield* calls.hold(
              `click ${request.expectedMenuId} ${request.slot}`,
            );
            return options?.rejectClicks === true
              ? { success: false, error: "Slot is locked" }
              : { success: true };
          }),
        ),
      closeContainer: (request: BotCloseContainerRequest) =>
        runTestPromise(
          Effect.gen(function* () {
            yield* calls.hold(`close ${request.expectedMenuId}`);
            return { success: true };
          }),
        ),
    });
  });
  return { transport, order: calls.order, releaseNext: calls.releaseNext };
}

const bot = { instanceId: "farm", botId: "steve" };
const refetch = () => Promise.resolve();

effectTest(
  "actions in one menu run in order and a text change waits for its refresh",
  () =>
    Effect.gen(function* () {
      const server = gatedBotService();
      const registry = makeRegistry(server.transport);
      const atom = containerActionAtom(bot);
      registry.mount(atom);
      const refresh = deferred();
      const refetchText = () => {
        server.order.push("refetch");
        return refresh.promise;
      };

      registry.set(atom, {
        action: "text",
        menuId: "anvil",
        refetch: refetchText,
        fieldId: "name",
        text: "Sword",
      });
      registry.set(atom, {
        action: "click",
        menuId: "anvil",
        refetch,
        slot: 2,
        clickType: ClickType.LEFT_CLICK,
      });

      const anvil = botContainerScope.pending(
        containerScopeKey("farm", "steve", "anvil"),
      );
      expect(registry.get(anvil)).toBe(true);
      yield* server.releaseNext;
      // The click waits until the text refresh finished.
      expect(server.order).toEqual([
        "start text anvil Sword",
        "end text anvil Sword",
        "refetch",
      ]);
      refresh.resolve();
      yield* server.releaseNext;

      expect(server.order).toEqual([
        "start text anvil Sword",
        "end text anvil Sword",
        "refetch",
        "start click anvil 2",
        "end click anvil 2",
      ]);
      expect(registry.get(anvil)).toBe(false);
    }),
);

effectTest("a new menu does not wait for the old menu's pending action", () =>
  Effect.gen(function* () {
    const server = gatedBotService();
    const registry = makeRegistry(server.transport);
    const atom = containerActionAtom(bot);
    registry.mount(atom);

    registry.set(atom, {
      action: "text",
      menuId: "old",
      refetch,
      fieldId: "name",
      text: "Sword",
    });
    registry.set(atom, { action: "close", menuId: "new", refetch });
    yield* settle;

    expect(server.order).toEqual(["start text old Sword", "start close new"]);
    expect(
      registry.get(
        botContainerScope.pending(containerScopeKey("farm", "steve", "new")),
      ),
    ).toBe(true);
    yield* server.releaseNext;
    yield* server.releaseNext;
    expect(
      registry.get(
        botContainerScope.pending(containerScopeKey("farm", "steve", "old")),
      ),
    ).toBe(false);
  }),
);

effectTest("a rejected click shows the server's reason", () =>
  Effect.gen(function* () {
    const server = gatedBotService({ rejectClicks: true });
    const registry = makeRegistry(server.transport);
    const atom = containerActionAtom(bot);
    registry.mount(atom);

    registry.set(atom, {
      action: "click",
      menuId: "chest",
      refetch,
      slot: 0,
      clickType: ClickType.LEFT_CLICK,
    });
    yield* server.releaseNext;

    const shown = toast.getToasts().at(-1);
    expect(shown && "title" in shown ? shown.title : undefined).toBe(
      "instance:bots.inventoryPanel.actionError",
    );
    expect(
      shown && "description" in shown ? shown.description : undefined,
    ).toBe("Slot is locked");
  }),
);

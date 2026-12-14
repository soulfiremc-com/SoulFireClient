import { expect, mock, test } from "bun:test";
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

const settle = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 10);
  });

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
  const order: string[] = [];
  const gates: (() => void)[] = [];
  const gate = async (name: string) => {
    order.push(`start ${name}`);
    await new Promise<void>((resolve) => {
      gates.push(resolve);
    });
    order.push(`end ${name}`);
  };
  const transport = createRouterTransport((router) => {
    router.service(BotService, {
      setContainerText: async (request: BotSetContainerTextRequest) => {
        await gate(`text ${request.expectedMenuId} ${request.text}`);
        return { success: true };
      },
      clickInventorySlot: async (request: BotInventoryClickRequest) => {
        await gate(`click ${request.expectedMenuId} ${request.slot}`);
        return options?.rejectClicks === true
          ? { success: false, error: "Slot is locked" }
          : { success: true };
      },
      closeContainer: async (request: BotCloseContainerRequest) => {
        await gate(`close ${request.expectedMenuId}`);
        return { success: true };
      },
    });
  });
  const releaseNext = async () => {
    await settle();
    gates.shift()?.();
    await settle();
  };
  return { transport, order, releaseNext };
}

const bot = { instanceId: "farm", botId: "steve" };
const refetch = () => Promise.resolve();

test("actions in one menu run in order and a text change waits for its refresh", async () => {
  const server = gatedBotService();
  const registry = makeRegistry(server.transport);
  const atom = containerActionAtom(bot);
  registry.mount(atom);
  let finishRefresh!: () => void;
  const refetchText = () => {
    server.order.push("refetch");
    return new Promise<void>((resolve) => {
      finishRefresh = resolve;
    });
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
  await server.releaseNext();
  // The click waits until the text refresh finished.
  expect(server.order).toEqual([
    "start text anvil Sword",
    "end text anvil Sword",
    "refetch",
  ]);
  finishRefresh();
  await server.releaseNext();

  expect(server.order).toEqual([
    "start text anvil Sword",
    "end text anvil Sword",
    "refetch",
    "start click anvil 2",
    "end click anvil 2",
  ]);
  expect(registry.get(anvil)).toBe(false);
});

test("a new menu does not wait for the old menu's pending action", async () => {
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
  await settle();

  expect(server.order).toEqual(["start text old Sword", "start close new"]);
  expect(
    registry.get(
      botContainerScope.pending(containerScopeKey("farm", "steve", "new")),
    ),
  ).toBe(true);
  await server.releaseNext();
  await server.releaseNext();
  expect(
    registry.get(
      botContainerScope.pending(containerScopeKey("farm", "steve", "old")),
    ),
  ).toBe(false);
});

test("a rejected click shows the server's reason", async () => {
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
  await server.releaseNext();

  const shown = toast.getToasts().at(-1);
  expect(shown && "title" in shown ? shown.title : undefined).toBe(
    "instance:bots.inventoryPanel.actionError",
  );
  expect(shown && "description" in shown ? shown.description : undefined).toBe(
    "Slot is locked",
  );
});

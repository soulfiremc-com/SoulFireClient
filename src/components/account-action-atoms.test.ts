import { expect, mock, test } from "bun:test";
import { createRouterTransport, type Transport } from "@connectrpc/connect";
import { QueryClient } from "@tanstack/react-query";
import { Effect, Layer } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { toast } from "sonner";
import {
  BotDesiredState,
  BotService,
  type SetBotsDesiredStateRequest,
} from "@/generated/soulfire/bot_pb";
import { MinecraftAccountProto_AccountTypeProto } from "@/generated/soulfire/common_pb";
import {
  type InstanceAddAccountsBatchRequest,
  type InstanceRemoveAccountsBatchRequest,
  type InstanceReplaceAccountsRequest,
  InstanceService,
} from "@/generated/soulfire/instance_pb";
import type { ProfileAccount } from "@/lib/types.ts";
import { deferred, type TestDeferred } from "@/tests/deferred";

// i18n.ts and posthog.ts need Vite build-time globals. This matches the mocks
// in web-rpc.test.ts, because bun keeps module mocks for the whole process.
void mock.module("@/lib/i18n.ts", () => ({
  default: { t: (key: string) => key },
}));
const captured: string[] = [];
void mock.module("@/lib/posthog.ts", () => ({
  analyticsConsent: { resetIdentity: () => undefined },
  captureEvent: (event: string) => {
    captured.push(event);
  },
  reportBotStart: () => undefined,
  isPostHogConfigured: false,
}));

const { appRuntime, ServerTransport } = await import("@/lib/atom-runtime.ts");
const { instanceAccountsScope } = await import("@/lib/operation-scope.ts");
const {
  generateControlAccountsAtom,
  generateSetupAccountsAtom,
  removeAccountsAtom,
  saveDeviceCodeAccountAtom,
  settleCredentialImportAtom,
} = await import("./account-action-atoms.ts");

const settle = () => Effect.runPromise(Effect.sleep(10));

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

function account(profileId: string): ProfileAccount {
  return {
    type: MinecraftAccountProto_AccountTypeProto.OFFLINE,
    profileId,
    lastKnownName: profileId,
    accountData: { case: undefined },
    config: [],
    persistentMetadata: [],
  };
}

const ids = (accounts: { profileId: string }[]) =>
  accounts.map((item) => item.profileId).join(",");

/** Account and bot services whose writes wait until the test releases them. */
function gatedServices(options?: { failAdd?: boolean }) {
  const order: string[] = [];
  const gates: TestDeferred[] = [];
  const gate = async (name: string) => {
    order.push(`start ${name}`);
    const held = deferred();
    gates.push(held);
    await held.promise;
    order.push(`end ${name}`);
  };
  const transport = createRouterTransport((router) => {
    router.service(InstanceService, {
      replaceInstanceAccounts: async (
        request: InstanceReplaceAccountsRequest,
      ) => {
        await gate(`replace ${ids(request.accounts)}`);
        return {};
      },
      addInstanceAccountsBatch: async (
        request: InstanceAddAccountsBatchRequest,
      ) => {
        await gate(`add ${ids(request.accounts)}`);
        if (options?.failAdd === true) throw new Error("Not allowed");
        return {};
      },
      removeInstanceAccountsBatch: async (
        request: InstanceRemoveAccountsBatchRequest,
      ) => {
        await gate(`remove ${request.profileIds.join(",")}`);
        return {};
      },
    });
    router.service(BotService, {
      getBotList: () => ({
        bots: [
          { profileId: "a", status: { desiredState: BotDesiredState.STOPPED } },
        ],
      }),
      setBotsDesiredState: async (request: SetBotsDesiredStateRequest) => {
        await gate(`start ${request.botIds.join(",")}`);
        return { bots: request.botIds.map((profileId) => ({ profileId })) };
      },
    });
  });
  const releaseNext = async () => {
    await settle();
    gates.shift()?.resolve();
    await settle();
  };
  return { transport, order, releaseNext };
}

const titles = () =>
  toast
    .getToasts()
    .map((shown) => ("title" in shown ? shown.title : undefined));

function recordingQueryClient() {
  const queryClient = new QueryClient();
  const invalidated: unknown[] = [];
  queryClient.invalidateQueries = (filters) => {
    invalidated.push(filters?.queryKey);
    return Promise.resolve();
  };
  return { queryClient, invalidated };
}

test("the controls, the setup guide and the accounts page share one account queue per instance", async () => {
  const server = gatedServices();
  const registry = makeRegistry(server.transport);
  const { queryClient, invalidated } = recordingQueryClient();
  const controls = generateControlAccountsAtom("farm");
  const setup = generateSetupAccountsAtom("farm");
  const remove = removeAccountsAtom("farm");
  registry.mount(controls);
  registry.mount(setup);
  registry.mount(remove);
  const settled: string[] = [];

  registry.set(controls, {
    queryClient,
    newAccounts: [account("a")],
    mode: "REPLACE_ALL",
    start: { count: undefined, shuffle: false },
    onSettled: () => {
      settled.push("controls");
    },
  });
  registry.set(setup, {
    queryClient,
    newAccounts: [account("b")],
    mode: "REPLACE_ALL",
    onSaved: () => {
      settled.push("setup");
    },
  });
  registry.set(remove, { queryClient, profileIds: ["c"] });

  expect(registry.get(instanceAccountsScope.pending("farm"))).toBe(true);
  expect(registry.get(instanceAccountsScope.pending("other"))).toBe(false);
  // The setup guide button shows its own write as pending while it waits.
  expect(registry.get(setup).waiting).toBe(true);

  await server.releaseNext();
  // The controls start the bots before the next account change runs.
  expect(server.order).toEqual([
    "start replace a",
    "end replace a",
    "start start a",
  ]);
  await server.releaseNext();
  expect(settled).toEqual(["controls"]);
  expect(invalidated).toContainEqual(["bot-status", "farm"]);
  await server.releaseNext();
  await server.releaseNext();

  expect(server.order).toEqual([
    "start replace a",
    "end replace a",
    "start start a",
    "end start a",
    "start replace b",
    "end replace b",
    "start remove c",
    "end remove c",
  ]);
  expect(settled).toEqual(["controls", "setup"]);
  expect(AsyncResult.isSuccess(registry.get(remove))).toBe(true);
  expect(registry.get(instanceAccountsScope.pending("farm"))).toBe(false);
  expect(registry.get(setup).waiting).toBe(false);
});

test("a removal shows its loading toast while it waits in the queue", async () => {
  const server = gatedServices();
  const registry = makeRegistry(server.transport);
  const { queryClient } = recordingQueryClient();
  const save = saveDeviceCodeAccountAtom("farm");
  const remove = removeAccountsAtom("farm");
  registry.mount(save);
  registry.mount(remove);
  toast.dismiss();

  registry.set(save, {
    queryClient,
    account: account("a"),
    accountType: "microsoft_java_device_code",
  });
  registry.set(remove, { queryClient, profileIds: ["a", "b"] });

  expect(titles()).toContain("instance:account.removeToast.loading");
  await server.releaseNext();
  expect(server.order).toEqual([
    "start add a",
    "end add a",
    "start remove a,b",
  ]);
  expect(captured).toContain("accounts_imported");
  await server.releaseNext();
  expect(titles()).toContain("instance:account.removeToast.success");
});

test("a credential import that cannot save keeps the credentials and skips analytics", async () => {
  const server = gatedServices({ failAdd: true });
  const registry = makeRegistry(server.transport);
  const { queryClient } = recordingQueryClient();
  const importAtom = settleCredentialImportAtom("farm");
  registry.mount(importAtom);
  captured.length = 0;
  const toastId = toast.loading("loading");
  const keepCredentials = { duration: Infinity };

  registry.set(importAtom, {
    queryClient,
    result: { outcome: "complete", accounts: [account("a")], failed: 0 },
    toastId,
    providerId: null,
    accountType: "offline",
    formatHint: "hint",
    keepCredentials,
    startBotsToast: {},
  });
  await server.releaseNext();

  expect(AsyncResult.isSuccess(registry.get(importAtom))).toBe(true);
  const shown = toast.getToasts().find((item) => item.id === toastId);
  expect(shown && "title" in shown ? shown.title : undefined).toBe(
    "instance:account.listImportToast.error",
  );
  expect(shown && "duration" in shown ? shown.duration : undefined).toBe(
    Infinity,
  );
  expect(captured).toEqual([]);
});

import { expect, mock } from "bun:test";
import { createRouterTransport, type Transport } from "@connectrpc/connect";
import { QueryClient } from "@tanstack/react-query";
import { Effect, Exit, Layer } from "effect";
import { type Atom, type AsyncResult, AtomRegistry } from "effect/reactivity";
import { toast } from "sonner";
import { ProxyProto_Type } from "@/generated/soulfire/common_pb";
import {
  type InstanceAddProxiesBatchRequest,
  type InstanceRemoveProxyEntriesRequest,
  InstanceService,
} from "@/generated/soulfire/instance_pb";
import { isDemoReadOnlyError } from "@/lib/instance-mutations.ts";
import { queryKeys } from "@/lib/query-keys.ts";
import type { ProfileProxy } from "@/lib/types.ts";
import { effectTest } from "@/tests/effect-test";
import { deferred, type TestDeferred } from "@/tests/deferred";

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
const { instanceProxiesScope } = await import("@/lib/operation-scope.ts");
const { importProxiesAtom, removeFailedProxiesAtom, removeProxyAtom } =
  await import("./proxy-action-atoms.ts");

const settle = Effect.sleep("10 millis");

function makeRegistry(transport: Transport | null) {
  return AtomRegistry.make({
    initialValues: [
      [
        appRuntime.layer,
        Layer.succeed(ServerTransport, { current: Effect.succeed(transport) }),
      ],
    ],
  });
}

const settled = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
) =>
  Effect.exit(
    AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }),
  );

function proxy(address: string): ProfileProxy {
  return { type: ProxyProto_Type.HTTP, address };
}

const addresses = (proxies: { address: string }[]) =>
  proxies.map((item) => item.address).join(",");

/** A proxy service whose writes wait until the test releases them. */
function gatedProxyService() {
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
      addInstanceProxiesBatch: async (
        request: InstanceAddProxiesBatchRequest,
      ) => {
        await gate(`add ${addresses(request.proxies)}`);
        return {};
      },
      removeInstanceProxyEntries: async (
        request: InstanceRemoveProxyEntriesRequest,
      ) => {
        await gate(`remove ${addresses(request.proxies)}`);
        return {};
      },
    });
  });
  const releaseNext = Effect.gen(function* () {
    yield* settle;
    yield* Effect.sync(() => gates.shift()?.resolve());
    yield* settle;
  });
  return { transport, order, releaseNext };
}

effectTest(
  "imports, check removals and single removals share one proxy queue per instance",
  () =>
    Effect.gen(function* () {
      const server = gatedProxyService();
      const registry = makeRegistry(server.transport);
      const queryClient = new QueryClient();
      const importAtom = importProxiesAtom("farm");
      const removeFailed = removeFailedProxiesAtom("farm");
      const removeOne = removeProxyAtom("farm");
      registry.mount(importAtom);
      registry.mount(removeFailed);
      registry.mount(removeOne);
      const imported: string[] = [];

      registry.set(importAtom, {
        queryClient,
        source: "manual",
        additions: [proxy("http://a")],
        skippedLines: 0,
        duplicates: 0,
        proxyType: "http",
        onImported: (saved) => {
          imported.push(addresses(saved));
        },
      });
      registry.set(removeFailed, { queryClient, proxies: [proxy("http://b")] });
      registry.set(removeOne, { queryClient, proxy: proxy("http://c") });

      expect(registry.get(instanceProxiesScope.pending("farm"))).toBe(true);
      expect(registry.get(importAtom).waiting).toBe(true);
      yield* server.releaseNext;
      expect(imported).toEqual(["http://a"]);
      expect(registry.get(importAtom).waiting).toBe(false);
      yield* server.releaseNext;
      yield* server.releaseNext;

      expect(server.order).toEqual([
        "start add http://a",
        "end add http://a",
        "start remove http://b",
        "end remove http://b",
        "start remove http://c",
        "end remove http://c",
      ]);
      expect(registry.get(instanceProxiesScope.pending("farm"))).toBe(false);
    }),
);

effectTest("a provider import skips proxies the project already has", () =>
  Effect.gen(function* () {
    const server = gatedProxyService();
    const registry = makeRegistry(server.transport);
    const queryClient = new QueryClient();
    queryClient.setQueryData(queryKeys.instanceInfo("farm"), {
      profile: { settings: {}, accounts: [], proxies: [proxy("http://a")] },
    });
    const importAtom = importProxiesAtom("farm");
    registry.mount(importAtom);
    const imported: string[] = [];

    registry.set(importAtom, {
      queryClient,
      source: "provider",
      providerId: "webshare",
      proxies: [proxy("http://a")],
      onImported: (saved) => {
        imported.push(addresses(saved));
      },
    });

    const importAtomExit = yield* settled(registry, importAtom);
    expect(Exit.isSuccess(importAtomExit)).toBe(true);
    expect(server.order).toEqual([]);
    expect(imported).toEqual([]);
    const shown = toast.getToasts().at(-1);
    expect(shown && "title" in shown ? shown.title : undefined).toBe(
      "instance:providers.alreadyImported",
    );
  }),
);

effectTest("a provider import in the demo fails before it writes", () =>
  Effect.gen(function* () {
    const registry = makeRegistry(null);
    const importAtom = importProxiesAtom("demo");
    registry.mount(importAtom);

    registry.set(importAtom, {
      queryClient: new QueryClient(),
      source: "provider",
      providerId: "webshare",
      proxies: [proxy("http://a")],
      onImported: () => undefined,
    });

    const exit = yield* settled(registry, importAtom);
    expect(Exit.isFailure(exit)).toBe(true);
    expect(
      Exit.isFailure(exit) &&
        exit.cause.reasons.some(
          (reason) =>
            reason._tag === "Fail" && isDemoReadOnlyError(reason.error),
        ),
    ).toBe(true);
  }),
);

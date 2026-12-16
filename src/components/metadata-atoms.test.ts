import { expect, mock } from "bun:test";
import { create } from "@bufbuild/protobuf";
import {
  Code,
  ConnectError,
  createRouterTransport,
  type Transport,
} from "@connectrpc/connect";
import { QueryClient } from "@tanstack/react-query";
import { Effect, Exit, Layer } from "effect";
import { type Atom, type AsyncResult, AtomRegistry } from "effect/reactivity";
import { toast } from "sonner";
import { SettingsNamespaceSchema } from "@/generated/soulfire/common_pb";
import {
  type SetInstanceMetadataEntryRequest,
  InstanceService,
} from "@/generated/soulfire/instance_pb";
import { isDemoReadOnlyError } from "@/lib/instance-mutations.ts";
import { jsonToValue } from "@/lib/protobuf.ts";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import { deferred, type TestDeferred } from "@/tests/deferred";

// i18n.ts needs Vite build-time globals. This matches the mocks in the other
// atom tests, because bun keeps module mocks for the whole process.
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
const {
  instanceMetadataAdapter,
  metadataChangeAtom,
  metadataLoadAtom,
  metadataScope,
} = await import("./metadata-atoms.ts");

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

const lastToast = () => {
  const shown = toast.getToasts().at(-1);
  return shown && "title" in shown ? shown.title : undefined;
};

effectTest("a load keeps the row ids of entries that stay", () =>
  Effect.gen(function* () {
    const transport = createRouterTransport((router) => {
      router.service(InstanceService, {
        getInstanceMetadata: () => ({
          metadata: [
            create(SettingsNamespaceSchema, {
              namespace: "bot",
              entries: [
                { key: "name", value: jsonToValue("a") },
                { key: "role", value: jsonToValue("miner") },
              ],
            }),
          ],
        }),
      });
    });
    const registry = makeRegistry(transport);
    const adapter = instanceMetadataAdapter("farm");
    const load = metadataLoadAtom(adapter.storeKey);
    registry.mount(load);

    registry.set(load, {
      load: adapter.load,
      previous: [{ id: "kept", namespace: "bot", key: "role", value: '"old"' }],
    });
    const exit = yield* settled(registry, load);

    expect(Exit.isSuccess(exit) && exit.value.map((entry) => entry.id)[1]).toBe(
      "kept",
    );
    expect(
      Exit.isSuccess(exit) && exit.value.map((entry) => entry.value),
    ).toEqual(['"a"', '"miner"']);
  }),
);

effectTest("changes to one store run in order and report their result", () =>
  Effect.gen(function* () {
    const order: string[] = [];
    const gates: TestDeferred[] = [];
    const transport = createRouterTransport((router) => {
      router.service(InstanceService, {
        setInstanceMetadataEntry: (request: SetInstanceMetadataEntryRequest) =>
          runTestPromise(
            Effect.gen(function* () {
              order.push(`start ${request.key}`);
              const held = deferred();
              gates.push(held);
              yield* held.await;
              order.push(`end ${request.key}`);
              if (request.key === "bad")
                return yield* Effect.fail(
                  new ConnectError("Rejected", Code.InvalidArgument),
                );
              return {};
            }),
          ),
      });
    });
    const registry = makeRegistry(transport);
    const queryClient = new QueryClient();
    const adapter = instanceMetadataAdapter("farm");
    const change = metadataChangeAtom(adapter.storeKey);
    registry.mount(change);
    const entriesKey = ["metadata-entries", adapter.storeKey];

    registry.set(change, {
      kind: "add",
      run: adapter.set({ namespace: "bot", key: "bad", value: 1 }),
      queryClient,
      entriesKey,
    });
    registry.set(change, {
      kind: "add",
      run: adapter.set({ namespace: "bot", key: "good", value: 2 }),
      queryClient,
      entriesKey,
    });
    expect(registry.get(metadataScope.pending(adapter.storeKey))).toBe(true);
    yield* settle;
    gates.shift()?.resolve();
    yield* settle;
    expect(lastToast()).toBe("instance:metadataEditor.addError");
    gates.shift()?.resolve();
    yield* settle;

    expect(order).toEqual(["start bad", "end bad", "start good", "end good"]);
    expect(lastToast()).toBe("instance:metadataEditor.addSuccess");
    expect(registry.get(metadataScope.pending(adapter.storeKey))).toBe(false);
  }),
);

effectTest(
  "an adapter without a server refuses the write as a demo write",
  () =>
    Effect.gen(function* () {
      const registry = makeRegistry(null);
      const adapter = instanceMetadataAdapter("demo");
      const change = metadataChangeAtom(adapter.storeKey);
      registry.mount(change);

      registry.set(change, {
        kind: "delete",
        run: adapter.delete({ namespace: "bot", key: "name" }),
        queryClient: new QueryClient(),
        entriesKey: ["metadata-entries", adapter.storeKey],
      });
      const exit = yield* settled(registry, change);

      expect(
        Exit.isFailure(exit) &&
          exit.cause.reasons.some(
            (reason) =>
              reason._tag === "Fail" && isDemoReadOnlyError(reason.error),
          ),
      ).toBe(true);
    }),
);

import { beforeEach, expect, mock, spyOn } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { createRouterTransport, type Transport } from "@connectrpc/connect";
import { QueryClient } from "@tanstack/react-query";
import { Effect, Exit, Layer } from "effect";
import { AsyncResult, type Atom, AtomRegistry } from "effect/reactivity";
import { toast } from "sonner";
import {
  InstanceDeleteResponseSchema,
  InstanceService,
  InstanceUpdateMetaResponseSchema,
} from "@/generated/soulfire/instance_pb";
import { effectTest, runTestPromise } from "@/tests/effect-test";
import { deferred } from "@/tests/deferred";
import { clearToasts } from "@/tests/toasts";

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
const { deleteInstanceAtom, instanceFriendlyNameAtom, readProfileAtom } =
  await import("./instance-action-atoms.ts");

const settle = Effect.sleep("10 millis");

beforeEach(clearToasts);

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

effectTest(
  "a project deletion finishes and refreshes the list after its dialog unmounts",
  () =>
    Effect.gen(function* () {
      const deleted = deferred();
      const transport = createRouterTransport((router) => {
        router.service(InstanceService, {
          deleteInstance: () =>
            runTestPromise(
              Effect.gen(function* () {
                yield* deleted.await;
                return create(InstanceDeleteResponseSchema);
              }),
            ),
        });
      });
      const registry = makeRegistry(transport);
      const queryClient = new QueryClient();
      const invalidated: unknown[] = [];
      queryClient.invalidateQueries = (filters) => {
        invalidated.push(filters?.queryKey);
        return Promise.resolve();
      };
      const atom = deleteInstanceAtom("deleted-project");
      const unmount = registry.mount(atom);
      registry.set(atom, {
        queryClient,
        instanceListQueryKey: ["instance-list"],
      });
      unmount();
      yield* settle;
      deleted.resolve();
      yield* settle;

      expect(AsyncResult.isSuccess(registry.get(atom))).toBe(true);
      expect(invalidated).toEqual([["instance-list"]]);
      expect(lastToast()).toBe("common:instanceSidebar.deleteToast.success");
    }),
);

effectTest("a project deletion in the demo fails with the demo notice", () =>
  Effect.gen(function* () {
    const registry = makeRegistry(null);
    const atom = deleteInstanceAtom("demo-project");
    registry.mount(atom);
    registry.set(atom, {
      queryClient: new QueryClient(),
      instanceListQueryKey: ["instance-list"],
    });

    const exit = yield* settled(registry, atom);

    expect(Exit.isFailure(exit)).toBe(true);
    expect(toast.getToasts().map((shown) => shown.id)).toEqual([
      "demo-read-only",
    ]);
  }),
);

effectTest(
  "renames of one project run in order and skip an unchanged name",
  () =>
    Effect.gen(function* () {
      const order: string[] = [];
      const firstHeld = deferred();
      const transport = createRouterTransport((router) => {
        router.service(InstanceService, {
          updateInstanceMeta: (request) =>
            runTestPromise(
              Effect.gen(function* () {
                const name =
                  request.meta.case === "friendlyName"
                    ? request.meta.value
                    : "";
                order.push(`start ${name}`);
                if (name === "First") yield* firstHeld.await;
                order.push(`end ${name}`);
                return create(InstanceUpdateMetaResponseSchema);
              }),
            ),
        });
      });
      const registry = makeRegistry(transport);
      const update = {
        queryClient: new QueryClient(),
        instanceInfoQueryKey: ["instance-info", "renamed"],
        instanceListQueryKey: ["instance-list"],
      };
      const atom = instanceFriendlyNameAtom("renamed");
      registry.mount(atom);
      registry.set(atom, {
        ...update,
        friendlyName: " First ",
        current: "Old",
      });
      registry.set(atom, { ...update, friendlyName: "Second", current: "Old" });
      yield* settle;
      // The second rename waits while the first one is still running.
      expect(order).toEqual(["start First"]);
      firstHeld.resolve();
      yield* settle;
      yield* settle;

      expect(order).toEqual([
        "start First",
        "end First",
        "start Second",
        "end Second",
      ]);

      registry.set(atom, {
        ...update,
        friendlyName: " Same ",
        current: "Same",
      });
      const exit = yield* settled(registry, atom);
      expect(exit).toEqual(Exit.succeed(undefined));
      expect(order).toHaveLength(4);
    }),
);

effectTest("an unreadable profile file fails with the load error toast", () =>
  Effect.gen(function* () {
    const logged = spyOn(console, "error").mockReturnValue(undefined);
    const registry = makeRegistry(null);
    registry.mount(readProfileAtom);
    registry.set(readProfileAtom, Effect.succeed("not json"));

    const exit = yield* settled(registry, readProfileAtom);

    expect(Exit.isFailure(exit)).toBe(true);
    expect(lastToast()).toBe("common:instanceSidebar.loadProfileToast.error");
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  }),
);

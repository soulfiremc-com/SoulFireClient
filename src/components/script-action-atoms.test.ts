import { expect, mock, spyOn } from "bun:test";
import { create } from "@bufbuild/protobuf";
import {
  Code,
  ConnectError,
  createRouterTransport,
  type Transport,
} from "@connectrpc/connect";
import { QueryClient } from "@tanstack/react-query";
import { Effect, Layer } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { toast } from "sonner";
import {
  DeactivateScriptResponseSchema,
  ScriptService,
} from "@/generated/soulfire/script_pb";
import { effectTest, runTestPromise } from "@/tests/effect-test";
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
const { deleteScriptAtom, pauseScriptAtom, pendingScriptTargetAtom } =
  await import("./script-action-atoms.ts");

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

const lastToast = () => {
  const shown = toast.getToasts().at(-1);
  return shown && "title" in shown ? shown.title : undefined;
};

effectTest(
  "the pending pause target follows the latest call until every pause settles",
  () =>
    Effect.gen(function* () {
      const pending = new Map<string, TestDeferred>();
      const transport = createRouterTransport((router) => {
        router.service(ScriptService, {
          deactivateScript: (request) =>
            runTestPromise(
              Effect.gen(function* () {
                const held = deferred();
                pending.set(request.scriptId, held);
                yield* held.await;
                return create(DeactivateScriptResponseSchema);
              }),
            ),
        });
      });
      const registry = makeRegistry(transport);
      const queryClient = new QueryClient();
      const pause = pauseScriptAtom("farm");
      const target = pendingScriptTargetAtom({
        instanceId: "farm",
        action: "pause",
      });
      registry.mount(pause);
      registry.mount(target);
      expect(registry.get(target)).toBeUndefined();

      registry.set(pause, { queryClient, scriptId: "first" });
      expect(registry.get(target)).toBe("first");
      registry.set(pause, { queryClient, scriptId: "second" });
      expect(registry.get(target)).toBe("second");
      // Resumes have their own target.
      expect(
        registry.get(
          pendingScriptTargetAtom({ instanceId: "farm", action: "resume" }),
        ),
      ).toBeUndefined();

      yield* settle;
      pending.get("second")?.resolve();
      yield* settle;
      expect(registry.get(target)).toBe("second");
      pending.get("first")?.resolve();
      yield* settle;

      expect(registry.get(target)).toBeUndefined();
      expect(lastToast()).toBe("instance:scripts.pauseSuccess");
    }),
);

effectTest(
  "a failed deletion clears its target, logs and shows the delete error",
  () =>
    Effect.gen(function* () {
      const logged = spyOn(console, "error").mockReturnValue(undefined);
      const held = deferred();
      const transport = createRouterTransport((router) => {
        router.service(ScriptService, {
          deleteScript: () =>
            runTestPromise(
              Effect.gen(function* () {
                yield* held.await;
                return yield* Effect.fail(
                  new ConnectError("Gone", Code.NotFound),
                );
              }),
            ),
        });
      });
      const registry = makeRegistry(transport);
      const remove = deleteScriptAtom("farm");
      const target = pendingScriptTargetAtom({
        instanceId: "farm",
        action: "delete",
      });
      registry.mount(remove);
      registry.mount(target);

      registry.set(remove, { queryClient: new QueryClient(), scriptId: "old" });
      expect(registry.get(target)).toBe("old");
      yield* settle;
      held.resolve();
      yield* settle;

      expect(registry.get(target)).toBeUndefined();
      expect(lastToast()).toBe("instance:scripts.deleteError");
      expect(logged.mock.calls[0]?.[0]).toBe("Failed to delete script:");
      logged.mockRestore();
    }),
);

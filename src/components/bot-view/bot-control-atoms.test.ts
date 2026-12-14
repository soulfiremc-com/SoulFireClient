import { expect, mock, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { createRouterTransport } from "@connectrpc/connect";
import { QueryClient } from "@tanstack/react-query";
import { Effect, Exit, Layer } from "effect";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { toast } from "sonner";
import {
  BotGetDialogResponseSchema,
  BotService,
  BotSubmitDialogResponseSchema,
  ServerDialogSchema,
} from "@/generated/soulfire/bot_pb";
import { effectTest } from "@/tests/effect-test";

// i18n.ts needs Vite build-time globals. This matches the mock in
// web-rpc.test.ts, because bun keeps module mocks for the whole process.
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
const { botDialogSubmitAtom } = await import("./bot-control-atoms.ts");

const settle = Effect.sleep("10 millis");

function deferred() {
  let resolvePromise!: () => void;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
}

function setup(submit: () => Promise<{ success: boolean; error?: string }>) {
  const calls = { getDialog: 0 };
  const transport = createRouterTransport((router) => {
    router.service(BotService, {
      submitDialog: async () =>
        create(BotSubmitDialogResponseSchema, await submit()),
      getDialog: () => {
        calls.getDialog += 1;
        return create(BotGetDialogResponseSchema, {
          dialog: create(ServerDialogSchema, { screenId: "next" }),
        });
      },
    });
  });
  const registry = AtomRegistry.make({
    initialValues: [
      [
        appRuntime.layer,
        Layer.succeed(ServerTransport, {
          current: Effect.succeed(transport),
        }),
      ],
    ],
  });
  const queryClient = new QueryClient();
  const submission = {
    queryClient,
    buttonIndex: 0,
    inputValues: {},
    expectedScreenId: "screen",
  };
  return { registry, submission, calls };
}

const dialogAtom = (screenId: string) =>
  botDialogSubmitAtom({ instanceId: "instance", botId: "bot", screenId });

const settled = (
  registry: AtomRegistry.AtomRegistry,
  atom: ReturnType<typeof dialogAtom>,
) =>
  Effect.exit(
    AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }),
  );

effectTest(
  "a rejected dialog action fails with the server's reason and a toast",
  () =>
    Effect.gen(function* () {
      const { registry, submission } = setup(() =>
        Promise.resolve({ success: false, error: "No dialog is displayed" }),
      );
      const atom = dialogAtom("rejected");
      registry.mount(atom);
      registry.set(atom, submission);
      expect(AsyncResult.isWaiting(registry.get(atom))).toBe(true);

      const exit = yield* settled(registry, atom);

      expect(Exit.isFailure(exit)).toBe(true);
      expect(AsyncResult.isWaiting(registry.get(atom))).toBe(false);
      const shown = toast.getToasts().at(-1);
      expect(shown && "title" in shown ? shown.title : undefined).toBe(
        "instance:bots.dialogPanel.submitError",
      );
      expect(
        shown && "description" in shown ? shown.description : undefined,
      ).toBe("No dialog is displayed");
    }),
);

effectTest("a dialog action finishes after its panel unmounts", () =>
  Effect.gen(function* () {
    const gate = deferred();
    const { registry, submission, calls } = setup(() =>
      gate.promise.then(() => ({ success: true })),
    );
    const atom = dialogAtom("unmounted");
    const unmount = registry.mount(atom);
    registry.set(atom, submission);
    unmount();
    // Let the registry drop unmounted atoms before the server answers.
    yield* settle;
    gate.resolve();
    yield* settle;

    expect(calls.getDialog).toBe(1);
    expect(AsyncResult.isSuccess(registry.get(atom))).toBe(true);
  }),
);

test("a replacement dialog screen does not adopt the old screen's pending action", () => {
  const gate = deferred();
  const { registry, submission } = setup(() =>
    gate.promise.then(() => ({ success: true })),
  );
  const original = dialogAtom("original");
  const replacement = dialogAtom("replacement");
  registry.mount(original);
  registry.mount(replacement);
  registry.set(original, submission);

  expect(AsyncResult.isWaiting(registry.get(original))).toBe(true);
  expect(AsyncResult.isWaiting(registry.get(replacement))).toBe(false);
  gate.resolve();
});

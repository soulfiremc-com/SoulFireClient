import { beforeEach, expect, mock } from "bun:test";
import { Code, ConnectError } from "@connectrpc/connect";
import { QueryClient } from "@tanstack/react-query";
import { Deferred, Effect, Exit } from "effect";
import { type Atom, type AsyncResult, AtomRegistry } from "effect/reactivity";
import { toast } from "sonner";
import { DemoReadOnlyError } from "@/lib/instance-mutations.ts";
import type { SettingTarget } from "@/lib/operation-scope.ts";
import { effectTest } from "@/tests/effect-test";
import { clearToasts } from "@/tests/toasts";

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

const { settingScope, settingScopeKey } =
  await import("@/lib/operation-scope.ts");
const { settingWriteAtom } = await import("./setting-atoms.ts");
const { settingWriteStatus } =
  await import("@/hooks/use-setting-value-mutation.ts");

const settle = Effect.sleep("10 millis");

beforeEach(clearToasts);

const settled = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
) =>
  Effect.exit(
    AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true }),
  );

/** Writes that record their order and wait until the test releases them. */
function gatedWrites() {
  const order: string[] = [];
  const gates: Deferred.Deferred<undefined>[] = [];
  const write = (name: string, fail = false) =>
    Effect.gen(function* () {
      order.push(`start ${name}`);
      const held = yield* Deferred.make<undefined>();
      gates.push(held);
      return yield* Deferred.await(held);
    }).pipe(
      Effect.andThen(() => {
        order.push(`end ${name}`);
        return fail
          ? Effect.fail(new ConnectError(name, Code.Internal))
          : Effect.void;
      }),
    );
  const releaseNext = Effect.gen(function* () {
    yield* settle;
    const next = gates.shift();
    if (next) yield* Deferred.succeed(next, undefined);
    yield* settle;
  });
  return { order, write, releaseNext };
}

const bot: SettingTarget = { type: "bot", instanceId: "farm", botId: "bot" };
const atomFor = (
  target: SettingTarget,
  action: "value" | "toggle" | "reset",
  key = "enabled",
) => settingWriteAtom({ target, namespace: "plugin", key, action });

effectTest(
  "a reset and a toggle wait for a failed edit of the same setting",
  () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      const queryClient = new QueryClient();
      const writes = gatedWrites();
      const edit = atomFor(bot, "value");
      const reset = atomFor(bot, "reset");
      const toggle = atomFor(bot, "toggle");
      for (const atom of [edit, reset, toggle]) registry.mount(atom);

      registry.set(edit, {
        queryClient,
        name: "Enabled",
        write: writes.write("edit", true),
      });
      registry.set(reset, {
        queryClient,
        name: "Enabled",
        write: writes.write("reset"),
      });
      registry.set(toggle, {
        queryClient,
        name: "Enabled",
        write: writes.write("toggle"),
      });

      const key = settingScopeKey(bot, "plugin", "enabled");
      expect(registry.get(settingScope.pending(key))).toBe(true);
      yield* writes.releaseNext;
      yield* writes.releaseNext;
      yield* writes.releaseNext;

      expect(writes.order).toEqual([
        "start edit",
        "end edit",
        "start reset",
        "end reset",
        "start toggle",
        "end toggle",
      ]);
      const editExit = yield* settled(registry, edit);
      expect(Exit.isFailure(editExit)).toBe(true);
      const resetExit = yield* settled(registry, reset);
      expect(Exit.isSuccess(resetExit)).toBe(true);
      expect(registry.get(settingScope.pending(key))).toBe(false);
      const shown = toast.getToasts().at(-1);
      expect(shown && "title" in shown ? shown.title : undefined).toBe(
        "common:settingsPage.saveError",
      );
    }),
);

effectTest("other targets and settings save while one setting is pending", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    const queryClient = new QueryClient();
    const writes = gatedWrites();
    const held = atomFor(bot, "value");
    registry.mount(held);
    registry.set(held, { queryClient, name: "", write: writes.write("held") });

    const others = [
      atomFor({ type: "bot", instanceId: "farm", botId: "other" }, "value"),
      atomFor({ type: "instance", instanceId: "farm" }, "value"),
      atomFor({ type: "server" }, "toggle"),
      atomFor(bot, "reset", "other-key"),
    ];
    for (const atom of others) {
      registry.mount(atom);
      registry.set(atom, { queryClient, name: "", write: Effect.void });
    }
    for (const atom of others) {
      const atomExit = yield* settled(registry, atom);
      expect(Exit.isSuccess(atomExit)).toBe(true);
    }
    expect(registry.get(held).waiting).toBe(true);
    yield* writes.releaseNext;
  }),
);

effectTest(
  "a field keeps a refused demo value, but a toggle reports the demo",
  () =>
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      const queryClient = new QueryClient();
      const demo = { type: "instance", instanceId: "demo" } as const;
      const edit = atomFor(demo, "value");
      const toggle = atomFor(demo, "toggle");
      registry.mount(edit);
      registry.mount(toggle);
      const refused = Effect.fail(DemoReadOnlyError.make({}));

      registry.set(edit, { queryClient, name: "", write: refused });
      const editExit = yield* settled(registry, edit);
      expect(Exit.isSuccess(editExit)).toBe(true);

      registry.set(toggle, { queryClient, name: "", write: refused });
      const toggleExit = yield* settled(registry, toggle);
      expect(Exit.isFailure(toggleExit)).toBe(true);
    }),
);

effectTest("a field shows only the state of writes it started", () =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    const writes = gatedWrites();
    const atom = atomFor({ type: "server" }, "value", "status");
    registry.mount(atom);
    expect(settingWriteStatus(true, registry.get(atom))).toBe("idle");
    registry.set(atom, {
      queryClient: new QueryClient(),
      name: "",
      write: writes.write("save"),
    });
    expect(settingWriteStatus(false, registry.get(atom))).toBe("idle");
    expect(settingWriteStatus(true, registry.get(atom))).toBe("pending");
    yield* writes.releaseNext;
    expect(settingWriteStatus(true, registry.get(atom))).toBe("success");
  }),
);

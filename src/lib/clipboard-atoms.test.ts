import { failTestPromise } from "@/tests/run-test-promise";
import { afterEach, expect, mock } from "bun:test";
import { Effect, Exit } from "effect";
import { AtomRegistry } from "effect/reactivity";
import { toast } from "sonner";
import { effectTest } from "@/tests/effect-test";

// i18n.ts needs Vite build-time globals. This matches the mocks in the other
// atom tests, because bun keeps module mocks for the whole process.
void mock.module("@/lib/i18n.ts", () => ({
  default: { t: (key: string) => key },
}));

const { copyToClipboardAtom } = await import("./clipboard-atoms.ts");
const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

afterEach(() => {
  if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
});

function useClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
}

const copy = (text: string) =>
  Effect.suspend(() => {
    const registry = AtomRegistry.make();
    registry.set(copyToClipboardAtom, { text, sensitive: false });
    return Effect.exit(
      AtomRegistry.getResult(registry, copyToClipboardAtom, {
        suspendOnWaiting: true,
      }),
    );
  });

const lastToast = () => {
  const shown = toast.getToasts().at(-1);
  return shown && "title" in shown ? shown.title : undefined;
};

effectTest("a copy reports success", () =>
  Effect.gen(function* () {
    const written: string[] = [];
    useClipboard((text) => {
      written.push(text);
      return Promise.resolve();
    });
    const exit = yield* copy("hello");
    expect(Exit.isSuccess(exit) && exit.value).toBe(true);
    expect(written).toEqual(["hello"]);
    expect(lastToast()).toBe("common:clipboardCopy.success");
  }),
);

effectTest("a refused copy resolves false and shows the error", () =>
  Effect.gen(function* () {
    useClipboard(() => failTestPromise(new Error("Denied")));
    const exit = yield* copy("hello");
    expect(Exit.isSuccess(exit) && exit.value).toBe(false);
    expect(lastToast()).toBe("common:clipboardCopy.error");
  }),
);

import assert from "node:assert/strict";
import { create } from "@bufbuild/protobuf";
import { ConnectError } from "@connectrpc/connect";
import { Effect } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import {
  type CommandCompletion,
  CommandCompletionSchema,
} from "@/generated/soulfire/command_pb";
import {
  type CommandCompletionRequest,
  makeCommandCompletionAtom,
} from "./command-completion-request";
import { effectTest } from "@/tests/effect-test";

// The registry runs the atom on the real clock.
const settle = (ms = 0) => Effect.sleep(ms);

const suggestions = () => [create(CommandCompletionSchema)];

function recorder() {
  const received: CommandCompletion[][] = [];
  const failures: unknown[] = [];
  return {
    received,
    failures,
    request: (
      load: CommandCompletionRequest["load"],
      delayMs = 0,
    ): CommandCompletionRequest => ({
      delayMs,
      load,
      onSuggestions: (values) => {
        received.push(values);
      },
      onFailure: (error) => {
        failures.push(error);
      },
    }),
  };
}

function setup() {
  const atom = makeCommandCompletionAtom();
  const registry = AtomRegistry.make();
  registry.mount(atom);
  return { atom, registry };
}

effectTest("a newer completion request interrupts the older one", () =>
  Effect.gen(function* () {
    const { atom, registry } = setup();
    const { received, failures, request } = recorder();
    let oldInterrupted = false;
    registry.set(
      atom,
      request(
        Effect.never.pipe(
          Effect.onInterrupt(() =>
            Effect.sync(() => {
              oldInterrupted = true;
            }),
          ),
        ),
      ),
    );
    yield* settle();
    const values = suggestions();
    registry.set(atom, request(Effect.succeed(values)));
    yield* settle();
    assert.equal(oldInterrupted, true);
    assert.deepEqual(received, [values]);
    assert.deepEqual(failures, []);
  }),
);

effectTest("debounced requests start only after typing pauses", () =>
  Effect.gen(function* () {
    const { atom, registry } = setup();
    const { received, request } = recorder();
    let loads = 0;
    const load = Effect.sync(() => {
      loads++;
      return suggestions();
    });
    registry.set(atom, request(load, 20));
    yield* settle(5);
    registry.set(atom, request(load, 20));
    yield* settle(5);
    assert.equal(loads, 0);
    yield* settle(30);
    assert.equal(loads, 1);
    assert.equal(received.length, 1);
  }),
);

effectTest(
  "interrupting suppresses a late failure, and a later request still works",
  () =>
    Effect.gen(function* () {
      const { atom, registry } = setup();
      const { received, failures, request } = recorder();
      registry.set(
        atom,
        request(Effect.fail(new ConnectError("Test failure")), 10),
      );
      registry.set(atom, Atom.Interrupt);
      yield* settle(20);
      assert.deepEqual(failures, []);
      const failure = new ConnectError("Current failure");
      registry.set(atom, request(Effect.fail(failure)));
      yield* settle();
      assert.deepEqual(failures, [failure]);
      const values = suggestions();
      registry.set(atom, request(Effect.succeed(values)));
      yield* settle();
      assert.deepEqual(received, [values]);
    }),
);

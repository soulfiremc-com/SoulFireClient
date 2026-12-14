import type { ConnectError, Transport } from "@connectrpc/connect";
import { Console, Effect } from "effect";
import { Atom } from "effect/reactivity";
import {
  type CommandCompletion,
  type CommandScope,
  CommandService,
} from "@/generated/soulfire/command_pb";
import { createRpcClient } from "@/lib/rpc";

export interface CommandCompletionRequest {
  /** Wait this long before the request so fast typing sends only one. */
  delayMs: number;
  load: Effect.Effect<CommandCompletion[], ConnectError>;
  onSuggestions: (suggestions: CommandCompletion[]) => void;
  onFailure: (error: ConnectError) => void;
  /** Whether a failure is a client defect that should be logged. */
  isUnexpected?: (error: ConnectError) => boolean;
}

/**
 * Runs one completion request at a time. A new request or `Atom.Interrupt`
 * stops the previous one, so a late reply or failure never reaches the
 * prompt. Unmounting the atom stops the running request.
 */
export function makeCommandCompletionAtom() {
  return Atom.fn((request: CommandCompletionRequest) =>
    request.load.pipe(
      Effect.delay(request.delayMs),
      Effect.matchEffect({
        onSuccess: (suggestions) =>
          Effect.sync(() => {
            request.onSuggestions(suggestions);
          }),
        onFailure: (error) =>
          (request.isUnexpected?.(error) === true
            ? Console.error("Could not load command completions", error)
            : Effect.void
          ).pipe(
            Effect.andThen(
              Effect.sync(() => {
                request.onFailure(error);
              }),
            ),
          ),
      }),
    ),
  ).pipe(Atom.setIdleTTL(0));
}

export interface CommandExecution {
  readonly transport: Transport;
  readonly scope: CommandScope;
  readonly command: string;
  readonly onFailure: (error: ConnectError) => void;
}

/**
 * Sends commands. Commands run side by side, and one keeps running after the
 * prompt unmounts.
 */
export const executeCommandAtom = Atom.fn(
  ({ transport, scope, command, onFailure }: CommandExecution) =>
    createRpcClient(CommandService, transport)
      .executeCommand({ scope, command })
      .pipe(
        Effect.asVoid,
        Effect.tapError((error) =>
          Effect.sync(() => {
            onFailure(error);
          }),
        ),
      ),
  { concurrent: true },
).pipe(Atom.keepAlive);

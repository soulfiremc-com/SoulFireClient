import { reportIpc } from "./report";
import { runMainProcessEffect } from "../native/integrated-server-process";
import { type BrowserWindow, type IpcMainInvokeEvent, ipcMain } from "electron";
import { Effect, Schema, Result } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";

export class IpcRequestError extends TaggedFailure<
  IpcRequestError,
  { readonly brand: unique symbol }
>()("IpcRequestError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Unknown),
}) {}

/** Registers an invoke handler whose arguments are decoded with `args`. */
export type HandleIpc = <
  S extends Schema.ConstraintDecoder<readonly unknown[]>,
>(
  channel: string,
  args: S,
  handler: (sender: BrowserWindow, ...args: S["Type"]) => unknown,
) => void;

export function createIpcRegistrar(
  validateSender: (
    event: IpcMainInvokeEvent,
  ) => Result.Result<BrowserWindow, IpcRequestError>,
): HandleIpc {
  return (channel, args, handler) => {
    const decode = Schema.decodeUnknownResult(args);
    ipcMain.handle(channel, (event, ...rawArgs: unknown[]) =>
      runMainProcessEffect(
        reportIpc(
          channel,
          Effect.gen(function* () {
            const sender = validateSender(event);
            if (Result.isFailure(sender)) return yield* sender.failure;
            const decoded = decode(rawArgs);
            if (Result.isFailure(decoded))
              return yield* IpcRequestError.make({
                message: "Invalid arguments",
              });
            const result = handler(sender.success, ...decoded.success);
            return yield* Effect.tryPromise({
              try: () => Promise.resolve(result),
              catch: () =>
                IpcRequestError.make({ message: "Handler rejected" }),
            });
          }),
        ),
      ),
    );
  };
}

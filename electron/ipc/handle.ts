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
    ipcMain.handle(channel, (event, ...rawArgs: unknown[]) => {
      const sender = validateSender(event);
      if (Result.isFailure(sender))
        return Effect.fail(sender.failure).pipe(runMainProcessEffect);
      const decoded = decode(rawArgs);
      if (Result.isFailure(decoded)) {
        return Effect.fail(
          IpcRequestError.make({
            message: `Invalid arguments for ${channel}`,
            cause: decoded.failure,
          }),
        ).pipe(runMainProcessEffect);
      }
      return handler(sender.success, ...decoded.success);
    });
  };
}

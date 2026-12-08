import { type BrowserWindow, type IpcMainInvokeEvent, ipcMain } from "electron";
import { Schema, Result } from "effect";

/** Registers an invoke handler whose arguments are decoded with `args`. */
export type HandleIpc = <
  S extends Schema.ConstraintDecoder<readonly unknown[]>,
>(
  channel: string,
  args: S,
  handler: (sender: BrowserWindow, ...args: S["Type"]) => unknown,
) => void;

export function createIpcRegistrar(
  validateSender: (event: IpcMainInvokeEvent) => BrowserWindow,
): HandleIpc {
  return (channel, args, handler) => {
    const decode = Schema.decodeUnknownResult(args);
    ipcMain.handle(channel, (event, ...rawArgs: unknown[]) => {
      const sender = validateSender(event);
      const decoded = decode(rawArgs);
      if (Result.isFailure(decoded)) {
        throw new Error(`Invalid arguments for ${channel}`, {
          cause: decoded.failure,
        });
      }
      return handler(sender, ...decoded.success);
    });
  };
}

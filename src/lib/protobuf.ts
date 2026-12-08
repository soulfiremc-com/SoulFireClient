import { fromJson, type JsonValue, toJson } from "@bufbuild/protobuf";
import { type Value, ValueSchema } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect, Schema, Stream } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";

/**
 * Wraps a failure from a callback that handles stream messages. Callers unwrap
 * it with `streamHandlerFailure`, so they see the value the callback threw.
 */
export class StreamHandlerError extends TaggedFailure<
  StreamHandlerError,
  { readonly brand: unique symbol }
>()("StreamHandlerError", {
  cause: Schema.Unknown,
}) {}

export function streamHandlerFailure(error: unknown): unknown {
  return Schema.is(StreamHandlerError)(error) ? error.cause : error;
}

export function parseJsonValue(value: string): JsonValue | undefined {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON.parse returns any; callers pass JSON text that the server or an earlier JSON.stringify produced
    return JSON.parse(value) as JsonValue;
  } catch {
    return undefined;
  }
}

export function jsonToValue(json: JsonValue): Value {
  return fromJson(ValueSchema, json);
}

export function valueToJson(value: Value | undefined): JsonValue {
  return value === undefined ? null : toJson(ValueSchema, value);
}

export async function observeServerStream<T>(
  stream: Stream.Stream<T, ConnectError>,
  handlers: {
    onMessage?: (message: T) => void | Promise<void>;
    onError?: (error: unknown) => void | Promise<void>;
    onComplete?: () => void | Promise<void>;
  },
): Promise<void> {
  try {
    await Effect.runPromise(
      stream.pipe(
        Stream.runForEach((message) =>
          Effect.tryPromise({
            try: async () => handlers.onMessage?.(message),
            catch: (cause) => StreamHandlerError.make({ cause }),
          }),
        ),
      ),
    );
    await handlers.onComplete?.();
  } catch (error) {
    const failure = streamHandlerFailure(error);
    if (ConnectError.from(failure).code === Code.Canceled) {
      return;
    }
    await handlers.onError?.(failure);
  }
}

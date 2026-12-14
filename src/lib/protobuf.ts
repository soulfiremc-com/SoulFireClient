import { fromJson, type JsonValue, toJson } from "@bufbuild/protobuf";
import { type Value, ValueSchema } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect, Option, Schema, Stream } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { appManagedRuntime } from "@/lib/runtime.ts";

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

const decodeJsonValue = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.MutableJson),
);

export function parseJsonValue(value: string): JsonValue | undefined {
  return Option.getOrUndefined(decodeJsonValue(value));
}

export function jsonToValue(json: JsonValue): Value {
  return fromJson(ValueSchema, json);
}

export function valueToJson(value: Value | undefined): JsonValue {
  return value === undefined ? null : toJson(ValueSchema, value);
}

/** Runs a stream handler and wraps what it throws in a StreamHandlerError. */
function callHandler(handler: () => void | Promise<void>) {
  return Effect.tryPromise({
    try: () => Promise.resolve(handler()),
    catch: (cause) => StreamHandlerError.make({ cause }),
  });
}

export function observeServerStream<T>(
  stream: Stream.Stream<T, ConnectError>,
  handlers: {
    onMessage?: (message: T) => void | Promise<void>;
    onError?: (error: unknown) => void | Promise<void>;
    onComplete?: () => void | Promise<void>;
  },
): Promise<void> {
  return appManagedRuntime.runPromise(
    stream.pipe(
      Stream.runForEach((message) =>
        callHandler(() => handlers.onMessage?.(message)),
      ),
      Effect.andThen(callHandler(() => handlers.onComplete?.())),
      Effect.catch((error) => {
        const failure = streamHandlerFailure(error);
        if (ConnectError.from(failure).code === Code.Canceled) {
          return Effect.void;
        }
        // A failing error handler rejects with its own error.
        const reported = handlers.onError?.(failure);
        return reported === undefined
          ? Effect.void
          : Effect.promise(() => reported);
      }),
    ),
  );
}

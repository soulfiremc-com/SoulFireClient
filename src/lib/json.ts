import { Option, Schema } from "effect";

const JsonText = Schema.fromJsonString(Schema.Unknown);
const IndentedJsonText = Schema.fromJsonString(Schema.Unknown, { space: 2 });

/** Parses JSON text. Returns `None` when the text is not valid JSON. */
export const parseJson: (text: string) => Option.Option<unknown> =
  Schema.decodeUnknownOption(JsonText);

/**
 * Serializes a value as JSON text. Returns `None` when JSON cannot represent
 * the value, such as `undefined`, a BigInt or a cycle.
 */
export const encodeJson: (value: unknown) => Option.Option<string> =
  Schema.encodeUnknownOption(JsonText);

const encodeIndentedJson = Schema.encodeUnknownOption(IndentedJsonText);

/**
 * Serializes a value that JSON can represent, such as strings, numbers, and
 * arrays or plain objects of them. Like `JSON.stringify`, it throws a
 * TypeError for a value that JSON cannot represent.
 */
export function stringifyJson(
  value: unknown,
  options?: { readonly indent?: boolean },
): string {
  return Option.getOrThrowWith(
    options?.indent === true ? encodeIndentedJson(value) : encodeJson(value),
    () => new TypeError("The value cannot be represented as JSON"),
  );
}

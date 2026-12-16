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

export const encodeIndentedJson = Schema.encodeUnknownOption(IndentedJsonText);

/** Text for display and stable keys. Use the fallible encoders for files and clipboard content. */
export function stringifyJson(
  value: unknown,
  options?: { readonly indent?: boolean },
): string {
  const encoded =
    options?.indent === true ? encodeIndentedJson(value) : encodeJson(value);
  return Option.getOrElse(encoded, () => "[Unserializable value]");
}

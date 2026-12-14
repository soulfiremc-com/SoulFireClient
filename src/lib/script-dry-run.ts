import { TaggedError as TaggedFailure } from "effect/Schema";
import type { JsonValue } from "@bufbuild/protobuf";
import type { Value } from "@bufbuild/protobuf/wkt";
import { Effect, Schema, Record as Rec } from "effect";
import type { PortDefinition } from "@/components/script-editor/nodes/types";
import { jsonToValue } from "./protobuf";

const decodeJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.MutableJson),
);

export class InvalidMockInput extends TaggedFailure<
  InvalidMockInput,
  { readonly brand: unique symbol }
>()("InvalidMockInput", { portId: Schema.String, message: Schema.String }) {
  static new(portId: string) {
    return InvalidMockInput.make({ portId, message: portId });
  }
}

/** Checks a decoded mock value against its port type. Throws when it does not fit. */
function mockValue(port: Pick<PortDefinition, "type">, value: JsonValue) {
  if (
    port.type === "number" &&
    (typeof value !== "number" || !Number.isFinite(value))
  )
    throw new Error("Expected a finite number");
  if (port.type === "boolean" && typeof value !== "boolean")
    throw new Error("Expected a boolean");
  if (
    ["list", "set", "collection"].includes(port.type) &&
    !Array.isArray(value)
  )
    throw new Error("Expected an array");
  if (
    port.type === "map" &&
    (value === null || typeof value !== "object" || Array.isArray(value))
  )
    throw new Error("Expected an object");
  if (
    port.type === "vector3" &&
    (value === null ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      ![value["x"], value["y"], value["z"]].every(
        (coordinate) =>
          typeof coordinate === "number" && Number.isFinite(coordinate),
      ))
  )
    throw new Error("Expected a vector with finite x, y, and z coordinates");
  return jsonToValue(value);
}

/**
 * Parses the mock values for the trigger outputs of a dry run. Empty fields
 * are left out, so the server uses their defaults. The first invalid field
 * fails with `InvalidMockInput`.
 */
export const parseMockInputs = Effect.fn("parseMockInputs")(function* (
  ports: Pick<PortDefinition, "id" | "type">[],
  inputs: Record<string, string>,
) {
  const entries = yield* Effect.forEach(
    ports,
    (port) => {
      const text = inputs[port.id] ?? "";
      if (text.trim() === "") return Effect.succeed([]);
      const invalid = () => InvalidMockInput.new(port.id);
      const decoded =
        port.type === "string"
          ? Effect.succeed<JsonValue>(text)
          : decodeJson(text).pipe(Effect.mapError(invalid));
      return decoded.pipe(
        Effect.flatMap((value) =>
          Effect.try({
            try: (): [string, Value][] => [[port.id, mockValue(port, value)]],
            catch: invalid,
          }),
        ),
      );
    },
    { concurrency: 1 },
  );
  return Rec.fromEntries(entries.flat());
});

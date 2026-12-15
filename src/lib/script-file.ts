import { TaggedError as TaggedFailure } from "effect/Schema";
import { DateTime, Effect, Schema } from "effect";
import { fromJson, type JsonValue, toJson } from "@bufbuild/protobuf";
import { ScriptQuotasSchema } from "@/generated/soulfire/script_pb";
import { stringifyJson } from "@/lib/json.ts";
import { scriptGraphSchema } from "@/lib/script-graph";
import type { ScriptDocumentData } from "@/stores/script-editor-types";

type ImportedScript = Pick<ScriptDocumentData, "nodes" | "edges" | "quotas"> & {
  [Key in "name" | "description" | "paused"]?:
    | ScriptDocumentData[Key]
    | undefined;
};

const scriptFileSchema = scriptGraphSchema.pipe(
  Schema.fieldsAssign({
    name: Schema.optional(Schema.String),
    description: Schema.optional(Schema.String),
    paused: Schema.optional(Schema.Boolean),
    quotas: Schema.Record(Schema.String, Schema.Unknown).pipe(
      Schema.NullOr,
      Schema.optional,
    ),
  }),
);

export function serializeScriptFile(data: ScriptDocumentData): string {
  return stringifyJson(
    {
      version: 1,
      ...data,
      quotas: data.quotas ? toJson(ScriptQuotasSchema, data.quotas) : undefined,
      exportedAt: DateTime.formatIso(DateTime.nowUnsafe()),
    },
    { indent: true },
  );
}

/** A script file that is not valid JSON or does not match the script format. */
export class ScriptFileError extends TaggedFailure<
  ScriptFileError,
  { readonly brand: unique symbol }
>()("ScriptFileError", {
  cause: Schema.Unknown,
}) {}

const decodeScriptFile = Schema.decodeUnknownEffect(
  Schema.fromJsonString(scriptFileSchema),
);

export const parseScriptFile = Effect.fn("parseScriptFile")(function* (
  content: string,
): Effect.fn.Return<ImportedScript, ScriptFileError> {
  const data = yield* decodeScriptFile(content, { errors: "all" }).pipe(
    Effect.mapError((cause) => ScriptFileError.make({ cause })),
  );

  // Earlier version 1 exports included the protobuf runtime type name.
  const quotas = data.quotas == null ? undefined : { ...data.quotas };
  if (quotas) delete quotas["$typeName"];

  return {
    nodes: data.nodes,
    edges: data.edges,
    name: data.name,
    description: data.description,
    paused: data.paused,
    quotas:
      quotas == null
        ? undefined
        : yield* Effect.try({
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the quota object comes from the script file JSON, which fromJson validates
            try: () => fromJson(ScriptQuotasSchema, quotas as JsonValue),
            catch: (cause) => ScriptFileError.make({ cause }),
          }),
  };
});

import { DateTime, Schema } from "effect";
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

export function parseScriptFile(content: string): ImportedScript {
  // oxlint-disable-next-line effecttsgo/schema-sync -- parseScriptFile is a synchronous parser that the script editor store tests call inline. ScriptToolbar wraps it in Effect.try and reports the thrown error as an import failure.
  const data = Schema.decodeSync(Schema.fromJsonString(scriptFileSchema), {
    errors: "all",
  })(content);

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
        : // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the quota object comes from the script file JSON, which fromJson validates
          fromJson(ScriptQuotasSchema, quotas as JsonValue),
  };
}

import { Schema, Result, SchemaGetter } from "effect";
import { normalizeScriptNodeDimensions } from "@/lib/script-node-layout";

const idSchema = Schema.String.check(Schema.isMinLength(1));
const editorDataSchema = Schema.StructWithRest(
  Schema.Struct({
    label: Schema.String.pipe(Schema.NullOr, Schema.optional),
    muted: Schema.Boolean.pipe(Schema.NullOr, Schema.optional),
    collapsed: Schema.Boolean.pipe(Schema.NullOr, Schema.optional),
    isActive: Schema.Boolean.pipe(Schema.NullOr, Schema.optional),
    hiddenSockets: Schema.String.pipe(
      Schema.Array,
      Schema.mutable,
      Schema.NullOr,
      Schema.optional,
    ),
    parentGroupId: idSchema.pipe(Schema.NullOr, Schema.optional),
    resolvedType: Schema.String.pipe(Schema.NullOr, Schema.optional),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
const groupPortsSchema = Schema.StructWithRest(
  Schema.Struct({
    id: idSchema,
    type: Schema.String.check(Schema.isMinLength(1)),
    label: Schema.String,
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
).pipe(Schema.Array, Schema.mutable, Schema.NullOr, Schema.optional);
const rawNodeSchema = Schema.StructWithRest(
  Schema.Struct({
    id: idSchema,
    type: Schema.optional(Schema.String.check(Schema.isMinLength(1))),
    position: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
    data: editorDataSchema,
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
).check(
  Schema.makeFilter((node) => {
    const issues: Schema.FilterIssue[] = [];
    // Only layout nodes use these names for editor ports. Ordinary nodes may
    // have unrelated inputs/outputs in their own parameter data.
    for (const key of ["inputs", "outputs"] as const) {
      if (
        node.type !== "layout.group" &&
        node.type !==
          (key === "inputs" ? "layout.group_output" : "layout.group_input")
      )
        continue;
      if (
        !Result.isSuccess(
          Schema.decodeUnknownResult(groupPortsSchema, { errors: "all" })(
            node.data[key],
          ),
        )
      ) {
        issues.push({
          path: ["data", key],
          issue: "Invalid group ports",
        });
      }
    }
    for (const key of ["content", "color"] as const) {
      if (
        node.type !== "layout.note" &&
        !(node.type === "layout.frame" && key === "color")
      )
        continue;
      if (
        !Result.isSuccess(
          Schema.decodeUnknownResult(
            Schema.String.pipe(Schema.NullOr, Schema.optional),
            { errors: "all" },
          )(node.data[key]),
        )
      ) {
        issues.push({
          path: ["data", key],
          issue: "Invalid layout node text",
        });
      }
    }
    return issues;
  }),
);
const nodeSchema = rawNodeSchema.pipe(
  Schema.decodeTo(Schema.toType(rawNodeSchema), {
    decode: SchemaGetter.transform(normalizeScriptNodeDimensions),
    encode: SchemaGetter.forbiddenEncoding,
  }),
);
const edgeSchema = Schema.StructWithRest(
  Schema.Struct({
    id: idSchema,
    source: idSchema,
    target: idSchema,
    sourceHandle: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    targetHandle: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    data: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);

// Files and clipboard payloads must pass the same checks before reaching the editor.
export const scriptGraphSchema = Schema.Struct({
  nodes: nodeSchema
    .pipe(Schema.Array, Schema.mutable)
    .check(
      Schema.makeFilter(
        (nodes) =>
          new Set(nodes.map((node) => node.id)).size === nodes.length ||
          "Duplicate node IDs",
      ),
    ),
  edges: edgeSchema
    .pipe(Schema.Array, Schema.mutable)
    .check(
      Schema.makeFilter(
        (edges) =>
          new Set(edges.map((edge) => edge.id)).size === edges.length ||
          "Duplicate edge IDs",
      ),
    ),
});

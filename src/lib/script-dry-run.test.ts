import assert from "node:assert/strict";
import { Effect, Exit, Record as Rec, Schema } from "effect";
import type { PortType } from "@/components/script-editor/nodes/types";
import { effectTest } from "@/tests/effect-test.ts";
import { valueToJson } from "./protobuf";
import { InvalidMockInput, parseMockInputs } from "./script-dry-run";

effectTest(
  "mock inputs preserve text, numbers, booleans, and omitted defaults",
  () =>
    Effect.gen(function* () {
      const parsed = yield* parseMockInputs(
        [
          { id: "text", type: "string" },
          { id: "count", type: "number" },
          { id: "enabled", type: "boolean" },
          { id: "default", type: "number" },
        ],
        { text: "  123  ", count: "2.5", enabled: "false", default: " " },
      );
      assert.deepEqual(
        Rec.fromEntries(
          Rec.toEntries(parsed).map(([key, value]) => [
            key,
            valueToJson(value),
          ]),
        ),
        {
          text: "  123  ",
          count: 2.5,
          enabled: false,
        },
      );
    }),
);

effectTest("structured mocks round-trip nested values and nulls", () =>
  Effect.gen(function* () {
    const input = { nested: [1, null, { enabled: true }] };
    const parsed = yield* parseMockInputs([{ id: "value", type: "map" }], {
      value: '{"nested":[1,null,{"enabled":true}]}',
    });
    assert.deepEqual(valueToJson(parsed["value"]), input);
    const vector = yield* parseMockInputs([{ id: "value", type: "vector3" }], {
      value: '{"x":1,"y":2,"z":3}',
    });
    assert.deepEqual(valueToJson(vector["value"]), { x: 1, y: 2, z: 3 });
  }),
);

effectTest("invalid typed mocks identify the field that needs correction", () =>
  Effect.gen(function* () {
    const invalid: [PortType, string][] = [
      ["number", "true"],
      ["number", "1e999"],
      ["number", "no"],
      ["boolean", '"false"'],
      ["list", "{}"],
      ["set", "null"],
      ["collection", "1"],
      ["map", "[]"],
      ["map", "null"],
      ["vector3", '{"x":1,"y":2}'],
      ["vector3", '{"x":1,"y":2,"z":"3"}'],
      ["any", "{"],
    ];
    for (const [type, value] of invalid) {
      const exit = yield* Effect.exit(
        parseMockInputs([{ id: "value", type }], { value }),
      );
      assert.ok(
        Exit.isFailure(exit) &&
          exit.cause.reasons.some(
            (reason) =>
              reason._tag === "Fail" &&
              Schema.is(InvalidMockInput)(reason.error) &&
              reason.error.portId === "value",
          ),
        `${type} ${value}`,
      );
    }
  }),
);

effectTest("collection and any mocks retain arrays and explicit null", () =>
  Effect.gen(function* () {
    for (const type of ["list", "set", "collection"] as const) {
      const parsed = yield* parseMockInputs([{ id: "value", type }], {
        value: "[1,2]",
      });
      assert.deepEqual(valueToJson(parsed["value"]), [1, 2]);
    }
    const parsed = yield* parseMockInputs([{ id: "value", type: "any" }], {
      value: "null",
    });
    assert.equal(valueToJson(parsed["value"]), null);
  }),
);

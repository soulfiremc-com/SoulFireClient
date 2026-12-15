import { Effect, Schema } from "effect";
import assert from "node:assert/strict";
import { test } from "bun:test";
import {
  type inferParserType,
  createLoader,
  createSerializer,
  createStandardSchemaV1,
  parseAsJson,
  parseAsInteger,
  parseAsString,
} from "nuqs/server";
import { parseUrlSearch, stringifyUrlSearch } from "./router-search";
import { effectTest } from "@/tests/effect-test";

const parsers = {
  sort: parseAsJson(
    Schema.toStandardSchemaV1(
      Schema.Struct({
        id: Schema.Literals(["name", "id"]),
        desc: Schema.Boolean,
      }).pipe(Schema.Array, Schema.mutable),
      { parseOptions: { errors: "all" } },
    ),
  ),
  filters: parseAsJson(
    Schema.toStandardSchemaV1(
      Schema.Record(Schema.String, Schema.Unknown).pipe(
        Schema.Array,
        Schema.mutable,
      ),
      { parseOptions: { errors: "all" } },
    ),
  ),
  page: parseAsInteger,
  perPage: parseAsInteger,
};

const dataTableValidateSearch = createStandardSchemaV1(
  {
    sort: parseAsString,
    filters: parseAsString,
    page: parseAsInteger,
    perPage: parseAsInteger,
  },
  { partialOutput: true },
);
/** Validates search params like the router. A standard schema may answer with a Promise. */
const validate = <Result>(
  schema: {
    readonly "~standard": {
      readonly validate: (value: unknown) => Result | Promise<Result>;
    };
  },
  search: unknown,
) =>
  Effect.promise(() => Promise.resolve(schema["~standard"].validate(search)));

const simpleSearchValidateSearch = createStandardSchemaV1(
  { search: parseAsString },
  { partialOutput: true },
);

effectTest(
  "nuqs table state survives router parsing, validation and link serialization",
  () =>
    Effect.gen(function* () {
      const expected: inferParserType<typeof parsers> = {
        sort: [
          { id: "name", desc: true },
          { id: "id", desc: false },
        ],
        filters: [
          {
            id: "name",
            value: "日本語 +[a,b]&text",
            variant: "text" as const,
            operator: "iLike" as const,
            filterId: "name-filter",
          },
        ],
        page: 2,
        perPage: 25,
      };
      const url = createSerializer(parsers)(expected);
      const parsed = parseUrlSearch(url);
      assert.equal(typeof parsed["sort"], "string");
      assert.equal(typeof parsed["filters"], "string");
      const validated = yield* validate(dataTableValidateSearch, parsed);
      assert.ok("value" in validated);
      const linked = stringifyUrlSearch(validated.value);
      assert.deepEqual(createLoader(parsers)(linked), expected);
      const restored = yield* validate(
        dataTableValidateSearch,
        parseUrlSearch(linked),
      );
      assert.deepEqual(restored, validated);
    }),
);

effectTest(
  "JSON-looking search text stays literal through nuqs and router round trips",
  () =>
    Effect.gen(function* () {
      const text = { search: parseAsString };
      for (const search of [
        "[10,20]",
        '{"value":"日本語"}',
        '"quoted"',
        "true",
        "123",
        "00123",
      ]) {
        const parsed = parseUrlSearch(createSerializer(text)({ search }));
        const validated = yield* validate(simpleSearchValidateSearch, parsed);
        assert.ok("value" in validated);
        assert.deepEqual(
          createLoader(text)(stringifyUrlSearch(validated.value)),
          {
            search,
          },
        );
      }
    }),
);

effectTest(
  "partial pagination and default removals remain independent of table JSON",
  () =>
    Effect.gen(function* () {
      const url = createSerializer(parsers)({
        page: 3,
        perPage: 50,
        sort: null,
      });
      const validated = yield* validate(
        dataTableValidateSearch,
        parseUrlSearch(url),
      );
      assert.ok("value" in validated);
      assert.deepEqual(validated.value, { page: 3, perPage: 50 });
      assert.deepEqual(
        createLoader(parsers)(stringifyUrlSearch(validated.value)),
        {
          page: 3,
          perPage: 50,
          sort: null,
          filters: null,
        },
      );
    }),
);

test("invalid table payloads are rejected by their per-key parsers", () => {
  const url = stringifyUrlSearch({
    sort: '[{"id":"unknown","desc":true}]',
    filters: "not-json",
  });
  assert.deepEqual(createLoader(parsers)(url), {
    sort: null,
    filters: null,
    page: null,
    perPage: null,
  });
});

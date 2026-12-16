import assert from "node:assert/strict";
import { test } from "node:test";
import { Option } from "effect";
import { encodeJson, parseJson, stringifyJson } from "./json";

test("parsing returns None for text that is not JSON", () => {
  assert.deepEqual(parseJson('{"a":[1,null]}'), Option.some({ a: [1, null] }));
  for (const text of ["", "{", "undefined", "null trailing"]) {
    assert.ok(Option.isNone(parseJson(text)));
  }
});

test("values that JSON cannot represent fail instead of becoming undefined", () => {
  assert.equal(stringifyJson(["a", 1, null]), '["a",1,null]');
  assert.equal(stringifyJson({ a: 1 }, { indent: true }), '{\n  "a": 1\n}');
  assert.ok(Option.isNone(encodeJson(undefined)));
  assert.ok(Option.isNone(encodeJson(1n)));
  const cycle: unknown[] = [];
  cycle.push(cycle);
  assert.ok(Option.isNone(encodeJson(cycle)));
  assert.equal(stringifyJson(cycle), "[Unserializable value]");
});

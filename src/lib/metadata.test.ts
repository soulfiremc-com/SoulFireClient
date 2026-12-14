import assert from "node:assert/strict";
import { test } from "node:test";
import { create, type JsonValue } from "@bufbuild/protobuf";
import { SettingsNamespaceSchema } from "@/generated/soulfire/common_pb";
import { jsonToValue } from "@/lib/protobuf.ts";
import { effectTest } from "@/tests/effect-test";
import { metadataEntriesFromProto, updateMetadataEntry } from "./metadata.ts";

import { Effect, Exit, Record as Rec } from "effect";

function serverMetadata(entries: Record<string, Record<string, JsonValue>>) {
  return Rec.toEntries(entries).map(([namespace, values]) =>
    create(SettingsNamespaceSchema, {
      namespace,
      entries: Rec.toEntries(values).map(([key, value]) => ({
        key,
        value: jsonToValue(value),
      })),
    }),
  );
}

test("metadata reloads keep row ids for entries that still exist", () => {
  const first = metadataEntriesFromProto(
    serverMetadata({ bot: { level: 1, name: "a" } }),
  );
  assert.deepEqual(
    first.map(({ namespace, key, value }) => [namespace, key, value]),
    [
      ["bot", "level", "1"],
      ["bot", "name", '"a"'],
    ],
  );
  assert.notEqual(first[0]?.id, first[1]?.id);

  const reloaded = metadataEntriesFromProto(
    serverMetadata({ bot: { name: "b", extra: true } }),
    first,
  );
  assert.equal(reloaded[0]?.id, first[1]?.id);
  assert.equal(reloaded[0]?.value, '"b"');
  assert.ok(!first.some((entry) => entry.id === reloaded[1]?.id));
});

effectTest("failed metadata renames retain the original value", () =>
  Effect.gen(function* () {
    const stored = new Map([["old/value", 42]]);
    const exit = yield* Effect.exit(
      updateMetadataEntry(
        {
          oldNamespace: "old",
          oldKey: "value",
          namespace: "new",
          key: "value",
          value: 43,
        },
        {
          setEntry: () => Effect.fail("Write failed"),
          deleteEntry: ({ namespace, key }) =>
            Effect.sync(() => stored.delete(`${namespace}/${key}`)),
        },
      ),
    );
    assert.ok(Exit.isFailure(exit));
    assert.deepEqual([...stored], [["old/value", 42]]);
  }),
);

effectTest(
  "metadata renames write the replacement before removing the original",
  () =>
    Effect.gen(function* () {
      const stored = new Map<string, unknown>([["old/value", 42]]);
      const actions = {
        setEntry: ({
          namespace,
          key,
          value,
        }: {
          namespace: string;
          key: string;
          value: unknown;
        }) =>
          Effect.sync(() => {
            stored.set(`${namespace}/${key}`, value);
          }),
        deleteEntry: ({ namespace, key }: { namespace: string; key: string }) =>
          Effect.sync(() => {
            assert.equal(stored.get("new/value"), null);
            stored.delete(`${namespace}/${key}`);
          }),
      };
      yield* updateMetadataEntry(
        {
          oldNamespace: "old",
          oldKey: "value",
          namespace: "new",
          key: "value",
          value: null,
        },
        actions,
      );
      assert.deepEqual([...stored], [["new/value", null]]);
      yield* updateMetadataEntry(
        {
          oldNamespace: "new",
          oldKey: "value",
          namespace: "new",
          key: "value",
          value: 0,
        },
        actions,
      );
      assert.deepEqual([...stored], [["new/value", 0]]);
    }),
);

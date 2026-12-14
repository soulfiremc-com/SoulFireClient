import type { JsonValue } from "@bufbuild/protobuf";
import { Effect } from "effect";
import type { SettingsNamespace } from "@/generated/soulfire/common_pb";
import { valueToJson } from "@/lib/protobuf.ts";
import { stringifyJson } from "@/lib/json.ts";

export const metadataNamespacePattern = /^[a-z0-9_.-]+$/u;
export const metadataKeyPattern = /^[a-z0-9_./-]+$/u;

export interface MetadataIdentifier {
  namespace: string;
  key: string;
}
export type MetadataValue = MetadataIdentifier & { value: JsonValue };

/** One metadata entry as the editor shows it. The value is JSON text. */
export interface MetadataEntry extends MetadataIdentifier {
  id: string;
  value: string;
}

let nextMetadataEntryId = 0;

export function createMetadataEntryId(): string {
  nextMetadataEntryId += 1;
  return `metadata-entry-${nextMetadataEntryId}`;
}

function identity(entry: MetadataIdentifier) {
  return `${entry.namespace}\u0000${entry.key}`;
}

/**
 * Converts server metadata to editor entries. Entries that already exist in
 * `previous` keep their id, so a reload does not remount the rows.
 */
export function metadataEntriesFromProto(
  metadata: SettingsNamespace[],
  previous: readonly MetadataEntry[] = [],
): MetadataEntry[] {
  const previousIds = new Map(
    previous.map((entry) => [identity(entry), entry.id]),
  );
  return metadata.flatMap((namespace) =>
    namespace.entries.map((entry) => {
      const id = identity({ namespace: namespace.namespace, key: entry.key });
      return {
        id: previousIds.get(id) ?? createMetadataEntryId(),
        namespace: namespace.namespace,
        key: entry.key,
        value: stringifyJson(valueToJson(entry.value)),
      };
    }),
  );
}

/**
 * Saves an edited entry. A rename writes the new entry before it removes the
 * old one, so a failed write keeps the original value.
 */
export const updateMetadataEntry = Effect.fn("updateMetadataEntry")(function* <
  E,
  R,
>(
  entry: MetadataValue & { oldNamespace: string; oldKey: string },
  actions: {
    setEntry: (entry: MetadataValue) => Effect.Effect<unknown, E, R>;
    deleteEntry: (entry: MetadataIdentifier) => Effect.Effect<unknown, E, R>;
  },
) {
  yield* actions.setEntry({
    namespace: entry.namespace,
    key: entry.key,
    value: entry.value,
  });
  if (entry.oldNamespace !== entry.namespace || entry.oldKey !== entry.key) {
    yield* actions.deleteEntry({
      namespace: entry.oldNamespace,
      key: entry.oldKey,
    });
  }
});

import type { ConnectError } from "@connectrpc/connect";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { toast } from "sonner";
import type { SettingsNamespace } from "@/generated/soulfire/common_pb";
import { InstanceService } from "@/generated/soulfire/instance_pb";
import {
  appRuntime,
  ServerTransport,
  type ServerTransportError,
} from "@/lib/atom-runtime.ts";
import { toastError } from "@/lib/error-toast.ts";
import i18n from "@/lib/i18n";
import { DemoReadOnlyError } from "@/lib/instance-mutations.ts";
import {
  type MetadataEntry,
  type MetadataIdentifier,
  type MetadataValue,
  metadataEntriesFromProto,
} from "@/lib/metadata.ts";
import { makeOperationScope } from "@/lib/operation-scope.ts";
import { jsonToValue } from "@/lib/protobuf.ts";
import { createRpcClient } from "@/lib/rpc";

export type MetadataError =
  | ConnectError
  | DemoReadOnlyError
  | ServerTransportError;

/** Server calls for one metadata store, such as a project or an account. */
export interface MetadataAdapter {
  /** Identifies the store. Writes to one store run in order. */
  readonly storeKey: string;
  readonly load: Effect.Effect<
    SettingsNamespace[],
    MetadataError,
    ServerTransport
  >;
  readonly set: (
    entry: MetadataValue,
  ) => Effect.Effect<unknown, MetadataError, ServerTransport>;
  readonly delete: (
    entry: MetadataIdentifier,
  ) => Effect.Effect<unknown, MetadataError, ServerTransport>;
}

/** Writes to one metadata store, keyed by `MetadataAdapter.storeKey`. */
export const metadataScope = makeOperationScope();

const instanceClient = Effect.gen(function* () {
  const transport = yield* (yield* ServerTransport).current;
  if (transport === null) return yield* DemoReadOnlyError.make({});
  return createRpcClient(InstanceService, transport);
});

export const instanceMetadataAdapter = (
  instanceId: string,
): MetadataAdapter => ({
  storeKey: `instance-metadata-${instanceId}`,
  load: instanceClient.pipe(
    Effect.flatMap((client) => client.getInstanceMetadata({ instanceId })),
    Effect.map((response) => response.metadata),
  ),
  set: (entry) =>
    instanceClient.pipe(
      Effect.flatMap((client) =>
        client.setInstanceMetadataEntry({
          instanceId,
          ...entry,
          value: jsonToValue(entry.value),
        }),
      ),
    ),
  delete: (entry) =>
    instanceClient.pipe(
      Effect.flatMap((client) =>
        client.deleteInstanceMetadataEntry({ instanceId, ...entry }),
      ),
    ),
});

export const accountMetadataAdapter = (
  instanceId: string,
  accountId: string,
): MetadataAdapter => ({
  storeKey: `account-metadata-${instanceId}-${accountId}`,
  load: instanceClient.pipe(
    Effect.flatMap((client) =>
      client.getAccountMetadata({ instanceId, accountId }),
    ),
    Effect.map((response) => response.metadata),
  ),
  set: (entry) =>
    instanceClient.pipe(
      Effect.flatMap((client) =>
        client.setAccountMetadataEntry({
          instanceId,
          accountId,
          ...entry,
          value: jsonToValue(entry.value),
        }),
      ),
    ),
  delete: (entry) =>
    instanceClient.pipe(
      Effect.flatMap((client) =>
        client.deleteAccountMetadataEntry({ instanceId, accountId, ...entry }),
      ),
    ),
});

export interface MetadataLoad {
  readonly load: MetadataAdapter["load"];
  /** The entries shown now. Entries that stay keep their row ids. */
  readonly previous: readonly MetadataEntry[] | undefined;
}

/**
 * Loads the entries of one store. The editor's query runs it as its query
 * function. A new load replaces a running one.
 */
export const metadataLoadAtom = Atom.family((_storeKey: string) =>
  appRuntime.fn(({ load, previous }: MetadataLoad) =>
    load.pipe(
      Effect.map((metadata) => metadataEntriesFromProto(metadata, previous)),
    ),
  ),
);

export type MetadataChangeKind = "add" | "update" | "delete";

export interface MetadataChange {
  readonly kind: MetadataChangeKind;
  readonly run: Effect.Effect<unknown, MetadataError, ServerTransport>;
  readonly queryClient: QueryClient;
  /** The editor's entries query, which reloads after the change. */
  readonly entriesKey: QueryKey;
}

/**
 * Saves one change to a store. Changes to a store run in order, and the
 * entries reload after each one, which also undoes a change the server
 * rejected. The atoms stay alive, so a change finishes after the editor
 * closes.
 */
export const metadataChangeAtom = Atom.family((storeKey: string) =>
  appRuntime
    .fn(
      Effect.fn("changeMetadata")(function* ({
        kind,
        run,
        queryClient,
        entriesKey,
      }: MetadataChange) {
        yield* run.pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              if (kind === "add")
                toast.success(i18n.t("instance:metadataEditor.addSuccess"));
              if (kind === "delete")
                toast.success(i18n.t("instance:metadataEditor.deleteSuccess"));
            }),
          ),
          Effect.tapError((error) =>
            Effect.sync(() => {
              toastError(i18n.t(`instance:metadataEditor.${kind}Error`), error);
            }),
          ),
          Effect.ensuring(
            Effect.promise(() =>
              queryClient.invalidateQueries({ queryKey: entriesKey }),
            ),
          ),
          metadataScope.run(storeKey),
        );
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

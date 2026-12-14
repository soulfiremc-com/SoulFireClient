import type { QueryClient } from "@tanstack/react-query";
import { Console, Effect } from "effect";
import { saveAs } from "file-saver";
import { Atom } from "effect/reactivity";
import { toast } from "sonner";
import { ProxyProto_Type } from "@/generated/soulfire/common_pb";
import { proxyBatchType } from "@/lib/analytics-events.ts";
import { appRuntime, ServerTransport } from "@/lib/atom-runtime.ts";
import { reportDemoWrite, withMutationToast } from "@/lib/atom-toast.ts";
import { desktop, isDesktopApp } from "@/lib/desktop.ts";
import { externalCall } from "@/lib/external-call.ts";
import { createTextBlob } from "@/lib/download.ts";
import { toastError } from "@/lib/error-toast.ts";
import i18n from "@/lib/i18n";
import {
  addInstanceProxiesBatch,
  DemoReadOnlyError,
  removeInstanceProxyEntries,
} from "@/lib/instance-mutations.ts";
import { instanceProxiesScope } from "@/lib/operation-scope.ts";
import { captureEvent } from "@/lib/posthog.ts";
import { newProviderProxies } from "@/lib/proxy-providers.ts";
import { queryKeys } from "@/lib/query-keys.ts";
import {
  getEnumKeyByValue,
  type InstanceInfoQueryData,
  type ProfileProxy,
} from "@/lib/types.ts";

const currentTransport = Effect.gen(function* () {
  return yield* (yield* ServerTransport).current;
});

/**
 * Runs a proxy list change in the instance's proxy queue and refreshes the
 * instance before the next change starts, like a mutation scope.
 */
const inProxyQueue =
  (instanceId: string, queryClient: QueryClient) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.ensuring(
        Effect.promise(() =>
          queryClient.invalidateQueries({
            queryKey: queryKeys.instanceInfo(instanceId),
          }),
        ),
      ),
      instanceProxiesScope.run(instanceId),
    );

const addProxies = (
  queryClient: QueryClient,
  instanceId: string,
  proxies: ProfileProxy[],
) =>
  Effect.gen(function* () {
    const transport = yield* currentTransport;
    yield* addInstanceProxiesBatch(
      proxies,
      { id: instanceId },
      transport,
      queryClient,
      queryKeys.instanceInfo(instanceId),
    );
  }).pipe(inProxyQueue(instanceId, queryClient), reportDemoWrite);

const removeProxies = (
  queryClient: QueryClient,
  instanceId: string,
  proxies: ProfileProxy[],
) =>
  Effect.gen(function* () {
    const transport = yield* currentTransport;
    yield* removeInstanceProxyEntries(
      proxies,
      { id: instanceId },
      transport,
      queryClient,
      queryKeys.instanceInfo(instanceId),
    );
  }).pipe(inProxyQueue(instanceId, queryClient));

export type ProxyImport = {
  readonly queryClient: QueryClient;
  /** Called with the saved proxies, so the page can offer to check them. */
  readonly onImported: (additions: ProfileProxy[]) => void;
} & (
  | {
      readonly source: "provider";
      readonly providerId: string;
      readonly proxies: ProfileProxy[];
    }
  | {
      readonly source: "manual";
      readonly additions: ProfileProxy[];
      readonly skippedLines: number;
      readonly duplicates: number;
      /** The import format for analytics, such as `socks5`. */
      readonly proxyType: string;
    }
);

/** Adds the proxies of a provider or a reviewed import to the project. */
export const importProxiesAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("importProxies")(function* (arg: ProxyImport) {
        const { queryClient, onImported } = arg;
        if (arg.source === "manual") {
          const { additions, skippedLines, duplicates } = arg;
          yield* addProxies(queryClient, instanceId, additions);
          yield* Effect.sync(() => {
            captureEvent("proxies_imported", {
              source: "manual",
              partner_id: null,
              proxy_type: arg.proxyType,
              proxy_count: additions.length,
              skipped_count: skippedLines,
              duplicate_count: duplicates,
            });
            onImported(additions);
            const notes = [
              skippedLines > 0
                ? i18n.t("instance:proxy.listImportToast.skipped", {
                    count: skippedLines,
                  })
                : null,
              duplicates > 0
                ? i18n.t("instance:proxy.listImportToast.duplicates", {
                    count: duplicates,
                  })
                : null,
            ].filter((note) => note !== null);
            toast.success(
              i18n.t("instance:proxy.listImportToast.success", {
                count: additions.length,
              }),
              notes.length > 0 ? { description: notes.join(" ") } : undefined,
            );
          });
          return;
        }

        const { proxies, providerId } = arg;
        // The provider dialog explains the demo itself.
        yield* currentTransport.pipe(
          Effect.filterOrFail(
            (transport) => transport !== null,
            () => DemoReadOnlyError.make({}),
          ),
        );
        const additions = newProviderProxies(
          proxies,
          queryClient.getQueryData<InstanceInfoQueryData>(
            queryKeys.instanceInfo(instanceId),
          )?.profile.proxies ?? [],
        );
        if (additions.length === 0) {
          yield* Effect.sync(() => {
            toast.info(i18n.t("instance:providers.alreadyImported"));
          });
          return;
        }
        yield* addProxies(queryClient, instanceId, additions);
        yield* Effect.sync(() => {
          captureEvent("proxies_imported", {
            source: "provider",
            partner_id: providerId,
            proxy_type: proxyBatchType(
              additions.map((proxy) =>
                getEnumKeyByValue(ProxyProto_Type, proxy.type),
              ),
            ),
            proxy_count: additions.length,
            skipped_count: 0,
            duplicate_count: proxies.length - additions.length,
          });
          onImported(additions);
          toast.success(
            i18n.t("instance:proxy.listImportToast.success", {
              count: additions.length,
            }),
          );
        });
      }),
      { concurrent: true },
    )
    // A write finishes even when its component unmounts.
    .pipe(Atom.keepAlive),
);

interface ProxyRemoval {
  readonly queryClient: QueryClient;
  readonly proxies: ProfileProxy[];
}

/** Removes the selected proxies from the proxy table. */
export const removeProxiesAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("removeProxies")(function* ({
        queryClient,
        proxies,
      }: ProxyRemoval) {
        // The loading toast shows while the removal waits in the queue.
        yield* removeProxies(queryClient, instanceId, proxies).pipe(
          withMutationToast({
            loading: () => i18n.t("instance:proxy.removeToast.loading"),
            success: () =>
              i18n.t("instance:proxy.removeToast.success", {
                count: proxies.length,
              }),
            error: () => i18n.t("instance:proxy.removeToast.error"),
          }),
        );
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

/** Removes the proxies that failed a proxy check. */
export const removeFailedProxiesAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("removeFailedProxies")(function* ({
        queryClient,
        proxies,
      }: ProxyRemoval) {
        yield* removeProxies(queryClient, instanceId, proxies).pipe(
          reportDemoWrite,
        );
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

/** Removes one proxy from its context menu. */
export const removeProxyAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("removeProxy")(function* ({
        queryClient,
        proxy,
      }: {
        readonly queryClient: QueryClient;
        readonly proxy: ProfileProxy;
      }) {
        yield* Effect.gen(function* () {
          const transport = yield* currentTransport;
          yield* removeInstanceProxyEntries(
            [proxy],
            { id: instanceId },
            transport,
            queryClient,
            queryKeys.instanceInfo(instanceId),
          );
        }).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              toast.success(
                i18n.t("instance:proxy.removeToast.success", { count: 1 }),
              );
            }),
          ),
          Effect.tapError((error) =>
            Effect.sync(() => {
              toastError(i18n.t("instance:proxy.removeToast.error"), error);
            }),
          ),
          inProxyQueue(instanceId, queryClient),
          reportDemoWrite,
        );
      }),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

/**
 * Saves exported proxies as a text file. The desktop app asks where to save
 * it. A failed desktop save is logged.
 */
export const exportProxyFileAtom = appRuntime
  .fn(
    Effect.fn("exportProxyFile")(function* ({
      content,
      filename,
    }: {
      readonly content: string;
      readonly filename: string;
    }) {
      if (!isDesktopApp()) {
        yield* Effect.sync(() => {
          saveAs(createTextBlob(content), filename);
        });
        return;
      }
      yield* Effect.gen(function* () {
        const selected = yield* externalCall(() =>
          desktop.dialog.save({
            title: filename,
            filters: [{ name: i18n.t("common:textFile"), extensions: ["txt"] }],
          }),
        );
        // The desktop app adds a missing .txt extension itself.
        if (selected)
          yield* externalCall(() =>
            desktop.fs.writeTextFile(selected, content),
          );
      }).pipe(Effect.catch(Console.error));
    }),
    { concurrent: true },
  )
  .pipe(Atom.keepAlive);

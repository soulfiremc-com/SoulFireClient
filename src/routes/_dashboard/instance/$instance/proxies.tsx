import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { ColumnDef, ReactTable } from "@tanstack/react-table";
import { saveAs } from "file-saver";
import {
  ArrowLeftIcon,
  CircleQuestionMarkIcon,
  ClipboardCopyIcon,
  Dice4Icon,
  Dice5Icon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  GlobeIcon,
  PlusIcon,
  ShoppingCartIcon,
  TextIcon,
  TrashIcon,
  Wand2Icon,
} from "lucide-react";
import { use, useCallback, useMemo, useState } from "react";
import { ConfirmDialog } from "@/components/dialog/confirm-dialog.tsx";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { ContextMenuPortal } from "@/components/context-menu-portal.tsx";
import { DataTable } from "@/components/data-table/data-table.tsx";
import {
  DataTableActionBar,
  DataTableActionBarAction,
  DataTableActionBarSelection,
} from "@/components/data-table/data-table-action-bar.tsx";
import { DataTableColumnHeader } from "@/components/data-table/data-table-column-header.tsx";
import {
  SelectAllHeader,
  SelectRowHeader,
} from "@/components/data-table/data-table-selects.tsx";
import { DataTableSkeleton } from "@/components/data-table/data-table-skeleton.tsx";
import { DataTableSortList } from "@/components/data-table/data-table-sort-list.tsx";
import { DataTableToolbar } from "@/components/data-table/data-table-toolbar.tsx";
import ImportDialog from "@/components/dialog/import-dialog.tsx";
import { ProxyImportReview } from "@/components/dialog/proxy-import-review";
import ProxyProvidersDialog from "@/components/dialog/proxy-providers-dialog.tsx";
import InstancePageLayout from "@/components/nav/instance/instance-page-layout.tsx";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import { ProxyAddress } from "@/components/ProxyAddress.tsx";
import {
  InstanceSettingFieldByKey,
  InstanceSettingsPageComponent,
} from "@/components/settings-page.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Checkbox } from "@/components/ui/checkbox.tsx";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { ProxyProto_Type } from "@/generated/soulfire/common_pb";
import { useContextMenu } from "@/hooks/use-context-menu.ts";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard.ts";
import { useDataTable } from "@/hooks/use-data-table.ts";
import type { dataTableFeatures } from "@/lib/data-table-features";
import { desktop, isDesktopApp } from "@/lib/desktop.ts";
import { createTextBlob } from "@/lib/download.ts";
import i18n from "@/lib/i18n.ts";
import { guidedTableValidateSearch } from "@/lib/parsers.ts";
import { PAGE_HIDDEN_SETTINGS } from "@/lib/settings-discovery.ts";
import { useProxyCheck } from "@/hooks/use-proxy-check";
import { stripAddressPrefix } from "@/lib/proxy-address.ts";
import { newProviderProxies } from "@/lib/proxy-providers.ts";
import { getProxyRows, type ProxyTableRow } from "@/lib/proxy-selection.ts";
import { formatProxyAsFlat, formatProxyAsURI } from "@/lib/proxy-format.ts";
import { routeChrome } from "@/lib/route-title.ts";
import {
  getEnumEntries,
  getEnumKeyByValue,
  type InstanceInfoQueryData,
  mapUnionToValue,
  type ProfileProxy,
} from "@/lib/types.ts";
import { StatTile, StatTileGrid } from "@/components/stat-tile.tsx";
import { formatNumber } from "@/lib/format.ts";
import {
  addInstanceProxiesBatch,
  removeInstanceProxyEntries,
  updateInstanceConfigEntry,
} from "@/lib/instance-mutations.ts";
import { runAsync } from "@/lib/utils.tsx";
import { proxyBatchType } from "@/lib/analytics-events.ts";
import { captureEvent } from "@/lib/posthog.ts";
import { toastError, toastMutation } from "@/lib/error-toast.ts";
import { requireField } from "@/lib/require-field";

const PROXY_CHECK_SETTING_KEYS = [
  "proxy-check-address",
  "proxy-check-concurrency",
  "proxy-check-timeout",
] as const;

function ProxyCheckDialog({
  open,
  onOpenChange,
  onConfirm,
  count,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (removeFailed: boolean) => void;
  count: number;
}) {
  const { t } = useTranslation("instance");
  const [removeFailed, setRemoveFailed] = useState(true);
  const queryClient = useQueryClient();
  const { instanceInfoQueryOptions } = Route.useRouteContext();
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const profile = instanceInfo.profile;
  const transport = use(TransportContext);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("proxy.checkDialog.title")}</DialogTitle>
          <DialogDescription>
            {t("proxy.checkDialog.description", { count })}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {PROXY_CHECK_SETTING_KEYS.map((key) => (
            <InstanceSettingFieldByKey
              key={key}
              namespace="proxy"
              settingKey={key}
              invalidateQuery={async () => {
                await queryClient.invalidateQueries({
                  queryKey: instanceInfoQueryOptions.queryKey,
                });
              }}
              updateConfigEntry={async (namespace, settingKey, value) => {
                await updateInstanceConfigEntry(
                  namespace,
                  settingKey,
                  value,
                  instanceInfo,
                  transport,
                  queryClient,
                  instanceInfoQueryOptions.queryKey,
                );
              }}
              config={profile}
            />
          ))}
          <Field orientation="horizontal">
            <Checkbox
              id="proxy-check-remove-failed"
              checked={removeFailed}
              onCheckedChange={(checked) => {
                setRemoveFailed(checked);
              }}
            />
            <FieldContent>
              <FieldLabel htmlFor="proxy-check-remove-failed">
                {t("proxy.checkDialog.removeFailed")}
              </FieldLabel>
              <FieldDescription>
                {t("proxy.checkDialog.removeFailedHelp")}
              </FieldDescription>
            </FieldContent>
          </Field>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {t("common:cancel")}
          </Button>
          <Button
            onClick={() => {
              onConfirm(removeFailed);
            }}
          >
            {t("proxy.checkDialog.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const Route = createFileRoute("/_dashboard/instance/$instance/proxies")({
  validateSearch: guidedTableValidateSearch,
  beforeLoad: ({ context }) =>
    routeChrome({
      getTitle: () => i18n.t("common:pageName.proxySettings"),
      getIcon: () => {
        const instanceInfo =
          context.queryClient.getQueryData<InstanceInfoQueryData>(
            context.instanceInfoQueryOptions.queryKey,
          );
        const proxyPage = instanceInfo?.instanceSettings.find(
          (page) => page.id === "proxy",
        );

        return {
          kind: "dynamic",
          name: proxyPage?.iconId ?? "waypoints",
        };
      },
    }),
  component: ProxySettings,
});

const UIProxyType = {
  HTTP: 0,
  SOCKS4: 1,
  SOCKS5: 2,
  URI: 3,
} as const;

type ProxyTypeSelection = (typeof UIProxyType)[keyof typeof UIProxyType];

type SimpleProxyType =
  | typeof UIProxyType.HTTP
  | typeof UIProxyType.SOCKS4
  | typeof UIProxyType.SOCKS5;

function uiProxyTypeToProto(type: SimpleProxyType): ProxyProto_Type {
  switch (type) {
    case UIProxyType.HTTP: {
      return ProxyProto_Type.HTTP;
    }
    case UIProxyType.SOCKS4: {
      return ProxyProto_Type.SOCKS4;
    }
    case UIProxyType.SOCKS5: {
      return ProxyProto_Type.SOCKS5;
    }
    default: {
      return type satisfies never;
    }
  }
}

function saveProxyFile(content: string, filename: string) {
  if (isDesktopApp()) {
    runAsync(async () => {
      const selected = await desktop.dialog.save({
        title: filename,
        filters: [
          {
            name: i18n.t("common:textFile"),
            extensions: ["txt"],
          },
        ],
      });

      // The desktop app adds a missing .txt extension itself.
      if (selected) {
        await desktop.fs.writeTextFile(selected, content);
      }
    });
  } else {
    saveAs(createTextBlob(content), filename);
  }
}

const proxyTypeToIcon = (type: keyof typeof ProxyProto_Type) =>
  mapUnionToValue(type, (key) => {
    switch (key) {
      case "HTTP": {
        return GlobeIcon;
      }
      case "SOCKS4": {
        return Dice4Icon;
      }
      case "SOCKS5": {
        return Dice5Icon;
      }
      default: {
        return key satisfies never;
      }
    }
  });

const columns: ColumnDef<typeof dataTableFeatures, ProxyTableRow>[] = [
  {
    id: "select",
    header: SelectAllHeader,
    cell: SelectRowHeader,
    size: 32,
    enableSorting: false,
    enableHiding: false,
  },
  {
    id: "type",
    accessorFn: (row) => getEnumKeyByValue(ProxyProto_Type, row.type),
    header: ({ column }) => (
      <DataTableColumnHeader
        column={column}
        label={i18n.t("instance:proxy.table.type")}
      />
    ),
    cell: ({ cell }) => {
      // A newer server can send a proxy type that this client does not know.
      const type = cell.getValue<keyof typeof ProxyProto_Type | undefined>();
      const Icon =
        type === undefined ? CircleQuestionMarkIcon : proxyTypeToIcon(type);

      return (
        <Badge variant="outline" className="capitalize">
          <Icon />
          {type ?? i18n.t("instance:proxy.table.unknownType")}
        </Badge>
      );
    },
    meta: {
      get label() {
        return i18n.t("instance:proxy.table.type");
      },
      variant: "multiSelect",
      options: getEnumEntries(ProxyProto_Type).map((type) => ({
        label: type.key,
        value: type.key,
        icon: proxyTypeToIcon(type.key),
      })),
    },
    filterFn: "arrHas",
    enableColumnFilter: true,
  },
  {
    id: "address",
    accessorFn: (row) => stripAddressPrefix(row.address),
    header: ({ column }) => (
      <DataTableColumnHeader
        column={column}
        label={i18n.t("instance:proxy.table.address")}
      />
    ),
    cell: ({ row }) => <ProxyAddress address={row.original.address} />,
    meta: {
      get label() {
        return i18n.t("instance:proxy.table.address");
      },
      primary: true,
      get placeholder() {
        return i18n.t("instance:proxy.table.searchAddresses");
      },
      variant: "text",
      icon: TextIcon,
    },
    enableColumnFilter: true,
  },
  {
    id: "username",
    accessorKey: "username",
    header: ({ column }) => (
      <DataTableColumnHeader
        column={column}
        label={i18n.t("instance:proxy.table.username")}
      />
    ),
    meta: {
      get label() {
        return i18n.t("instance:proxy.table.username");
      },
      get placeholder() {
        return i18n.t("instance:proxy.table.searchUsernames");
      },
      variant: "text",
      icon: TextIcon,
    },
    enableColumnFilter: true,
  },
  {
    id: "password",
    accessorKey: "password",
    header: ({ column }) => (
      <DataTableColumnHeader
        column={column}
        label={i18n.t("instance:proxy.table.password")}
      />
    ),
    cell: ({ row }) => <ProxyPassword password={row.original.password} />,
    meta: {
      get label() {
        return i18n.t("instance:proxy.table.password");
      },
    },
    // Filters are kept in the URL, so a password filter would leak into
    // browser history and shared links.
    enableColumnFilter: false,
  },
];

function ProxyPassword({ password }: { password?: string | undefined }) {
  const { t } = useTranslation("instance");
  const [visible, setVisible] = useState(false);

  if (!password) return null;

  return (
    <span className="flex items-center gap-1">
      <span className="font-mono">{visible ? password : "•".repeat(8)}</span>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t(visible ? "proxy.hidePassword" : "proxy.showPassword")}
        aria-pressed={visible}
        onClick={(event) => {
          event.stopPropagation();
          setVisible((current) => !current);
        }}
      >
        {visible ? <EyeOffIcon /> : <EyeIcon />}
      </Button>
    </span>
  );
}

function GetProxiesButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation("instance");

  return (
    <Button variant="outline" size="sm" onClick={onClick}>
      <ShoppingCartIcon />
      {t("proxy.getProxies")}
    </Button>
  );
}

type CheckProxies = ReturnType<typeof useProxyCheck>;
type RemoveProxies = (proxies: ProfileProxy[]) => Promise<void>;

function AddButton({ checkProxies }: { checkProxies: CheckProxies }) {
  const { t } = useTranslation("instance");
  const queryClient = useQueryClient();
  const { instanceInfoQueryOptions } = Route.useRouteContext();
  const transport = use(TransportContext);
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const [proxyTypeSelected, setProxyTypeSelected] =
    useState<ProxyTypeSelection | null>(null);
  const [importedProxies, setImportedProxies] = useState<ProfileProxy[] | null>(
    null,
  );
  const [importDraft, setImportDraft] = useState<string | null>(null);
  const [checkDialogOpen, setCheckDialogOpen] = useState(false);
  const guide = Route.useSearch({ select: (search) => search.guide });
  const [providerDialogOpen, setProviderDialogOpen] = useState(
    guide === "providers",
  );
  // Batch add proxies mutation
  const { mutateAsync: addProxiesBatchMutation, isPending: isImporting } =
    useMutation({
      mutationKey: ["instance", "proxies", "add-batch", instanceInfo.id],
      scope: { id: `instance-proxies-${instanceInfo.id}` },
      mutationFn: async (proxies: ProfileProxy[]) => {
        await addInstanceProxiesBatch(
          proxies,
          instanceInfo,
          transport,
          queryClient,
          instanceInfoQueryOptions.queryKey,
        );
      },
      onSettled: async () => {
        await queryClient.invalidateQueries({
          queryKey: instanceInfoQueryOptions.queryKey,
        });
      },
    });
  const performProxyCheck = useCallback(
    (removeFailed: boolean) => {
      if (importedProxies === null) return;
      checkProxies(importedProxies, removeFailed);
      setImportedProxies(null);
    },
    [checkProxies, importedProxies],
  );

  return (
    <>
      {guide && (
        <Button
          variant="secondary"
          size="sm"
          nativeButton={false}
          render={
            <Link
              to="/instance/$instance"
              params={{ instance: instanceInfo.id }}
            />
          }
        >
          <ArrowLeftIcon data-icon="inline-start" />
          {t("setup.backToSetup")}
        </Button>
      )}
      <GetProxiesButton
        onClick={() => {
          setProviderDialogOpen(true);
        }}
      />
      <ProxyProvidersDialog
        open={providerDialogOpen}
        onOpenChange={setProviderDialogOpen}
        canImport={transport !== null}
        onImport={async (proxies, providerId) => {
          if (transport === null) throw new Error(t("common:demoReadOnly"));
          const current = queryClient.getQueryData<InstanceInfoQueryData>(
            instanceInfoQueryOptions.queryKey,
          );
          const additions = newProviderProxies(
            proxies,
            current?.profile.proxies ?? [],
          );
          if (additions.length === 0) {
            toast.info(t("providers.alreadyImported"));
            return;
          }
          await addProxiesBatchMutation(additions);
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
          setImportedProxies(additions);
          toast.success(
            t("proxy.listImportToast.success", { count: additions.length }),
          );
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={isImporting}
          render={<Button variant="outline" size="sm" />}
        >
          <PlusIcon />
          {t("proxy.addProxies")}
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t("proxy.import.proxyType")}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                setProxyTypeSelected(UIProxyType.HTTP);
              }}
            >
              {t("proxy.import.http")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                setProxyTypeSelected(UIProxyType.SOCKS4);
              }}
            >
              {t("proxy.import.socks4")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                setProxyTypeSelected(UIProxyType.SOCKS5);
              }}
            >
              {t("proxy.import.socks5")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                setProxyTypeSelected(UIProxyType.URI);
              }}
            >
              {t("proxy.import.uri")}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {proxyTypeSelected !== null && importDraft === null && (
        <ImportDialog
          title={t("proxy.import.dialog.title", {
            type: getEnumKeyByValue(UIProxyType, proxyTypeSelected),
          })}
          description={t("proxy.import.dialog.description")}
          closer={() => {
            setProxyTypeSelected(null);
          }}
          listener={setImportDraft}
          isPending={isImporting}
          filters={[
            {
              name: i18n.t("common:textFile"),
              mimeType: "text/plain",
              extensions: ["txt"],
            },
          ]}
          allowMultiple
          textInput={{
            defaultValue: "",
          }}
        />
      )}
      {proxyTypeSelected !== null && importDraft !== null && (
        <ProxyImportReview
          text={importDraft}
          type={
            proxyTypeSelected === UIProxyType.URI
              ? "uri"
              : uiProxyTypeToProto(proxyTypeSelected)
          }
          onBack={() => {
            setImportDraft(null);
          }}
          existingProxies={instanceInfo.profile.proxies}
          onImport={async (additions, skippedLines, duplicates) => {
            await addProxiesBatchMutation(additions);
            captureEvent("proxies_imported", {
              source: "manual",
              partner_id: null,
              proxy_type: getEnumKeyByValue(
                UIProxyType,
                proxyTypeSelected,
              ).toLowerCase(),
              proxy_count: additions.length,
              skipped_count: skippedLines,
              duplicate_count: duplicates,
            });
            setImportedProxies(additions);
            setImportDraft(null);
            setProxyTypeSelected(null);
            const notes = [
              skippedLines > 0
                ? t("proxy.listImportToast.skipped", { count: skippedLines })
                : null,
              duplicates > 0
                ? t("proxy.listImportToast.duplicates", { count: duplicates })
                : null,
            ].filter((note) => note !== null);
            toast.success(
              t("proxy.listImportToast.success", { count: additions.length }),
              notes.length > 0 ? { description: notes.join(" ") } : undefined,
            );
          }}
        />
      )}

      <Dialog
        open={importedProxies !== null && !checkDialogOpen}
        onOpenChange={(open) => {
          if (!open) setImportedProxies(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("proxy.postImportCheckDialog.title")}</DialogTitle>
            <DialogDescription>
              {t("proxy.postImportCheckDialog.description", {
                count: importedProxies?.length ?? 0,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setImportedProxies(null);
              }}
            >
              {t("proxy.postImportCheckDialog.skip")}
            </Button>
            <Button
              onClick={() => {
                setCheckDialogOpen(true);
              }}
            >
              {t("proxy.postImportCheckDialog.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ProxyCheckDialog
        open={checkDialogOpen}
        onOpenChange={(open) => {
          setCheckDialogOpen(open);
          if (!open) setImportedProxies(null);
        }}
        onConfirm={(removeFailed) => {
          setCheckDialogOpen(false);
          performProxyCheck(removeFailed);
        }}
        count={importedProxies?.length ?? 0}
      />
    </>
  );
}

function ExtraHeader(props: {
  table: ReactTable<typeof dataTableFeatures, ProxyTableRow>;
  checkProxies: CheckProxies;
  removeProxies: RemoveProxies;
}) {
  const { t } = useTranslation("instance");
  const [checkDialogOpen, setCheckDialogOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);

  const selectedProxyCount =
    props.table.getFilteredSelectedRowModel().rows.length;

  const exportSelectedProxies = useCallback(
    (mode: "uri" | "http" | "socks4" | "socks5") => {
      const selectedRows = props.table
        .getFilteredSelectedRowModel()
        .rows.map((r) => r.original);

      if (mode === "uri") {
        const lines = selectedRows.map((proxy) => formatProxyAsURI(proxy));
        saveProxyFile(lines.join("\n"), "proxies.txt");
      } else {
        const typeMap = {
          http: ProxyProto_Type.HTTP,
          socks4: ProxyProto_Type.SOCKS4,
          socks5: ProxyProto_Type.SOCKS5,
        };
        const filtered = selectedRows.filter((p) => p.type === typeMap[mode]);
        if (filtered.length === 0) {
          toast.error(t("proxy.export.noProxies"));
          return;
        }
        const lines = filtered.map((proxy) => formatProxyAsFlat(proxy));
        saveProxyFile(lines.join("\n"), `${mode}-proxies.txt`);
      }
    },
    [props.table, t],
  );

  const { table, checkProxies, removeProxies } = props;
  const performProxyCheck = useCallback(
    (removeFailed: boolean) => {
      checkProxies(
        table.getFilteredSelectedRowModel().rows.map((row) => row.original),
        removeFailed,
      );
    },
    [checkProxies, table],
  );

  return (
    <>
      <DataTableActionBarAction
        tooltip={t("proxy.checkSelectedTooltip")}
        onClick={() => {
          setCheckDialogOpen(true);
        }}
      >
        <Wand2Icon />
      </DataTableActionBarAction>
      <ProxyCheckDialog
        open={checkDialogOpen}
        onOpenChange={setCheckDialogOpen}
        onConfirm={(removeFailed) => {
          setCheckDialogOpen(false);
          performProxyCheck(removeFailed);
        }}
        count={selectedProxyCount}
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <DataTableActionBarAction
              tooltip={t("proxy.exportSelectedTooltip")}
            />
          }
        >
          <DownloadIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t("proxy.export.format")}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                exportSelectedProxies("uri");
              }}
            >
              {t("proxy.export.uri")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                exportSelectedProxies("http");
              }}
            >
              {t("proxy.export.http")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                exportSelectedProxies("socks4");
              }}
            >
              {t("proxy.export.socks4")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                exportSelectedProxies("socks5");
              }}
            >
              {t("proxy.export.socks5")}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DataTableActionBarAction
        tooltip={t("proxy.removeSelectedTooltip")}
        onClick={() => {
          setRemoveOpen(true);
        }}
      >
        <TrashIcon />
      </DataTableActionBarAction>
      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        icon={<TrashIcon />}
        title={t("proxy.removeDialog.title", { count: selectedProxyCount })}
        description={t("proxy.removeDialog.description")}
        confirmLabel={t("proxy.removeDialog.confirm")}
        onConfirm={() => {
          const selectedRows = props.table
            .getFilteredSelectedRowModel()
            .rows.map((r) => r.original);

          void toastMutation(removeProxies(selectedRows), {
            loading: t("proxy.removeToast.loading"),
            success: t("proxy.removeToast.success", {
              count: selectedRows.length,
            }),
            error: t("proxy.removeToast.error"),
          });
        }}
      />
      <DataTableActionBarSelection table={props.table} />
    </>
  );
}

function ProxySettingsSkeleton() {
  return (
    <div className="container flex size-full grow flex-col gap-8">
      <DataTableSkeleton
        columnCount={5}
        filterCount={3}
        cellWidths={["2rem", "6rem", "auto", "auto", "auto"]}
      />
      <div className="flex flex-col gap-4 border-t pt-6">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    </div>
  );
}

function ProxySettings() {
  const { t } = useTranslation("common");

  return (
    <InstancePageLayout
      extraCrumbs={[
        {
          id: "controls",
          content: t("breadcrumbs.controls"),
        },
      ]}
      pageName={t("pageName.proxySettings")}
      pageDescription={t("pageDescription.proxySettings")}
      documentationLink="https://soulfiremc.com/docs/usage/proxies?utm_source=soulfire-client&utm_medium=app&utm_campaign=proxies-docs"
      loadingSkeleton={<ProxySettingsSkeleton />}
    >
      <Content />
    </InstancePageLayout>
  );
}

/** How many proxies there are, by type, and how many need a login. */
function ProxyStats({ proxies }: { proxies: readonly ProfileProxy[] }) {
  const { t } = useTranslation("instance");
  if (proxies.length === 0) return null;
  const share = (matching: number) =>
    t("proxy.stats.share", {
      value: formatNumber(matching / proxies.length, { style: "percent" }),
    });
  const withLogin = proxies.filter((proxy) => proxy.username).length;

  return (
    <StatTileGrid className="grid-cols-2 lg:grid-cols-5">
      <StatTile
        label={t("proxy.stats.total")}
        value={formatNumber(proxies.length)}
      />
      {getEnumEntries(ProxyProto_Type).map(({ key, value }) => {
        const ofType = proxies.filter((proxy) => proxy.type === value).length;
        return (
          <StatTile
            key={key}
            label={key}
            value={formatNumber(ofType)}
            footer={share(ofType)}
          />
        );
      })}
      <StatTile
        label={t("proxy.stats.withLogin")}
        value={formatNumber(withLogin)}
        footer={share(withLogin)}
      />
    </StatTileGrid>
  );
}

function Content() {
  const { t } = useTranslation("instance");
  const { instanceInfoQueryOptions } = Route.useRouteContext();
  // Exact setting links come from search and keep the table params intact.
  const focusNamespace = Route.useSearch({
    select: (search) => search.focusNamespace,
  });
  const focusKey = Route.useSearch({ select: (search) => search.focusKey });
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const profile = instanceInfo.profile;
  const transport = use(TransportContext);
  const queryClient = useQueryClient();
  const proxyRows = useMemo(
    () => getProxyRows(profile.proxies),
    [profile.proxies],
  );
  const { table } = useDataTable({
    data: proxyRows,
    columns,
    getRowId: (row) => row.rowId,
  });
  const { contextMenu, handleContextMenu, dismiss, menuRef } =
    useContextMenu<ProfileProxy>();
  const copyToClipboard = useCopyToClipboard();

  // Keep the proxy after closing so the title stays during the exit animation.
  const [pendingRemoval, setPendingRemoval] = useState<ProfileProxy | null>(
    null,
  );
  const [removalOpen, setRemovalOpen] = useState(false);
  // The bulk remove and the check runner live here, not in the selection
  // action bar, so a running check survives the bar closing.
  const { mutateAsync: removeProxyEntriesMutation } = useMutation({
    mutationKey: ["instance", "proxies", "remove-batch", instanceInfo.id],
    scope: { id: `instance-proxies-${instanceInfo.id}` },
    onMutate: () => {
      table.resetRowSelection();
    },
    mutationFn: async (proxies: ProfileProxy[]) => {
      await removeInstanceProxyEntries(
        proxies,
        instanceInfo,
        transport,
        queryClient,
        instanceInfoQueryOptions.queryKey,
      );
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: instanceInfoQueryOptions.queryKey,
      });
    },
  });
  const checkProxies = useProxyCheck(
    transport,
    instanceInfo.id,
    removeProxyEntriesMutation,
  );
  const { mutateAsync: removeProxyMutation } = useMutation({
    mutationKey: ["instance", "proxies", "remove-single", instanceInfo.id],
    scope: { id: `instance-proxies-${instanceInfo.id}` },
    onMutate: () => {
      table.resetRowSelection();
    },
    mutationFn: async (proxy: ProfileProxy) => {
      await removeInstanceProxyEntries(
        [proxy],
        instanceInfo,
        transport,
        queryClient,
        instanceInfoQueryOptions.queryKey,
      );
    },
    onSuccess: () => {
      toast.success(t("proxy.removeToast.success", { count: 1 }));
    },
    onError: (error) => {
      toastError(t("proxy.removeToast.error"), error);
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: instanceInfoQueryOptions.queryKey,
      });
    },
  });

  return (
    <div className="container flex size-full grow flex-col gap-8">
      <div className="flex flex-col gap-4">
        <ProxyStats proxies={profile.proxies} />
        <DataTable
          table={table}
          onRowContextMenu={handleContextMenu}
          emptyState={{
            icon: <GlobeIcon />,
            title: t("proxy.emptyState.title"),
            description: t("proxy.emptyState.description"),
          }}
          actionBar={
            <DataTableActionBar table={table}>
              <ExtraHeader
                table={table}
                checkProxies={checkProxies}
                removeProxies={removeProxyEntriesMutation}
              />
            </DataTableActionBar>
          }
        >
          <DataTableToolbar table={table}>
            <DataTableSortList table={table} />
            <AddButton checkProxies={checkProxies} />
          </DataTableToolbar>
        </DataTable>
      </div>
      <section
        aria-labelledby="proxy-settings-heading"
        className="flex flex-col gap-4 border-t pt-6"
      >
        <h2 id="proxy-settings-heading" className="text-lg font-semibold">
          {t("proxy.settingsTitle")}
        </h2>
        <InstanceSettingsPageComponent
          data={requireField(
            instanceInfo.instanceSettings.find((s) => s.id === "proxy"),
            "the proxy settings page",
          )}
          disabledIds={PAGE_HIDDEN_SETTINGS["proxy"]}
          focusSetting={
            focusNamespace && focusKey
              ? { namespace: focusNamespace, key: focusKey }
              : undefined
          }
        />
      </section>
      {contextMenu && (
        <ContextMenuPortal
          onClose={dismiss}
          x={contextMenu.position.x}
          y={contextMenu.position.y}
          menuRef={menuRef}
        >
          <DropdownMenuItem
            onClick={() => {
              void copyToClipboard(
                stripAddressPrefix(contextMenu.data.address),
              );
              dismiss();
            }}
          >
            <ClipboardCopyIcon />
            {t("proxy.contextMenu.copyAddress")}
          </DropdownMenuItem>
          {contextMenu.data.username && (
            <DropdownMenuItem
              onClick={() => {
                void copyToClipboard(contextMenu.data.username ?? "");
                dismiss();
              }}
            >
              <ClipboardCopyIcon />
              {t("proxy.contextMenu.copyUsername")}
            </DropdownMenuItem>
          )}
          {contextMenu.data.password && (
            <DropdownMenuItem
              onClick={() => {
                void copyToClipboard(contextMenu.data.password ?? "");
                dismiss();
              }}
            >
              <ClipboardCopyIcon />
              {t("proxy.contextMenu.copyPassword")}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => {
              setPendingRemoval(contextMenu.data);
              setRemovalOpen(true);
              dismiss();
            }}
          >
            <TrashIcon />
            {t("proxy.contextMenu.deleteProxy")}
          </DropdownMenuItem>
        </ContextMenuPortal>
      )}
      <ConfirmDialog
        open={removalOpen}
        onOpenChange={setRemovalOpen}
        icon={<TrashIcon />}
        title={t("proxy.removeSingleDialog.title", {
          address: pendingRemoval
            ? stripAddressPrefix(pendingRemoval.address)
            : "",
        })}
        description={t("proxy.removeSingleDialog.description")}
        confirmLabel={t("proxy.removeSingleDialog.confirm")}
        onConfirm={() =>
          pendingRemoval === null
            ? undefined
            : removeProxyMutation(pendingRemoval)
        }
      />
    </div>
  );
}

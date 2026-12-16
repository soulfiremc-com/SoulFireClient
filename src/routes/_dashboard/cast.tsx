import { TaggedError as TaggedFailure } from "effect/Schema";
import { forkApp, runAppPromise } from "@/lib/runtime";
import { externalCall } from "@/lib/external-call";
import {
  CastDevice,
  DEFAULT_SETTINGS,
  DisplaySettings,
  STALE_AFTER_MS,
  type CastDeviceState,
} from "@soulfiremc/cast-protocol";
import { useForm } from "@tanstack/react-form";
import { useHotkey } from "@tanstack/react-hotkeys";
import { useDebouncedCallback, useDebouncedValue } from "@tanstack/react-pacer";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import {
  type ColumnDef,
  createSortedRowModel,
  rowSortingFeature,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { Console, Effect, Schema } from "effect";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CastIcon,
  MonitorDownIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink } from "@/components/external-link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { nowMillis } from "@/lib/clock.ts";
import { castErrorMessage, castStore } from "@/lib/cast-client";
import { desktop, isDesktopApp } from "@/lib/desktop";
import { toFormSchema } from "@/lib/form-validation";
import i18n from "@/lib/i18n";
import { staticRouteTitle } from "@/lib/route-title";
import { getCastSource } from "@/lib/web-rpc";

class CastSourceError extends TaggedFailure<
  CastSourceError,
  { readonly brand: unique symbol }
>()("CastSourceError", { message: Schema.String }) {}

const Search = Schema.Struct({ instance: Schema.optional(Schema.String) });
export const Route = createFileRoute("/_dashboard/cast")({
  validateSearch: Schema.toStandardSchemaV1(Search),
  beforeLoad: () => staticRouteTitle(() => i18n.t("cast:title")),
  component: CastPage,
});
const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});

function DeviceActions({
  device,
  selected,
}: {
  device: CastDeviceState;
  selected: string | undefined;
}) {
  const { t } = useTranslation("cast");
  const connect = useMutation({
    mutationFn: ({
      instanceId,
      show,
    }: {
      instanceId: string;
      show: boolean;
    }) => {
      const source = getCastSource(instanceId);
      if (!source)
        return Effect.fail(
          CastSourceError.make({ message: t("serverRequired") }),
        ).pipe(runAppPromise);
      return desktop.cast.connect(device, source, show);
    },
    retry: false,
  });
  const stop = useMutation({
    mutationFn: () => desktop.cast.stop(device.id),
    retry: false,
  });
  const active = ["connecting", "ready", "reconnecting"].includes(device.phase);
  const instanceId = device.instanceId ?? selected;
  // A request error is out of date once the display connects, for example
  // after Show on TV or Connect by address. The status column already shows
  // errors that the display itself reports.
  const { reset: resetConnect } = connect;
  const { reset: resetStop } = stop;
  useEffect(() => {
    if (device.phase === "ready") {
      resetConnect();
      resetStop();
    }
  }, [device.phase, resetConnect, resetStop]);
  const requestError = connect.error ?? stop.error;
  const requestMessage = requestError && castErrorMessage(requestError.message);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={!selected || connect.isPending || active}
          onClick={() => {
            if (selected) connect.mutate({ instanceId: selected, show: false });
          }}
        >
          {t("connect")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!instanceId || connect.isPending || stop.isPending}
          onClick={() => {
            if (instanceId) connect.mutate({ instanceId, show: true });
          }}
        >
          {t("showOnTv")}
        </Button>
        {active && (
          <Button
            size="sm"
            variant="outline"
            disabled={stop.isPending}
            onClick={() => {
              stop.mutate();
            }}
          >
            {t("stop")}
          </Button>
        )}
        {!active && device.instanceId && (
          <Button
            size="sm"
            variant="outline"
            disabled={connect.isPending}
            onClick={() => {
              if (device.instanceId)
                connect.mutate({ instanceId: device.instanceId, show: false });
            }}
          >
            {t("reconnect")}
          </Button>
        )}
        {active && selected && selected !== device.instanceId && (
          <Button
            size="sm"
            variant="outline"
            disabled={connect.isPending}
            onClick={() => {
              connect.mutate({ instanceId: selected, show: false });
            }}
          >
            {t("switchInstance")}
          </Button>
        )}
      </div>
      {requestMessage &&
        requestMessage !== (device.error && castErrorMessage(device.error)) && (
          <p role="alert" className="text-sm text-destructive">
            {requestMessage}
          </p>
        )}
    </div>
  );
}

function CastPage() {
  const { t } = useTranslation("cast");
  const { instanceListQueryOptions } = Route.useRouteContext();
  const { data: instances, error: instanceError } = useQuery(
    instanceListQueryOptions,
  );
  const instanceItems = useMemo(
    () =>
      instances?.instances.map((item) => ({
        value: item.id,
        label: item.friendlyName,
      })) ?? [],
    [instances],
  );
  const { instance } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { state, error } = useSelector(castStore, (value) => value);
  // Discovery stops when the network blocks mDNS. Opening this page starts it
  // again; the desktop app ignores the request while discovery runs.
  useEffect(() => {
    if (isDesktopApp())
      forkApp(
        externalCall(() => desktop.cast.discover()).pipe(
          Effect.catch((error_) => Console.error(error_.cause)),
        ),
      );
  }, []);
  const [search, setSearch] = useState("");
  const [filter] = useDebouncedValue(search, { wait: 150 });
  const devices = useMemo(
    () =>
      state?.devices.filter((device) =>
        device.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase()),
      ) ?? [],
    [state?.devices, filter],
  );
  const columns = useMemo<ColumnDef<typeof features, CastDeviceState>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("display"),
        cell: ({ row }) => (
          <div className="flex flex-col gap-1">
            <span>{row.original.name}</span>
            <span className="text-xs text-muted-foreground">
              {row.original.address}:{row.original.port}
            </span>
          </div>
        ),
      },
      {
        accessorKey: "instanceName",
        header: t("instance"),
        cell: ({ row }) => row.original.instanceName ?? t("none"),
      },
      {
        accessorKey: "phase",
        header: t("status"),
        cell: ({ row }) => (
          <div className="flex flex-col gap-1">
            <span>{t(`phase.${row.original.phase}`)}</span>
            {row.original.phase === "ready" && (
              <span className="text-xs text-muted-foreground">
                {t(`visibility.${row.original.visibility}`)}
                {row.original.metricsAt &&
                nowMillis() - row.original.metricsAt > STALE_AFTER_MS
                  ? ` · ${t("stale")}`
                  : ""}
              </span>
            )}
            {row.original.error && (
              <span
                className={
                  row.original.phase === "idle"
                    ? "text-xs text-muted-foreground"
                    : "text-xs text-destructive"
                }
              >
                {castErrorMessage(row.original.error)}
              </span>
            )}
          </div>
        ),
      },
      {
        id: "actions",
        header: t("actions"),
        cell: ({ row }) => (
          <DeviceActions device={row.original} selected={instance} />
        ),
      },
    ],
    [instance, t],
  );
  const table = useTable({
    features,
    data: devices,
    columns,
    getRowId: (row) => row.id,
    initialState: { sorting: [{ id: "name", desc: false }] },
  });
  const first = state?.devices.find((device) => device.phase === "ready");
  const show = useMutation({
    mutationFn: () => {
      const source = first?.instanceId ? getCastSource(first.instanceId) : null;
      return first && source
        ? desktop.cast.connect(first, source, true)
        : Promise.resolve();
    },
    retry: false,
  });
  useHotkey(
    "Mod+Shift+C",
    () => {
      show.mutate();
    },
    {
      enabled: Boolean(first) && !show.isPending,
    },
  );
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-6">
      <header className="flex flex-col gap-3">
        <Button
          variant="ghost"
          className="w-fit"
          nativeButton={false}
          render={<Link to="/user" />}
        >
          <ArrowLeftIcon data-icon="inline-start" />
          {t("back")}
        </Button>
        <div className="flex items-center gap-2">
          <CastIcon />
          <h1 className="text-2xl font-semibold">{t("title")}</h1>
        </div>
        <p className="text-muted-foreground">{t("description")}</p>
      </header>
      {!isDesktopApp() ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MonitorDownIcon />
            </EmptyMedia>
            <EmptyTitle>{t("desktopRequired")}</EmptyTitle>
            <EmptyDescription>{t("desktopDescription")}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              nativeButton={false}
              render={
                <ExternalLink href="https://soulfiremc.com/docs/installation?utm_source=soulfire-client&utm_medium=app&utm_campaign=cast-desktop" />
              }
            >
              {t("getDesktopApp")}
              <ArrowUpRightIcon data-icon="inline-end" />
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          {(error || instanceError || show.error) && (
            <Alert variant="destructive">
              <AlertTitle>{t("error")}</AlertTitle>
              <AlertDescription>
                {castErrorMessage(
                  error ?? instanceError?.message ?? show.error?.message ?? "",
                )}
              </AlertDescription>
            </Alert>
          )}
          <section
            className="flex flex-col gap-4"
            aria-labelledby="cast-displays"
          >
            <h2 id="cast-displays" className="text-lg font-medium">
              {t("displays")}
            </h2>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="cast-instance">{t("instance")}</FieldLabel>
                <Select
                  items={instanceItems}
                  value={instance ?? null}
                  onValueChange={(value) => {
                    void navigate({
                      search: { instance: value ?? undefined },
                      replace: true,
                    });
                  }}
                >
                  <SelectTrigger id="cast-instance" className="w-full">
                    <SelectValue placeholder={t("chooseInstance")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {instanceItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription>{t("instanceDescription")}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="cast-search">{t("search")}</FieldLabel>
                <Input
                  id="cast-search"
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                  }}
                />
              </Field>
            </FieldGroup>
            <Table>
              <TableHeader>
                {table.getHeaderGroups().map((group) => (
                  <TableRow key={group.id}>
                    {group.headers.map((header) => (
                      <TableHead key={header.id}>
                        {header.column.getCanSort() ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={header.column.getToggleSortingHandler()}
                          >
                            <table.FlexRender header={header} />
                          </Button>
                        ) : (
                          <table.FlexRender header={header} />
                        )}
                      </TableHead>
                    ))}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {table.getRowModel().rows.map((row) => (
                  <TableRow key={row.id}>
                    {row.getAllCells().map((cell) => (
                      <TableCell key={cell.id}>
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
                {devices.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={columns.length}>
                      {state ? t("noDevices") : t("discovering")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            <p className="text-sm text-muted-foreground">
              {t("showDescription")}
            </p>
          </section>
          <ManualConnection instance={instance} />
          {state && <DisplayForm settings={state.settings} />}
        </>
      )}
    </main>
  );
}

function ManualConnection({ instance }: { instance: string | undefined }) {
  const { t } = useTranslation("cast");
  const manualDevice = Schema.Struct({
    address: Schema.String.check(
      Schema.isPattern(/^[a-zA-Z0-9:.[\]-]+$/u, {
        message: t("invalidAddress"),
      }),
    ),
    port: CastDevice.fields.port.annotate({ message: t("invalidPort") }),
  });
  const connect = useMutation({
    mutationFn: (device: CastDevice) => {
      const source = instance ? getCastSource(instance) : null;
      if (!source)
        return Effect.fail(
          CastSourceError.make({ message: t("chooseInstance") }),
        ).pipe(runAppPromise);
      return desktop.cast.connect(device, source);
    },
    retry: false,
  });
  const form = useForm({
    defaultValues: { address: "", port: 8009 },
    validators: { onSubmit: toFormSchema(manualDevice) },
    onSubmit: ({ value }) => {
      const address = value.address.replaceAll(/^\[|\]$/gu, "");
      const known = castStore
        .get()
        .state?.devices.find(
          (device) => device.address === address && device.port === value.port,
        );
      return runAppPromise(
        externalCall(() =>
          connect.mutateAsync(
            known ?? {
              id: `manual:${address}:${value.port}`,
              name: address,
              address,
              port: value.port,
            },
          ),
        ).pipe(Effect.catch(() => Effect.logDebug("Cast request failed"))),
      );
    },
  });
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">{t("manual")}</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <FieldGroup>
          <form.Field name="address">
            {(field) => (
              <Field data-invalid={field.state.meta.errors.length > 0}>
                <FieldLabel htmlFor="cast-address">{t("address")}</FieldLabel>
                <Input
                  id="cast-address"
                  placeholder="192.168.1.50"
                  value={field.state.value}
                  onChange={(event) => {
                    field.handleChange(event.target.value.trim());
                  }}
                  onBlur={field.handleBlur}
                  aria-invalid={field.state.meta.errors.length > 0}
                />
                <FieldError errors={field.state.meta.errors} />
              </Field>
            )}
          </form.Field>
          <form.Field name="port">
            {(field) => (
              <Field data-invalid={field.state.meta.errors.length > 0}>
                <FieldLabel htmlFor="cast-port">{t("port")}</FieldLabel>
                <Input
                  id="cast-port"
                  type="number"
                  min={1}
                  max={65_535}
                  value={field.state.value}
                  onChange={(event) => {
                    field.handleChange(Number(event.target.value));
                  }}
                  aria-invalid={field.state.meta.errors.length > 0}
                />
                <FieldError errors={field.state.meta.errors} />
              </Field>
            )}
          </form.Field>
          <Field>
            <Button
              type="submit"
              className="w-fit"
              disabled={!instance || connect.isPending}
            >
              {connect.isPending ? t("phase.connecting") : t("connect")}
            </Button>
            {!instance && (
              <FieldDescription>{t("manualNeedsInstance")}</FieldDescription>
            )}
          </Field>
        </FieldGroup>
      </form>
      {connect.error && (
        <p role="alert" className="text-sm text-destructive">
          {castErrorMessage(connect.error.message)}
        </p>
      )}
    </section>
  );
}

function DisplayForm({ settings }: { settings: DisplaySettings }) {
  const { t } = useTranslation("cast");
  const historyItems = [60, 300, 900, 1800].map((seconds) => ({
    value: String(seconds),
    label: t("minutes", { count: seconds / 60 }),
  }));
  const scaleItems = [
    { value: "normal", label: t("normal") },
    { value: "large", label: t("large") },
  ];
  const save = useMutation({
    mutationFn: desktop.cast.setSettings,
    retry: false,
  });
  const form = useForm({
    defaultValues: settings,
    validators: { onSubmit: Schema.toStandardSchemaV1(DisplaySettings) },
    onSubmit: ({ value }) =>
      runAppPromise(
        externalCall(() => save.mutateAsync(value)).pipe(
          Effect.catch(() =>
            Effect.logDebug("Could not save the Cast display settings"),
          ),
        ),
      ),
  });
  const submit = useDebouncedCallback(
    () => {
      void form.handleSubmit();
    },
    // Leaving the page right after a change still saves it.
    {
      wait: 400,
      onUnmount: (debouncer) => {
        debouncer.flush();
      },
    },
  );
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">{t("settings")}</h2>
      <p className="text-sm text-muted-foreground">
        {t("settingsDescription")}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <FieldGroup>
          <form.Field name="charts">
            {(field) => (
              <FieldSet>
                <FieldLegend>{t("charts")}</FieldLegend>
                <div className="flex flex-wrap gap-4">
                  {DEFAULT_SETTINGS.charts.map((id) => (
                    <Field key={id} orientation="horizontal">
                      <Checkbox
                        id={`cast-chart-${id}`}
                        checked={field.state.value.includes(id)}
                        onCheckedChange={(checked) => {
                          field.handleChange(
                            checked
                              ? [...field.state.value, id]
                              : field.state.value.filter(
                                  (chart) => chart !== id,
                                ),
                          );
                          submit();
                        }}
                      />
                      <FieldLabel htmlFor={`cast-chart-${id}`}>
                        {t(`chart.${id}`)}
                      </FieldLabel>
                    </Field>
                  ))}
                </div>
              </FieldSet>
            )}
          </form.Field>
          <form.Field name="historySeconds">
            {(field) => (
              <Field>
                <FieldLabel htmlFor="cast-history">{t("history")}</FieldLabel>
                <Select
                  items={historyItems}
                  value={String(field.state.value)}
                  onValueChange={(value) => {
                    const seconds = Number(value);
                    if (
                      !Schema.is(DisplaySettings.fields.historySeconds)(seconds)
                    )
                      return;
                    field.handleChange(seconds);
                    submit();
                  }}
                >
                  <SelectTrigger id="cast-history">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {historyItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            )}
          </form.Field>
          <form.Field name="scale">
            {(field) => (
              <Field>
                <FieldLabel htmlFor="cast-scale">{t("scale")}</FieldLabel>
                <Select
                  items={scaleItems}
                  value={field.state.value}
                  onValueChange={(value) => {
                    if (!Schema.is(DisplaySettings.fields.scale)(value)) return;
                    field.handleChange(value);
                    submit();
                  }}
                >
                  <SelectTrigger id="cast-scale">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {scaleItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            )}
          </form.Field>
          <output className="block text-sm text-muted-foreground">
            {save.isPending
              ? t("saving")
              : save.isSuccess
                ? t("saved")
                : t("autosave")}
          </output>
        </FieldGroup>
      </form>
      {save.error && (
        <p role="alert" className="text-sm text-destructive">
          {castErrorMessage(save.error.message)}
        </p>
      )}
    </section>
  );
}

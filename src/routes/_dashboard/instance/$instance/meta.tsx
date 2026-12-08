import { createRpcClient } from "@/lib/rpc";
import { toFormSchema } from "@/lib/form-validation";
import { Effect, Schema } from "effect";

import { useForm } from "@tanstack/react-form";
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CheckIcon, ChevronsUpDownIcon, LoaderCircleIcon } from "lucide-react";
import { use, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import DynamicIcon from "@/components/dynamic-icon.tsx";
import { getAllIconTags } from "@/components/icon-tags.ts";
import {
  type MetadataAdapter,
  MetadataEditor,
} from "@/components/metadata-editor.tsx";
import InstancePageLayout from "@/components/nav/instance/instance-page-layout.tsx";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command.tsx";
import {
  ComponentTitle,
  SettingInputLayout,
  SettingsContent,
  SettingsSection,
} from "@/components/settings/setting-layout.tsx";
import { FieldError } from "@/components/ui/field.tsx";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { InstancePermission } from "@/generated/soulfire/common_pb";
import { InstanceService } from "@/generated/soulfire/instance_pb";
import i18n from "@/lib/i18n";
import { searchIcons } from "@/lib/icon-search.ts";
import { createInstanceNameSchema } from "@/lib/instance-name.ts";
import { toastError } from "@/lib/error-toast.ts";
import { isDemoReadOnlyError } from "@/lib/instance-mutations.ts";
import { jsonToValue } from "@/lib/protobuf.ts";
import { staticRouteChrome } from "@/lib/route-title.ts";
import {
  formatIconName,
  hasInstancePermission,
  setInstanceFriendlyName,
  setInstanceIcon,
} from "@/lib/utils.tsx";

export const Route = createFileRoute("/_dashboard/instance/$instance/meta")({
  beforeLoad: () =>
    staticRouteChrome(() => i18n.t("common:pageName.metaSettings"), {
      kind: "dynamic",
      name: "bolt",
    }),
  component: MetaSettings,
});

// The field labels are static, so they stay visible while the values load.
function MetaSettingsSkeleton() {
  const { t } = useTranslation("common");
  return (
    <SettingsContent>
      <SettingsSection>
        <SettingInputLayout
          title={
            <ComponentTitle
              title={t("dialog.createInstance.form.friendlyName.label")}
              description={t(
                "dialog.createInstance.form.friendlyName.description",
              )}
            />
          }
        >
          <Skeleton className="h-8 w-full" />
        </SettingInputLayout>
        <SettingInputLayout
          title={
            <ComponentTitle
              title={t("instanceIcon.label")}
              description={t("instanceIcon.description")}
            />
          }
        >
          <Skeleton className="h-8 w-full" />
        </SettingInputLayout>
      </SettingsSection>
    </SettingsContent>
  );
}

function MetaSettings() {
  const { t } = useTranslation("common");

  return (
    <InstancePageLayout
      extraCrumbs={[
        {
          id: "settings",
          content: t("breadcrumbs.settings"),
        },
      ]}
      pageName={t("pageName.metaSettings")}
      loadingSkeleton={<MetaSettingsSkeleton />}
    >
      <Content />
    </InstancePageLayout>
  );
}

function InstanceNameField({
  value,
  disabled,
  onSave,
}: {
  value: string;
  disabled: boolean;
  onSave: (name: string) => Promise<void>;
}) {
  const { t } = useTranslation("common");
  const id = useId();
  const schema = createInstanceNameSchema({
    required: t("instanceName.required"),
    max: t("instanceName.max"),
    singleLine: t("instanceName.singleLine"),
  });
  const form = useForm({
    defaultValues: { name: value },
    validators: { onSubmit: toFormSchema(Schema.Struct({ name: schema })) },
    onSubmit: async ({ value: fields, formApi }) => {
      const name = await Effect.runPromise(
        Schema.decodeEffect(schema)(fields.name),
      );
      if (name === value) return;
      try {
        await onSave(name);
        formApi.reset({ name });
        toast.success(t("instanceName.saved"));
      } catch (error) {
        // The demo notice already explains a demo write.
        if (isDemoReadOnlyError(error)) formApi.reset({ name: value });
        toastError(t("instanceName.saveError"), error);
      }
    },
  });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(isSubmitting) => (
          <form.Field name="name">
            {(field) => {
              const invalid =
                field.state.meta.isTouched && !field.state.meta.isValid;
              return (
                <SettingInputLayout
                  invalid={invalid}
                  disabled={disabled || isSubmitting}
                  title={
                    <ComponentTitle
                      inputId={id}
                      descriptionId={`${id}-description`}
                      title={t("dialog.createInstance.form.friendlyName.label")}
                      description={t(
                        "dialog.createInstance.form.friendlyName.description",
                      )}
                    />
                  }
                >
                  <InputGroup>
                    <InputGroupInput
                      id={id}
                      name="friendlyName"
                      value={field.state.value}
                      placeholder={t(
                        "dialog.createInstance.form.friendlyName.placeholder",
                      )}
                      aria-invalid={invalid}
                      aria-describedby={`${id}-description`}
                      disabled={disabled || isSubmitting}
                      onChange={(event) => {
                        field.handleChange(event.currentTarget.value);
                      }}
                      onBlur={() => {
                        field.handleBlur();
                        void form.handleSubmit();
                      }}
                    />
                    {isSubmitting && (
                      <InputGroupAddon align="inline-end">
                        <LoaderCircleIcon
                          className="animate-spin"
                          aria-label={t("saving")}
                        />
                      </InputGroupAddon>
                    )}
                  </InputGroup>
                  {invalid && <FieldError errors={field.state.meta.errors} />}
                </SettingInputLayout>
              );
            }}
          </form.Field>
        )}
      </form.Subscribe>
    </form>
  );
}

const ICON_RESULT_LIMIT = 60;

function InstanceIconField({
  value,
  disabled,
  pending,
  onChange,
}: {
  value: string;
  disabled: boolean;
  pending: boolean;
  onChange: (icon: string) => void;
}) {
  const { t } = useTranslation("common");
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const allIcons = useMemo(() => getAllIconTags(), []);
  // Render a ranked slice. Mounting every Lucide icon at once froze the
  // picker for seconds, so people clicked the trigger again and closed it.
  const results = useMemo(
    () => (open ? searchIcons(allIcons, query, ICON_RESULT_LIMIT) : null),
    [allIcons, open, query],
  );
  const hiddenCount = results ? results.total - results.names.length : 0;

  return (
    <SettingInputLayout
      disabled={disabled}
      title={
        <ComponentTitle
          inputId={id}
          descriptionId={`${id}-description`}
          title={t("instanceIcon.label")}
          description={t("instanceIcon.description")}
        />
      }
    >
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setQuery("");
        }}
      >
        <PopoverTrigger
          render={
            <Button
              id={id}
              variant="outline"
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/role-has-required-aria-props -- custom combobox with a filtered popup list, which a native select cannot provide; PopoverTrigger adds aria-controls for the popup it opens
              role="combobox"
              aria-expanded={open}
              aria-describedby={`${id}-description`}
              aria-busy={pending || undefined}
              className="w-full justify-between"
              disabled={disabled}
            />
          }
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            {value && <DynamicIcon name={value} />}
            <span className="truncate">
              {value
                ? formatIconName(value)
                : t("settingsPage.combo.selectPlaceholder")}
            </span>
          </span>
          {pending ? (
            <LoaderCircleIcon
              className="animate-spin"
              data-icon="inline-end"
              aria-label={t("saving")}
            />
          ) : (
            <ChevronsUpDownIcon className="opacity-50" data-icon="inline-end" />
          )}
        </PopoverTrigger>
        <PopoverContent
          aria-label={t("instanceIcon.label")}
          className="w-(--anchor-width) p-0"
        >
          <Command shouldFilter={false}>
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder={t("instanceIcon.searchPlaceholder")}
            />
            <CommandList>
              <CommandEmpty>{t("instanceIcon.empty")}</CommandEmpty>
              <CommandGroup>
                {results?.names.map((icon) => (
                  <CommandItem
                    key={icon}
                    value={icon}
                    onSelect={() => {
                      setOpen(false);
                      setQuery("");
                      if (icon !== value) onChange(icon);
                    }}
                  >
                    <CheckIcon
                      className={icon === value ? "opacity-100" : "opacity-0"}
                    />
                    <DynamicIcon name={icon} />
                    {formatIconName(icon)}
                  </CommandItem>
                ))}
              </CommandGroup>
              {hiddenCount > 0 && (
                <p className="px-3 py-2 text-xs text-muted-foreground">
                  {t("instanceIcon.more", { count: hiddenCount })}
                </p>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </SettingInputLayout>
  );
}

function Content() {
  const { t } = useTranslation("common");
  const { instanceInfoQueryOptions, instanceListQueryOptions } =
    Route.useRouteContext();
  const queryClient = useQueryClient();
  const transport = use(TransportContext);
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const setFriendlyNameMutation = useMutation({
    mutationKey: ["instance", "meta", "friendlyName", instanceInfo.id],
    scope: { id: `instance-meta-friendlyName-${instanceInfo.id}` },
    mutationFn: async (value: string) => {
      await setInstanceFriendlyName(
        value,
        instanceInfo,
        transport,
        queryClient,
        instanceInfoQueryOptions.queryKey,
        instanceListQueryOptions.queryKey,
      );
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: instanceInfoQueryOptions.queryKey,
        }),
        queryClient.invalidateQueries({
          queryKey: instanceListQueryOptions.queryKey,
        }),
      ]);
    },
  });
  const setIconMutation = useMutation({
    mutationKey: ["instance", "meta", "icon", instanceInfo.id],
    scope: { id: `instance-meta-icon-${instanceInfo.id}` },
    mutationFn: async (value: string) => {
      await setInstanceIcon(
        value,
        instanceInfo,
        transport,
        queryClient,
        instanceInfoQueryOptions.queryKey,
        instanceListQueryOptions.queryKey,
      );
    },
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: instanceInfoQueryOptions.queryKey,
        }),
        queryClient.invalidateQueries({
          queryKey: instanceListQueryOptions.queryKey,
        }),
      ]);
    },
  });

  const canEditMeta = hasInstancePermission(
    instanceInfo,
    InstancePermission.UPDATE_INSTANCE_META,
  );

  return (
    <SettingsContent>
      <SettingsSection
        title={canEditMeta ? t("settingsPage.generalSection") : undefined}
      >
        <InstanceNameField
          key={instanceInfo.id}
          value={instanceInfo.friendlyName}
          disabled={!canEditMeta}
          onSave={async (name) => {
            await setFriendlyNameMutation.mutateAsync(name);
          }}
        />
        <InstanceIconField
          value={instanceInfo.icon}
          disabled={!canEditMeta}
          pending={setIconMutation.isPending}
          onChange={(icon) => {
            setIconMutation.mutate(icon, {
              onError: (error) => {
                toastError(t("instanceIcon.saveError"), error);
              },
            });
          }}
        />
      </SettingsSection>
      {canEditMeta && (
        <InstanceMetadataSection
          key={instanceInfo.id}
          instanceId={instanceInfo.id}
        />
      )}
    </SettingsContent>
  );
}

function InstanceMetadataSection({ instanceId }: { instanceId: string }) {
  const { t } = useTranslation("instance");
  const transport = use(TransportContext);
  const adapter = useMemo<MetadataAdapter | null>(() => {
    if (transport === null) return null;
    const service = createRpcClient(InstanceService, transport);
    return {
      mutationKey: ["instance", "metadata", instanceId],
      load: async (signal) =>
        (
          await Effect.runPromise(
            service.getInstanceMetadata({ instanceId }, { signal }),
          )
        ).metadata,
      set: (entry) =>
        Effect.runPromise(
          service.setInstanceMetadataEntry({
            instanceId,
            ...entry,
            value: jsonToValue(entry.value),
          }),
        ),
      delete: (entry) =>
        Effect.runPromise(
          service.deleteInstanceMetadataEntry({ instanceId, ...entry }),
        ),
    };
  }, [transport, instanceId]);

  return (
    <SettingsSection
      title={t("instanceMetadata.title")}
      description={t("instanceMetadata.description")}
    >
      <MetadataEditor adapter={adapter} />
    </SettingsSection>
  );
}

import type { JsonValue } from "@bufbuild/protobuf";
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useRouteContext,
  useRouterState,
} from "@tanstack/react-router";
import {
  ClipboardCopyIcon,
  ExternalLinkIcon,
  GlobeIcon,
  PowerIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { use, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ContextMenuPortal } from "@/components/context-menu-portal.tsx";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu.tsx";
import { ExternalLink } from "@/components/external-link.tsx";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card.tsx";
import {
  SettingsContent,
  SettingSwitchLayout,
} from "@/components/settings/setting-layout.tsx";
import { FieldContent, FieldLabel } from "@/components/ui/field.tsx";
import { Switch } from "@/components/ui/switch.tsx";
import type {
  ServerPlugin,
  SettingsDefinition,
  SettingsPage,
} from "@/generated/soulfire/common_pb";
import { useContextMenu } from "@/hooks/use-context-menu.ts";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard.ts";
import { useSettingSaveError } from "@/hooks/use-setting-save-error.ts";
import { DemoReadOnlyError } from "@/lib/instance-mutations.ts";
import { settingMutationOptions } from "@/lib/setting-mutation-options.ts";
import type { BaseSettings } from "@/lib/types.ts";
import {
  getSettingValue,
  openExternalUrl,
  updateBotConfigEntry,
  updateInstanceConfigEntry,
  updateServerConfigEntry,
} from "@/lib/utils.tsx";
import DynamicIcon from "./dynamic-icon";

function PluginInfoCardContent(props: {
  settingsEntry: SettingsPage;
  plugin: ServerPlugin;
  link: ReactNode;
  enabledValue: boolean;
  onEnabledChange: (value: boolean) => void;
  cardSize?: "default" | "sm" | undefined;
  settingsUrl?: string | undefined;
  note?: string | undefined;
}) {
  const { t } = useTranslation("common");
  const navigate = useNavigate();
  const { contextMenu, handleContextMenu, dismiss, menuRef } =
    useContextMenu<null>();
  const copyToClipboard = useCopyToClipboard();
  // On the plugin's own settings page the page heading already names it, so
  // it renders as a settings row without the title and the links back to
  // that page.
  const onOwnPage = useRouterState({
    select: (state) =>
      props.settingsUrl !== undefined &&
      state.location.pathname === props.settingsUrl,
  });
  const settingsUrl = onOwnPage ? undefined : props.settingsUrl;
  const switchId = useId();

  const enableLabel = t("pluginCard.enable", {
    name: props.settingsEntry.pageName,
  });
  const metaLine = <PluginMetaLine plugin={props.plugin} />;
  const note = props.note && (
    <output className="block text-xs text-muted-foreground">
      {props.note}
    </output>
  );

  return (
    <>
      {onOwnPage ? (
        // On its own page, the plugin header is the first settings row, so it
        // shares the width and layout of the settings below it.
        <SettingsContent>
          <div
            onContextMenu={(e) => {
              handleContextMenu(e, null);
            }}
          >
            <SettingSwitchLayout
              title={
                <FieldContent>
                  <FieldLabel htmlFor={switchId}>{enableLabel}</FieldLabel>
                  <p className="text-sm whitespace-pre-line text-muted-foreground">
                    {props.plugin.description}
                  </p>
                  {metaLine}
                  {note}
                </FieldContent>
              }
              control={
                <Switch
                  id={switchId}
                  checked={props.enabledValue}
                  onCheckedChange={props.onEnabledChange}
                />
              }
            />
          </div>
        </SettingsContent>
      ) : (
        <Card
          {...(props.cardSize && { size: props.cardSize })}
          onContextMenu={(e) => {
            handleContextMenu(e, null);
          }}
        >
          <CardHeader>
            <div className="flex flex-row items-start justify-between gap-3">
              {props.link}
              <Switch
                aria-label={enableLabel}
                checked={props.enabledValue}
                onCheckedChange={props.onEnabledChange}
              />
            </div>
            <CardDescription className="whitespace-pre-line">
              {props.plugin.description}
            </CardDescription>
            {metaLine}
            {note}
            {settingsUrl && props.enabledValue && (
              <Button
                className="mt-2 w-fit"
                size="sm"
                variant="outline"
                nativeButton={false}
                render={<Link to={settingsUrl} />}
              >
                <SlidersHorizontalIcon data-icon="inline-start" />
                {t("pluginCard.configure")}
              </Button>
            )}
          </CardHeader>
        </Card>
      )}
      {contextMenu && (
        <ContextMenuPortal
          onClose={dismiss}
          x={contextMenu.position.x}
          y={contextMenu.position.y}
          menuRef={menuRef}
        >
          <DropdownMenuItem
            onClick={() => {
              props.onEnabledChange(!props.enabledValue);
              dismiss();
            }}
          >
            <PowerIcon />
            {props.enabledValue
              ? t("contextMenu.plugin.disable")
              : t("contextMenu.plugin.enable")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {settingsUrl && (
            <>
              <DropdownMenuItem
                onClick={() => {
                  void navigate({ to: settingsUrl });
                  dismiss();
                }}
              >
                <ExternalLinkIcon />
                {t("contextMenu.plugin.openSettings")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem
            onClick={() => {
              void copyToClipboard(props.settingsEntry.pageName);
              dismiss();
            }}
          >
            <ClipboardCopyIcon />
            {t("contextMenu.plugin.copyPluginName")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              void copyToClipboard(props.plugin.version);
              dismiss();
            }}
          >
            <ClipboardCopyIcon />
            {t("contextMenu.plugin.copyVersion")}
          </DropdownMenuItem>
          {props.plugin.website && (
            <DropdownMenuItem
              onClick={() => {
                openExternalUrl(props.plugin.website);
                dismiss();
              }}
            >
              <GlobeIcon />
              {t("contextMenu.plugin.openWebsite")}
            </DropdownMenuItem>
          )}
        </ContextMenuPortal>
      )}
    </>
  );
}

function PluginMetaLine(props: { plugin: ServerPlugin }) {
  const { t } = useTranslation("common");
  return (
    <p className="mt-1 text-xs text-muted-foreground select-text">
      {t("pluginCard.meta", {
        version: props.plugin.version,
        author: props.plugin.author,
        license: props.plugin.license,
      })}
      {props.plugin.website && (
        <>
          {" "}
          <ExternalLink
            href={props.plugin.website}
            className="inline-flex items-center underline underline-offset-3"
          >
            {t("pluginCard.website", {
              website: props.plugin.website,
            })}
          </ExternalLink>
        </>
      )}
    </p>
  );
}

function PluginCardTitle(props: { settingsEntry: SettingsPage }) {
  return (
    <CardTitle className="flex flex-row items-center gap-2 text-base">
      <DynamicIcon
        className="size-5 shrink-0"
        name={props.settingsEntry.iconId}
      />
      {/* The lazy icon replaces its fallback before this sibling. Keep the
          anchor an element so page translators cannot swap it out. */}
      <span>{props.settingsEntry.pageName}</span>
    </CardTitle>
  );
}

function usePluginEnabledState(
  settingsEntry: SettingsPage,
  profile: BaseSettings,
  settingsDefinitions: SettingsDefinition[],
) {
  const enabledIdentifier = settingsEntry.enabledIdentifier;
  const enabledDefinition = useMemo(
    () =>
      settingsDefinitions.find(
        (def) =>
          def.id?.key === enabledIdentifier?.key &&
          def.id?.namespace === enabledIdentifier?.namespace,
      ),
    [settingsDefinitions, enabledIdentifier],
  );
  const enabledValue = useMemo(
    () => getSettingValue(profile, enabledDefinition) === true,
    [profile, enabledDefinition],
  );
  const onSaveError = useSettingSaveError(
    enabledDefinition,
    enabledIdentifier
      ? `${enabledIdentifier.namespace}:${enabledIdentifier.key}`
      : settingsEntry.id,
  );
  return { enabledIdentifier, enabledValue, onSaveError };
}

export function InstancePluginInfoCard(props: {
  settingsEntry: SettingsPage;
  plugin: ServerPlugin;
  /** Explains a state change that the surrounding list does not show yet. */
  note?: string | undefined;
}) {
  const instanceInfoQueryOptions = useRouteContext({
    from: "/_dashboard/instance/$instance",
    select: (context) => context.instanceInfoQueryOptions,
  });
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const profile = instanceInfo.profile;
  const transport = use(TransportContext);
  const queryClient = useQueryClient();

  const { enabledIdentifier, enabledValue, onSaveError } =
    usePluginEnabledState(
      props.settingsEntry,
      profile,
      instanceInfo.settingsDefinitions,
    );

  const setEnabledMutation = useMutation({
    ...settingMutationOptions(
      { type: "instance", instanceId: instanceInfo.id },
      enabledIdentifier?.namespace ?? props.settingsEntry.id,
      enabledIdentifier?.key ?? "enabled",
      "toggle",
    ),
    mutationFn: async (value: JsonValue) => {
      if (!enabledIdentifier) return;
      // The shared mutation handler explains that the demo does not save.
      if (!transport) throw DemoReadOnlyError.make({});
      await updateInstanceConfigEntry(
        enabledIdentifier.namespace,
        enabledIdentifier.key,
        value,
        instanceInfo,
        transport,
        queryClient,
        instanceInfoQueryOptions.queryKey,
      );
    },
    onError: onSaveError,
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: instanceInfoQueryOptions.queryKey,
      });
    },
  });

  return (
    <PluginInfoCardContent
      settingsEntry={props.settingsEntry}
      plugin={props.plugin}
      enabledValue={enabledValue}
      onEnabledChange={setEnabledMutation.mutate}
      note={props.note}
      settingsUrl={`/instance/${instanceInfo.id}/settings/${props.settingsEntry.id}`}
      link={
        <Link
          to="/instance/$instance/settings/$pageId"
          params={{
            instance: instanceInfo.id,
            pageId: props.settingsEntry.id,
          }}
          search={{}}
        >
          <PluginCardTitle settingsEntry={props.settingsEntry} />
        </Link>
      }
    />
  );
}

export function BotPluginInfoCard(props: {
  settingsEntry: SettingsPage;
  plugin: ServerPlugin;
  botConfig: BaseSettings;
  instanceId: string;
  botId: string;
  cardSize?: "default" | "sm" | undefined;
  instanceInfoQueryKey: readonly unknown[];
  settingsDefinitions: SettingsDefinition[];
}) {
  const transport = use(TransportContext);
  const queryClient = useQueryClient();

  const { enabledIdentifier, enabledValue, onSaveError } =
    usePluginEnabledState(
      props.settingsEntry,
      props.botConfig,
      props.settingsDefinitions,
    );

  const setEnabledMutation = useMutation({
    ...settingMutationOptions(
      { type: "bot", instanceId: props.instanceId, botId: props.botId },
      enabledIdentifier?.namespace ?? props.settingsEntry.id,
      enabledIdentifier?.key ?? "enabled",
      "toggle",
    ),
    mutationFn: async (value: JsonValue) => {
      if (!enabledIdentifier) return;
      // The shared mutation handler explains that the demo does not save.
      if (!transport) throw DemoReadOnlyError.make({});
      await updateBotConfigEntry(
        enabledIdentifier.namespace,
        enabledIdentifier.key,
        value,
        props.instanceId,
        props.botId,
        transport,
        queryClient,
        props.instanceInfoQueryKey,
      );
    },
    onError: onSaveError,
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: props.instanceInfoQueryKey,
      });
    },
  });

  return (
    <PluginInfoCardContent
      settingsEntry={props.settingsEntry}
      plugin={props.plugin}
      cardSize={props.cardSize}
      enabledValue={enabledValue}
      onEnabledChange={setEnabledMutation.mutate}
      link={<PluginCardTitle settingsEntry={props.settingsEntry} />}
    />
  );
}

export function ServerPluginInfoCard(props: {
  settingsEntry: SettingsPage;
  plugin: ServerPlugin;
}) {
  const serverInfoQueryOptions = useRouteContext({
    from: "/_dashboard/user/admin",
    select: (context) => context.serverInfoQueryOptions,
  });
  const { data: serverInfo } = useSuspenseQuery(serverInfoQueryOptions);
  const profile = serverInfo.profile;
  const transport = use(TransportContext);
  const queryClient = useQueryClient();

  const { enabledIdentifier, enabledValue, onSaveError } =
    usePluginEnabledState(
      props.settingsEntry,
      profile,
      serverInfo.settingsDefinitions,
    );

  const setEnabledMutation = useMutation({
    ...settingMutationOptions(
      { type: "server" },
      enabledIdentifier?.namespace ?? props.settingsEntry.id,
      enabledIdentifier?.key ?? "enabled",
      "toggle",
    ),
    mutationFn: async (value: JsonValue) => {
      if (!enabledIdentifier) return;
      // The shared mutation handler explains that the demo does not save.
      if (!transport) throw DemoReadOnlyError.make({});
      await updateServerConfigEntry(
        enabledIdentifier.namespace,
        enabledIdentifier.key,
        value,
        transport,
        queryClient,
        serverInfoQueryOptions.queryKey,
      );
    },
    onError: onSaveError,
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: serverInfoQueryOptions.queryKey,
      });
    },
  });

  return (
    <PluginInfoCardContent
      settingsEntry={props.settingsEntry}
      plugin={props.plugin}
      enabledValue={enabledValue}
      onEnabledChange={setEnabledMutation.mutate}
      settingsUrl={`/user/admin/settings/${props.settingsEntry.id}`}
      link={
        <Link
          to="/user/admin/settings/$pageId"
          params={{
            pageId: props.settingsEntry.id,
          }}
          search={{}}
        >
          <PluginCardTitle settingsEntry={props.settingsEntry} />
        </Link>
      }
    />
  );
}

import { ProviderUnavailable } from "@/components/providers/provider-unavailable";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, useLocation, useRouteContext } from "@tanstack/react-router";
import {
  ChevronRightIcon,
  ListFilterIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import {
  type ReactNode,
  use,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useCommandPalette } from "@/components/command-palette-context.ts";
import {
  createSettingsRegistry,
  SettingsRegistryContext,
} from "@/components/providers/settings-registry-context.tsx";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import { SettingStatusRow } from "@/components/settings/setting-status-row.tsx";
import {
  SettingsContent,
  SettingsIndex,
  SettingsSection,
} from "@/components/settings/setting-layout.tsx";
import { SettingTypeRenderer } from "@/components/settings/setting-type-renderer.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible.tsx";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group.tsx";
import {
  type SettingsDefinition,
  type SettingsEntryIdentifier,
  type SettingsPage,
  StringSetting_InputType,
} from "@/generated/soulfire/common_pb";
import { useSettingValueMutation } from "@/hooks/use-setting-value-mutation.ts";
import {
  focusSettingElement,
  getSettingLabel,
  isFocusedSetting,
  type SettingFocus,
} from "@/lib/settings-focus";
import { settingScopeKey, type SettingTarget } from "@/lib/operation-scope.ts";
import { type SettingSave, saveSetting } from "@/components/setting-atoms.ts";
import { settingDestination } from "@/lib/command-palette.ts";
import {
  filterSettingsEntries,
  findSettingsOnOtherPages,
  splitSettingsEntries,
  groupSettingsEntries,
} from "@/lib/settings-discovery.ts";
import type { BaseSettings } from "@/lib/types.ts";
import { isChangedFromDefault } from "@/lib/setting-default-value.ts";
import { stringifyJson } from "@/lib/json.ts";
import { cn, getSettingValue } from "@/lib/utils.tsx";

/** True when the setting's control needs the full content width. */
function isWideSetting(type: SettingsDefinition["type"]): boolean {
  return (
    type.case === "stringList" ||
    type.case === "minMax" ||
    (type.case === "string" &&
      type.value.inputType === StringSetting_InputType.TEXTAREA)
  );
}

/** Settings pages edit project or server settings. Bot overrides use the account dialog. */
type SettingsPageTarget = Exclude<SettingTarget, { type: "bot" }>;

interface SettingFieldProps {
  updateConfigEntry: SettingSave;
  config: BaseSettings;
  mutationTarget: SettingsPageTarget;
  persisted: boolean;
}

/**
 * Component that renders a setting field by its identifier.
 * This is the main component for mounting settings anywhere in the UI.
 * It looks up the setting definition from context and handles value management.
 */
function SettingField(
  props: SettingFieldProps & {
    definition: SettingsDefinition | undefined;
    namespace: string;
    settingKey: string;
    focused?: boolean;
    /** Changes on each jump to a setting, so a repeated jump focuses again. */
    focusRequest?: string | undefined;
  },
) {
  const { definition } = props;
  const fieldRef = useRef<HTMLDivElement>(null);
  // The focus request this field already handled, or undefined.
  const handledRequest = useRef<string | null | undefined>(undefined);
  const focusRequest = props.focusRequest ?? null;
  useEffect(() => {
    if (!props.focused) {
      // Focus again when a later navigation points at this setting.
      handledRequest.current = undefined;
      return undefined;
    }
    if (
      definition &&
      fieldRef.current &&
      handledRequest.current !== focusRequest
    ) {
      return focusSettingElement(fieldRef.current, () => {
        handledRequest.current = focusRequest;
      });
    }
    return undefined;
  }, [props.focused, focusRequest, definition]);
  const storedValue = useMemo(
    () => getSettingValue(props.config, definition),
    [props.config, definition],
  );
  const setting = useSettingValueMutation({
    definition,
    target: props.mutationTarget,
    namespace: props.namespace,
    settingKey: props.settingKey,
    storedValue,
    persisted: props.persisted,
    save: props.updateConfigEntry,
  });

  if (!definition) {
    return null;
  }

  return (
    <div
      ref={fieldRef}
      tabIndex={props.focused ? -1 : undefined}
      role={props.focused ? "group" : undefined}
      aria-label={props.focused ? getSettingLabel(definition) : undefined}
      data-setting-focused={props.focused || undefined}
      data-changed={
        isChangedFromDefault(definition, setting.value) ? "true" : undefined
      }
      className={cn(
        "group/setting flex min-w-0 flex-col has-[>[data-slot=setting-status]]:gap-2",
        props.focused &&
          "scroll-mt-4 rounded-sm outline-2 outline-offset-8 outline-ring",
      )}
    >
      <SettingTypeRenderer
        settingType={definition.type}
        value={setting.value}
        pending={setting.pending}
        changeCallback={setting.changeCallback}
      />
      <SettingStatusRow
        definition={definition}
        value={setting.value}
        status={setting.status}
        persisted={props.persisted}
        onReset={setting.reset}
        underControl={!isWideSetting(definition.type)}
      />
    </div>
  );
}

function SettingFieldById(
  props: SettingFieldProps & {
    settingId: SettingsEntryIdentifier;
    focused: boolean;
    focusRequest: string | undefined;
  },
) {
  const { settingId, ...rest } = props;
  const registry = use(SettingsRegistryContext);
  if (!registry) return <ProviderUnavailable name="settings" />;
  const definition = registry.getDefinition(settingId);
  return (
    <SettingField
      {...rest}
      definition={definition}
      namespace={settingId.namespace}
      settingKey={settingId.key}
    />
  );
}

/**
 * Component that renders a setting field by namespace and key strings.
 * Convenience wrapper around SettingField for when you have separate strings.
 */
function SettingFieldByKey(
  props: SettingFieldProps & { namespace: string; settingKey: string },
) {
  const registry = use(SettingsRegistryContext);
  if (!registry) return <ProviderUnavailable name="settings" />;
  const definition = registry.getDefinitionByKey(
    props.namespace,
    props.settingKey,
  );
  return <SettingField {...props} definition={definition} />;
}

/** One project setting, saved to the project config. */
export function InstanceSettingFieldByKey(props: {
  namespace: string;
  settingKey: string;
}) {
  const queryClient = useQueryClient();
  const instanceInfoQueryOptions = useRouteContext({
    from: "/_dashboard/instance/$instance",
    select: (context) => context.instanceInfoQueryOptions,
  });
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const persisted = use(TransportContext) !== null;
  const settingsRegistry = useMemo(
    () => createSettingsRegistry(instanceInfo.settingsDefinitions),
    [instanceInfo.settingsDefinitions],
  );
  const target = { type: "instance", instanceId: instanceInfo.id } as const;

  return (
    <SettingsRegistryContext.Provider value={settingsRegistry}>
      <SettingFieldByKey
        key={settingScopeKey(target, props.namespace, props.settingKey)}
        {...props}
        config={instanceInfo.profile}
        updateConfigEntry={saveSetting(queryClient, target)}
        persisted={persisted}
        mutationTarget={target}
      />
    </SettingsRegistryContext.Provider>
  );
}

export interface DisabledSettingId {
  namespace: string;
  key: string;
}

const NO_DISABLED_IDS: readonly DisabledSettingId[] = [];

export function ClientSettingsPageComponent({
  data,
  updateConfigEntry,
  config,
  mutationTarget,
  disabledIds = NO_DISABLED_IDS,
  definitions,
  allPages,
  persisted,
  linkToPage,
  focusSetting,
  focusRequest,
}: {
  data: SettingsPage;
  updateConfigEntry: SettingSave;
  config: BaseSettings;
  mutationTarget: SettingsPageTarget;
  disabledIds?: readonly DisabledSettingId[] | undefined;
  definitions: readonly SettingsDefinition[];
  allPages?: readonly SettingsPage[];
  persisted: boolean;
  linkToPage?: (page: SettingsPage, label: ReactNode) => ReactNode;
  focusSetting?: SettingFocus | undefined;
  /** Changes on each jump to a setting, so a repeated jump focuses again. */
  focusRequest?: string | undefined;
}) {
  const { t } = useTranslation("common");
  const openCommandPalette = useCommandPalette();
  const [query, setQuery] = useState("");
  // The filter stays visible while it has text, so no field is hidden silently.
  const [filterOpen, setFilterOpen] = useState(false);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFilterFocus = useRef(false);
  useEffect(() => {
    if (filterOpen || !restoreFilterFocus.current) return;
    restoreFilterFocus.current = false;
    filterButtonRef.current?.focus();
  }, [filterOpen]);
  const closeFilter = () => {
    restoreFilterFocus.current = true;
    setQuery("");
    setFilterOpen(false);
  };
  const enabledIdentifier = data.enabledIdentifier;
  const visibleEntries = useMemo(() => {
    const hidden = [...disabledIds];
    if (enabledIdentifier) hidden.push(enabledIdentifier);
    return data.entries.filter(
      (entryId) =>
        !hidden.some(
          (id) => entryId.namespace === id.namespace && entryId.key === id.key,
        ),
    );
  }, [data.entries, disabledIds, enabledIdentifier]);
  const matches = useMemo(
    () => filterSettingsEntries(visibleEntries, definitions, query),
    [visibleEntries, definitions, query],
  );
  const { common, advanced } = useMemo(
    () => splitSettingsEntries(data.id, matches),
    [data.id, matches],
  );
  const otherPages = useMemo(
    () =>
      allPages
        ? findSettingsOnOtherPages(data.id, allPages, definitions, query)
        : [],
    [allPages, data.id, definitions, query],
  );
  const searching = query.trim() !== "";
  const pageId = useId();
  // Section ids for the index links. React ids contain characters that a
  // URL fragment would have to escape.
  const anchorPrefix = `settings-${pageId.replaceAll(/[^\w-]/gu, "")}`;
  const renderEntry = (entryId: SettingsEntryIdentifier) => (
    <SettingFieldById
      key={settingScopeKey(mutationTarget, entryId.namespace, entryId.key)}
      settingId={entryId}
      mutationTarget={mutationTarget}
      updateConfigEntry={updateConfigEntry}
      config={config}
      persisted={persisted}
      focused={isFocusedSetting(entryId, focusSetting)}
      focusRequest={focusRequest}
    />
  );

  const sections = groupSettingsEntries(data.id, common);
  const named = sections.some((section) => section.id !== "other");
  const sectionTitle = (id: string) => {
    if (id !== "other") return t(`settingsPage.sections.${id}.title`);
    return named ? t("settingsPage.otherSection") : undefined;
  };
  const advancedOpen =
    searching ||
    advanced.some((entry) => isFocusedSetting(entry, focusSetting));
  // Pages with several titled sections get an index on wide screens.
  const indexEntries = named
    ? [
        ...sections.map((section) => ({
          id: section.id,
          title: sectionTitle(section.id),
          target: `${anchorPrefix}-${section.id}`,
        })),
        ...(advanced.length > 0
          ? [
              {
                id: "advanced",
                title: t("settingsPage.advanced"),
                target: `${anchorPrefix}-advanced`,
              },
            ]
          : []),
      ]
    : [];

  return (
    <div className="flex w-full min-w-0 items-start gap-10">
      <SettingsContent>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 flex-1 basis-64 text-xs text-muted-foreground">
            <span>{t(`settingsPage.scope.${mutationTarget.type}`)}</span>{" "}
            <span>
              {t(
                persisted
                  ? "settingsPage.autoSave"
                  : "settingsPage.demoNotSaved",
              )}
            </span>
          </p>
          {filterOpen ? (
            <InputGroup className="w-full sm:w-xs">
              <InputGroupAddon>
                <ListFilterIcon />
              </InputGroupAddon>
              <InputGroupInput
                // A search input adds its own clear button next to ours.
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- type="search" would add a second clear button
                role="searchbox"
                autoFocus
                aria-label={t("settingsPage.filter")}
                placeholder={t("settingsPage.filterPlaceholder")}
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || event.nativeEvent.isComposing)
                    return;
                  // Escape clears the text first, then closes the filter.
                  event.preventDefault();
                  event.stopPropagation();
                  if (query) setQuery("");
                  else closeFilter();
                }}
              />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  size="icon-xs"
                  aria-label={t("settingsPage.closeFilter")}
                  onClick={closeFilter}
                >
                  <XIcon />
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          ) : (
            <Button
              ref={filterButtonRef}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setFilterOpen(true);
              }}
            >
              <ListFilterIcon data-icon="inline-start" />
              {t("settingsPage.filter")}
            </Button>
          )}
        </div>
        {matches.length === 0 && searching && (
          <div className="flex flex-wrap items-center gap-3">
            <output className="block text-sm text-muted-foreground">
              {t("settingsPage.noMatches", { query: query.trim() })}
            </output>
            {openCommandPalette && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  openCommandPalette({ search: query.trim() });
                }}
              >
                <SearchIcon data-icon="inline-start" />
                {t("settingsPage.searchEverywhere")}
              </Button>
            )}
          </div>
        )}
        {otherPages.length > 0 && linkToPage && (
          <p className="text-sm text-muted-foreground">
            {t("settingsPage.otherPages")}{" "}
            {otherPages.map(({ page, count }, index) => (
              <span key={page.id}>
                {index > 0 && ", "}
                {linkToPage(page, `${page.pageName} (${count})`)}
              </span>
            ))}
          </p>
        )}
        {sections.map((section) => (
          <SettingsSection
            key={section.id}
            id={`${anchorPrefix}-${section.id}`}
            title={sectionTitle(section.id)}
            description={
              section.id === "other"
                ? undefined
                : t(`settingsPage.sections.${section.id}.description`)
            }
          >
            {section.entries.map((entryId) => renderEntry(entryId))}
          </SettingsSection>
        ))}
        {advanced.length > 0 &&
          (advancedOpen ? (
            <SettingsSection
              id={`${anchorPrefix}-advanced`}
              title={t("settingsPage.advanced")}
            >
              {advanced.map((entryId) => renderEntry(entryId))}
            </SettingsSection>
          ) : (
            <Collapsible id={`${anchorPrefix}-advanced`}>
              <CollapsibleTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    className="group/advanced"
                  />
                }
              >
                <ChevronRightIcon
                  data-icon="inline-start"
                  className="group-data-panel-open/advanced:rotate-90"
                />
                {t("settingsPage.advanced", { count: advanced.length })}
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <SettingsSection>
                  {advanced.map((entryId) => renderEntry(entryId))}
                </SettingsSection>
              </CollapsibleContent>
            </Collapsible>
          ))}
      </SettingsContent>
      {indexEntries.length > 1 && !searching && (
        <SettingsIndex entries={indexEntries} />
      )}
    </div>
  );
}

export function InstanceSettingsPageComponent({
  data,
  disabledIds,
  focusSetting,
}: {
  data: SettingsPage;
  disabledIds?: readonly DisabledSettingId[] | undefined;
  focusSetting?: SettingFocus | undefined;
}) {
  const queryClient = useQueryClient();
  const instanceInfoQueryOptions = useRouteContext({
    from: "/_dashboard/instance/$instance",
    select: (context) => context.instanceInfoQueryOptions,
  });
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const transport = use(TransportContext);
  const profile = instanceInfo.profile;
  const focusRequest = useLocation({
    select: (location) => location.state.settingFocusRequest,
  });
  const settingsRegistry = useMemo(
    () => createSettingsRegistry(instanceInfo.settingsDefinitions),
    [instanceInfo.settingsDefinitions],
  );
  return (
    <SettingsRegistryContext.Provider value={settingsRegistry}>
      <ClientSettingsPageComponent
        key={stringifyJson([instanceInfo.id, data.id])}
        data={data}
        focusSetting={focusSetting}
        focusRequest={focusRequest}
        mutationTarget={{ type: "instance", instanceId: instanceInfo.id }}
        updateConfigEntry={saveSetting(queryClient, {
          type: "instance",
          instanceId: instanceInfo.id,
        })}
        config={profile}
        disabledIds={disabledIds}
        definitions={instanceInfo.settingsDefinitions}
        allPages={instanceInfo.instanceSettings}
        persisted={transport !== null}
        linkToPage={(page, label) => (
          <Link
            className="underline underline-offset-3"
            {...settingDestination(
              { kind: "project", id: instanceInfo.id },
              page.id,
            )}
          >
            {label}
          </Link>
        )}
      />
    </SettingsRegistryContext.Provider>
  );
}

export function AdminSettingsPageComponent({
  data,
  focusSetting,
}: {
  data: SettingsPage;
  focusSetting?: SettingFocus | undefined;
}) {
  const queryClient = useQueryClient();
  const serverInfoQueryOptions = useRouteContext({
    from: "/_dashboard/user/admin",
    select: (context) => context.serverInfoQueryOptions,
  });
  const { data: serverInfo } = useSuspenseQuery(serverInfoQueryOptions);
  const serverConfig = serverInfo.profile;
  const transport = use(TransportContext);
  const focusRequest = useLocation({
    select: (location) => location.state.settingFocusRequest,
  });
  const settingsRegistry = useMemo(
    () => createSettingsRegistry(serverInfo.settingsDefinitions),
    [serverInfo.settingsDefinitions],
  );
  return (
    <SettingsRegistryContext.Provider value={settingsRegistry}>
      <ClientSettingsPageComponent
        key={data.id}
        data={data}
        focusSetting={focusSetting}
        focusRequest={focusRequest}
        mutationTarget={{ type: "server" }}
        updateConfigEntry={saveSetting(queryClient, { type: "server" })}
        config={serverConfig}
        definitions={serverInfo.settingsDefinitions}
        allPages={serverInfo.serverSettings}
        persisted={transport !== null}
        linkToPage={(page, label) => (
          <Link
            className="underline underline-offset-3"
            to="/user/admin/settings/$pageId"
            params={{ pageId: page.id }}
          >
            {label}
          </Link>
        )}
      />
    </SettingsRegistryContext.Provider>
  );
}

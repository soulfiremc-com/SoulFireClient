import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { toFormSchema } from "@/lib/form-validation";
import { Schema } from "effect";

import { useForm } from "@tanstack/react-form";
import {
  useQueryClient,
  useQuery,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ClipboardCopyIcon,
  EditIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  SquareIcon,
  Trash2Icon,
  WorkflowIcon,
  ZapIcon,
} from "lucide-react";
import { use, useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { GroupPill } from "@/components/group-pill.tsx";
import {
  createScriptAtom,
  createScriptFromTemplateAtom,
  deleteScriptAtom,
  pauseScriptAtom,
  pendingScriptTargetAtom,
  resumeScriptAtom,
} from "@/components/script-action-atoms.ts";
import { ContextMenuPortal } from "@/components/context-menu-portal.tsx";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu.tsx";
import InstancePageLayout from "@/components/nav/instance/instance-page-layout.tsx";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog.tsx";
import { Field, FieldLabel } from "@/components/ui/field.tsx";
import { Input } from "@/components/ui/input.tsx";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.tsx";
import { SFTimeAgo } from "@/components/sf-timeago.tsx";
import type { ScriptInfo } from "@/generated/soulfire/script_pb";
import { ScriptTemplatePicker } from "@/components/script-editor/ScriptTemplatePicker.tsx";
import { useContextMenu } from "@/hooks/use-context-menu.ts";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard.ts";
import i18n from "@/lib/i18n";
import { staticRouteChrome } from "@/lib/route-title.ts";
import {
  filterScripts,
  nodeTypesQueryOptions,
  SCRIPT_SORTS,
  SCRIPT_STATE_FILTERS,
  type ScriptSort,
  type ScriptStateFilter,
  scriptListQueryOptions,
} from "@/lib/script-service.ts";
import {
  isTemplateSupported,
  SCRIPT_TEMPLATES,
} from "@/lib/script-templates.ts";
import { timestampToDate } from "@/lib/utils.tsx";
import { generateN } from "@/lib/generate-n.ts";
import { isOneOf } from "@/lib/is-one-of";

const createScriptSchema = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
});

export const Route = createFileRoute("/_dashboard/instance/$instance/scripts")({
  beforeLoad: () =>
    staticRouteChrome(() => i18n.t("common:pageName.instanceScripts"), {
      kind: "dynamic",
      name: "scroll-text",
    }),
  component: InstanceScripts,
});

// The page layout shows the heading, so only the scripts wait for data.
function ScriptsPageSkeleton() {
  return (
    <div className="container flex size-full grow flex-col gap-4">
      {/* Script cards grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {generateN(3).map((item) => (
          <div key={item} className="rounded-lg border p-4">
            <div className="flex flex-col gap-3">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-2">
                  <Skeleton className="size-5" />
                  <Skeleton className="h-5 w-28" />
                </div>
                <Skeleton className="h-5 w-16" />
              </div>
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-16" />
              <div className="flex items-center gap-2">
                <Skeleton className="h-8 flex-1" />
                <Skeleton className="size-8" />
                <Skeleton className="size-8" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function InstanceScripts() {
  const { t } = useTranslation("common");
  const { t: tInstance } = useTranslation("instance");

  return (
    <InstancePageLayout
      extraCrumbs={[
        {
          id: "extensions",
          content: t("breadcrumbs.extensions"),
        },
      ]}
      pageName={t("pageName.instanceScripts")}
      pageDescription={tInstance("scripts.description")}
      pageActions={<CreateScriptDialog />}
      loadingSkeleton={<ScriptsPageSkeleton />}
    >
      <Content />
    </InstancePageLayout>
  );
}

function Content() {
  const { t } = useTranslation("common");
  const { t: tInstance } = useTranslation("instance");
  const { instance: instanceId } = Route.useParams();
  const { instanceInfoQueryOptions } = Route.useRouteContext();
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const transport = use(TransportContext);

  // Fetch scripts from server
  const { data: scriptsData } = useSuspenseQuery(
    scriptListQueryOptions(transport, instanceId),
  );
  const scripts = scriptsData.scripts;

  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState<ScriptStateFilter>("all");
  const [sort, setSort] = useState<ScriptSort>("edited");
  const deferredSearch = useDeferredValue(search);
  const visibleScripts = useMemo(
    () => filterScripts(scripts, deferredSearch, stateFilter, sort),
    [scripts, deferredSearch, stateFilter, sort],
  );
  const sortItems = SCRIPT_SORTS.map((value) => ({
    value,
    label: tInstance(`scripts.sort.${value}`),
  }));
  const [deleteTarget, setDeleteTarget] = useState<ScriptInfo | null>(null);

  const openScript = (scriptId: string | undefined) => {
    if (scriptId === undefined) return;
    void navigate({
      to: "/instance/$instance/script/$scriptId",
      params: { instance: instanceId, scriptId },
    });
  };
  // A template starts off so that nothing happens before the user reviews it.
  const templateAtom = createScriptFromTemplateAtom(instanceId);
  const createFromTemplate = useAtomSet(templateAtom);
  const templatePending = useAtomValue(templateAtom).waiting;
  const { data: nodeTypesData } = useQuery(nodeTypesQueryOptions(transport));
  const templates = useMemo(
    () =>
      SCRIPT_TEMPLATES.filter((template) =>
        isTemplateSupported(template, nodeTypesData?.nodeTypes ?? []),
      ),
    [nodeTypesData?.nodeTypes],
  );

  const deleteAtom = deleteScriptAtom(instanceId);
  const deleteScript = useAtomSet(deleteAtom);
  const deletePending = useAtomValue(deleteAtom).waiting;
  const deletingScriptId = useAtomValue(
    pendingScriptTargetAtom({ instanceId, action: "delete" }),
  );
  const resumeScript = useAtomSet(resumeScriptAtom(instanceId));
  const pauseScript = useAtomSet(pauseScriptAtom(instanceId));
  const resumingScriptId = useAtomValue(
    pendingScriptTargetAtom({ instanceId, action: "resume" }),
  );
  const pausingScriptId = useAtomValue(
    pendingScriptTargetAtom({ instanceId, action: "pause" }),
  );

  const { contextMenu, handleContextMenu, dismiss, menuRef } =
    useContextMenu<ScriptInfo>();
  const copyToClipboard = useCopyToClipboard();

  const handleDeleteScript = () => {
    if (!deleteTarget) {
      return;
    }

    deleteScript({ queryClient, scriptId: deleteTarget.id });
    setDeleteTarget(null);
  };

  const togglingScriptId = resumingScriptId ?? pausingScriptId;

  // The demo has no server. Open an unsaved editor so visitors can still try it.
  const openDemoEditor = () => {
    toast.info(t("commandPalette.feedback.demo"));
    void navigate({
      to: "/instance/$instance/script/$scriptId",
      params: { instance: instanceId, scriptId: "new" },
    });
  };

  const handleTogglePaused = (scriptId: string, isPaused: boolean) => {
    if (togglingScriptId === scriptId) return;
    if (isPaused) {
      resumeScript({ queryClient, scriptId });
    } else {
      pauseScript({ queryClient, scriptId });
    }
  };

  return (
    <div className="container flex w-full grow flex-col gap-8">
      {/* Scripts Grid */}
      {scripts.length === 0 ? (
        <>
          {/* The header already offers a blank script, so this section only
              appears when there are templates to pick from. */}
          {templates.length > 0 && (
            <section
              aria-labelledby="script-first-use-title"
              className="flex max-w-5xl flex-col gap-3"
            >
              <div className="flex flex-col gap-1">
                <h3
                  id="script-first-use-title"
                  className="text-base font-semibold"
                >
                  {tInstance("scripts.noScripts")}
                </h3>
                <p className="text-sm text-muted-foreground">
                  {tInstance("scripts.noScriptsDescription")}
                </p>
              </div>
              <ScriptTemplatePicker
                templates={templates}
                disabled={templatePending}
                onPick={(template) => {
                  if (!transport) {
                    openDemoEditor();
                    return;
                  }
                  createFromTemplate({
                    queryClient,
                    template,
                    onCreated: openScript,
                  });
                }}
              />
            </section>
          )}
          <section
            aria-labelledby={
              templates.length === 0 ? "script-empty-title" : undefined
            }
            className="flex max-w-5xl flex-col gap-4 border-t pt-6"
          >
            {templates.length === 0 && (
              <div className="flex flex-col gap-1">
                <h3 id="script-empty-title" className="text-base font-semibold">
                  {tInstance("scripts.empty.title")}
                </h3>
                <p className="text-sm text-muted-foreground">
                  {tInstance("scripts.empty.description")}
                </p>
              </div>
            )}
            {/* Explains the terms once. The editor toolbar repeats it later. */}
            <dl className="grid gap-3 sm:grid-cols-3">
              {(["saved", "on", "run"] as const).map((term) => (
                <div key={term} className="flex flex-col gap-1">
                  <dt className="text-sm font-semibold">
                    {tInstance(`scripts.lifecycle.${term}.term`)}
                  </dt>
                  <dd className="text-sm text-muted-foreground">
                    {tInstance(`scripts.lifecycle.${term}.description`)}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </>
      ) : (
        <>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <InputGroup className="max-w-sm min-w-56 flex-1">
              <InputGroupAddon>
                <SearchIcon className="text-muted-foreground" />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={tInstance("scripts.searchPlaceholder")}
                placeholder={tInstance("scripts.searchPlaceholder")}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
              />
            </InputGroup>
            <ToggleGroup
              aria-label={tInstance("scripts.filterLabel")}
              variant="outline"
              size="sm"
              value={[stateFilter]}
              onValueChange={(value) => {
                const next = value[0];
                if (isOneOf(next, SCRIPT_STATE_FILTERS)) setStateFilter(next);
              }}
            >
              {SCRIPT_STATE_FILTERS.map((filter) => (
                <ToggleGroupItem key={filter} value={filter}>
                  {tInstance(`scripts.filter.${filter}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Select
              value={sort}
              onValueChange={(value) => {
                if (value) setSort(value);
              }}
              items={sortItems}
            >
              <SelectTrigger
                size="sm"
                aria-label={tInstance("scripts.sort.label")}
                className="sm:ml-auto"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sortItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {visibleScripts.length === 0 ? (
            <output className="block text-sm text-muted-foreground">
              {tInstance("scripts.noMatches")}
            </output>
          ) : (
            <div className="flex flex-col gap-6">
              {(["on", "off"] as const).map((group) => {
                const groupScripts = visibleScripts.filter(
                  (script) => script.paused === (group === "off"),
                );
                if (groupScripts.length === 0) return null;
                return (
                  <section
                    key={group}
                    aria-label={tInstance(`scripts.filter.${group}`)}
                    className="flex flex-col gap-3"
                  >
                    <GroupPill
                      level={3}
                      icon={group === "on" ? ZapIcon : SquareIcon}
                      iconClassName={
                        group === "on"
                          ? "text-success-emphasis"
                          : "text-muted-foreground"
                      }
                      label={tInstance(`scripts.filter.${group}`)}
                      total={groupScripts.length}
                    />
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                      {groupScripts.map((script) => (
                        <ScriptCard
                          key={script.id}
                          script={script}
                          instanceId={instanceInfo.id}
                          onDelete={() => {
                            setDeleteTarget(script);
                          }}
                          onTogglePaused={(isPaused) => {
                            handleTogglePaused(script.id, isPaused);
                          }}
                          isDeleting={deletingScriptId === script.id}
                          isToggling={togglingScriptId === script.id}
                          onContextMenu={(e) => {
                            handleContextMenu(e, script);
                          }}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </>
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
              void navigate({
                to: "/instance/$instance/script/$scriptId",
                params: {
                  instance: instanceId,
                  scriptId: contextMenu.data.id,
                },
              });
              dismiss();
            }}
          >
            <EditIcon />
            {tInstance("scripts.contextMenu.edit")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              handleTogglePaused(contextMenu.data.id, contextMenu.data.paused);
              dismiss();
            }}
          >
            {contextMenu.data.paused ? <PlayIcon /> : <SquareIcon />}
            <span>
              {contextMenu.data.paused
                ? tInstance("scripts.contextMenu.resume")
                : tInstance("scripts.contextMenu.pause")}
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              void copyToClipboard(contextMenu.data.name);
              dismiss();
            }}
          >
            <ClipboardCopyIcon />
            {tInstance("scripts.contextMenu.copyScriptName")}
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              void copyToClipboard(contextMenu.data.id);
              dismiss();
            }}
          >
            <ClipboardCopyIcon />
            {tInstance("scripts.contextMenu.copyScriptId")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => {
              setDeleteTarget(contextMenu.data);
              dismiss();
            }}
          >
            <Trash2Icon />
            {tInstance("scripts.contextMenu.delete")}
          </DropdownMenuItem>
        </ContextMenuPortal>
      )}
      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <Trash2Icon />
            </AlertDialogMedia>
            <AlertDialogTitle>
              {tInstance("scripts.deleteDialog.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget
                ? tInstance("scripts.deleteDialog.description", {
                    name: deleteTarget.name,
                  })
                : tInstance("scripts.deleteDialog.descriptionUnnamed")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletePending}>
              {t("cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={handleDeleteScript}
              disabled={deletePending}
            >
              {tInstance("scripts.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Creates a blank script. In the demo, it opens an unsaved editor instead. */
function CreateScriptDialog() {
  const { t } = useTranslation("common");
  const { t: tInstance } = useTranslation("instance");
  const { instance: instanceId } = Route.useParams();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const transport = use(TransportContext);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);

  const createAtom = createScriptAtom(instanceId);
  const createScript = useAtomSet(createAtom);
  const createPending = useAtomValue(createAtom).waiting;

  const form = useForm({
    defaultValues: {
      name: "",
      description: "",
    },
    validators: {
      onSubmit: toFormSchema(createScriptSchema),
    },
    onSubmit: ({ value }) => {
      if (!transport) {
        openDemoEditor();
        return;
      }
      createScript({
        queryClient,
        ...value,
        onCreated: (scriptId) => {
          setIsCreateDialogOpen(false);
          if (scriptId === undefined) return;
          void navigate({
            to: "/instance/$instance/script/$scriptId",
            params: { instance: instanceId, scriptId },
          });
        },
      });
    },
  });

  // The demo has no server. Open an unsaved editor so visitors can still try it.
  const openDemoEditor = () => {
    toast.info(t("commandPalette.feedback.demo"));
    setIsCreateDialogOpen(false);
    void navigate({
      to: "/instance/$instance/script/$scriptId",
      params: { instance: instanceId, scriptId: "new" },
    });
  };

  return (
    <Dialog open={isCreateDialogOpen} onOpenChange={setIsCreateDialogOpen}>
      <DialogTrigger render={<Button className="gap-2" />}>
        <PlusIcon data-icon="inline-start" />
        {tInstance("scripts.createScript")}
      </DialogTrigger>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{tInstance("scripts.createScriptTitle")}</DialogTitle>
            <DialogDescription>
              {tInstance("scripts.createScriptDescription")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4 py-4">
            <form.Field name="name">
              {(field) => {
                const isInvalid =
                  field.state.meta.isTouched && !field.state.meta.isValid;
                return (
                  <Field data-invalid={isInvalid}>
                    <FieldLabel htmlFor={field.name}>
                      {tInstance("scripts.scriptName")}
                    </FieldLabel>
                    <Input
                      id={field.name}
                      name={field.name}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => {
                        field.handleChange(e.target.value);
                      }}
                      placeholder={tInstance("scripts.scriptNamePlaceholder")}
                      aria-invalid={isInvalid}
                    />
                  </Field>
                );
              }}
            </form.Field>
            <form.Field name="description">
              {(field) => {
                const isInvalid =
                  field.state.meta.isTouched && !field.state.meta.isValid;
                return (
                  <Field data-invalid={isInvalid}>
                    <FieldLabel htmlFor={field.name}>
                      {tInstance("scripts.scriptDescription")}
                    </FieldLabel>
                    <Textarea
                      id={field.name}
                      name={field.name}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => {
                        field.handleChange(e.target.value);
                      }}
                      placeholder={tInstance(
                        "scripts.scriptDescriptionPlaceholder",
                      )}
                      rows={3}
                      aria-invalid={isInvalid}
                    />
                  </Field>
                );
              }}
            </form.Field>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setIsCreateDialogOpen(false);
              }}
            >
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={createPending}>
              {tInstance("scripts.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface ScriptCardProps {
  script: ScriptInfo;
  instanceId: string;
  onDelete: () => void;
  onTogglePaused: (isPaused: boolean) => void;
  isDeleting: boolean;
  isToggling: boolean;
  onContextMenu: (e: React.MouseEvent) => void;
}

function ScriptCard({
  script,
  instanceId,
  onDelete,
  onTogglePaused,
  isDeleting,
  isToggling,
  onContextMenu,
}: ScriptCardProps) {
  const { t: tInstance } = useTranslation("instance");

  // Get paused state from script entity
  const isPaused = script.paused;

  return (
    <Card
      className="group relative transition-colors hover:bg-muted/50"
      onContextMenu={onContextMenu}
    >
      <CardHeader className="pb-2">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <WorkflowIcon className="size-5 text-muted-foreground" />
            <CardTitle>{script.name}</CardTitle>
          </div>
          {isPaused ? (
            <Badge variant="secondary">{tInstance("scripts.paused")}</Badge>
          ) : (
            <Badge variant="outline-success" className="gap-1.5">
              <ZapIcon aria-hidden="true" className="size-3" />
              {tInstance("scripts.running")}
            </Badge>
          )}
        </div>
        <CardDescription className="line-clamp-2">
          {script.description || tInstance("scripts.noDescription")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {script.updatedAt && (
          <p className="text-xs text-muted-foreground">
            {tInstance("scripts.edited")}{" "}
            <SFTimeAgo date={timestampToDate(script.updatedAt)} />
          </p>
        )}
        <div className="mt-3 flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="flex-1 gap-1.5"
            nativeButton={false}
            render={
              <Link
                to="/instance/$instance/script/$scriptId"
                params={{ instance: instanceId, scriptId: script.id }}
              />
            }
          >
            <EditIcon data-icon="inline-start" />
            {tInstance("scripts.edit")}
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => {
              onTogglePaused(isPaused);
            }}
            disabled={isToggling}
            title={
              isPaused
                ? tInstance("scripts.resume")
                : tInstance("scripts.pause")
            }
            aria-label={
              isPaused
                ? tInstance("scripts.resume")
                : tInstance("scripts.pause")
            }
          >
            {isPaused ? (
              <PlayIcon className="size-4" />
            ) : (
              <SquareIcon className="size-4" />
            )}
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={onDelete}
            disabled={isDeleting}
            title={tInstance("scripts.delete")}
            aria-label={tInstance("scripts.delete")}
          >
            <Trash2Icon className="size-4" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

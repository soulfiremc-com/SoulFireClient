import { ProviderUnavailable } from "@/components/providers/provider-unavailable";
import { forkApp } from "@/lib/runtime";
import { useAtomAction } from "@/hooks/use-atom-action";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { Effect, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";

import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import {
  Link,
  useNavigate,
  useParams,
  useRouteContext,
} from "@tanstack/react-router";
import { saveAs } from "file-saver";
import {
  ChevronsUpDownIcon,
  DownloadIcon,
  FileIcon,
  FolderIcon,
  HomeIcon,
  PlusIcon,
  TrashIcon,
  UploadIcon,
} from "lucide-react";
import { type RefObject, Suspense, use, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { formatBotFleetSummary } from "@/components/format-bot-fleet-summary.ts";
import { useCreateInstanceContext } from "@/components/dialog/create-instance-context.ts";
import DynamicIcon from "@/components/dynamic-icon.tsx";
import {
  deleteInstanceAtom,
  importProfileAtom,
  pickDesktopProfileAtom,
  readBrowserFile,
  readDesktopFile,
  readDesktopProfile,
  readProfileAtom,
  saveDesktopProfileAtom,
} from "@/components/instance-action-atoms.ts";
import { SystemInfoContext } from "@/components/providers/system-info-context.tsx";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.tsx";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import {
  GlobalPermission,
  InstancePermission,
} from "@/generated/soulfire/common_pb";
import { isDesktopApp } from "@/lib/desktop.ts";
import { toastDemoReadOnly } from "@/lib/error-toast.ts";
import { createTextBlob } from "@/lib/download.ts";
import { PROJECT_SHORTCUT_LIMIT } from "@/lib/keyboard-shortcuts";
import { formatShortcut } from "@/lib/platform.ts";
import {
  type ProfileFileError,
  serializeProfileFile,
} from "@/lib/profile-file.ts";
import type { ProfileRoot } from "@/lib/types.ts";
import { hasGlobalPermission, hasInstancePermission } from "@/lib/utils.tsx";

function SidebarInstanceButton() {
  const { t } = useTranslation("common");
  const instanceInfoQueryOptions = useRouteContext({
    from: "/_dashboard/instance/$instance",
    select: (context) => context.instanceInfoQueryOptions,
  });
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);

  const fleetSummary = formatBotFleetSummary(t, instanceInfo.botSummary);
  const totalBots = instanceInfo.botSummary?.totalBots ?? 0;
  const fleetStatus =
    totalBots === 0
      ? t("instanceSidebar.fleetStatusEmpty")
      : t("instanceSidebar.fleetStatus", {
          online: instanceInfo.botSummary?.onlineBots ?? 0,
          count: totalBots,
        });
  return (
    <DropdownMenuTrigger
      render={
        <SidebarMenuButton
          size="lg"
          className="data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground"
          tooltip={`${instanceInfo.friendlyName} | ${fleetSummary}`}
        />
      }
    >
      <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
        <DynamicIcon name={instanceInfo.icon} className="size-4" />
      </div>
      <div className="grid flex-1 text-left text-sm/tight">
        <span className="max-w-64 truncate font-semibold">
          {instanceInfo.friendlyName}
        </span>
        <span className="truncate text-xs" title={fleetSummary}>
          {fleetStatus}
        </span>
      </div>
      <ChevronsUpDownIcon className="ml-auto" />
    </DropdownMenuTrigger>
  );
}

function SidebarInstanceButtonSkeleton() {
  return (
    <DropdownMenuTrigger
      render={
        <SidebarMenuButton
          size="lg"
          className="data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground"
        />
      }
    >
      <Skeleton className="relative flex size-8 shrink-0 overflow-hidden" />
      <div className="grid flex-1 gap-2">
        <Skeleton className="h-3 w-32" />
        <Skeleton className="h-3 w-12" />
      </div>
      <ChevronsUpDownIcon className="ml-auto" />
    </DropdownMenuTrigger>
  );
}

function InstanceList() {
  const instanceListQueryOptions = useRouteContext({
    from: "/_dashboard",
    select: (context) => context.instanceListQueryOptions,
  });
  const { data: instanceList } = useSuspenseQuery(instanceListQueryOptions);

  return (
    <>
      {instanceList.instances.map((instance, index) => (
        <DropdownMenuItem
          key={instance.id}
          render={
            <Link to="/instance/$instance" params={{ instance: instance.id }} />
          }
        >
          <DynamicIcon name={instance.icon} className="size-4 shrink-0" />
          <span>{instance.friendlyName}</span>
          {isDesktopApp() && index < PROJECT_SHORTCUT_LIMIT && (
            <DropdownMenuShortcut>
              {formatShortcut(`Ctrl+${index + 1}`)}
            </DropdownMenuShortcut>
          )}
        </DropdownMenuItem>
      ))}
    </>
  );
}

function InstanceListSkeleton() {
  return (
    <DropdownMenuItem>
      <Skeleton className="size-4" />
      <Skeleton className="h-3 w-32" />
    </DropdownMenuItem>
  );
}

interface PendingProfileImport {
  fileName: string;
  profile: ProfileRoot;
}

/** Reads and parses a profile file, then asks before it replaces the config. */
type RequestProfileImport = (
  fileName: string,
  readFile: Effect.Effect<string, ProfileFileError>,
) => void;

function useProfileImport() {
  const queryClient = useQueryClient();
  const instanceInfoQueryOptions = useRouteContext({
    from: "/_dashboard/instance/$instance",
    select: (context) => context.instanceInfoQueryOptions,
  });
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const setProfile = useAtomSet(importProfileAtom(instanceInfo.id));

  return {
    instanceInfo,
    importProfile: (profile: ProfileRoot) => {
      setProfile({
        queryClient,
        instanceInfoQueryKey: instanceInfoQueryOptions.queryKey,
        profile,
      });
    },
  };
}

function InstanceProfileFileInput({
  inputRef,
  onRequestImport,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onRequestImport: RequestProfileImport;
}) {
  return (
    <input
      ref={inputRef}
      type="file"
      accept=".json"
      className="hidden"
      onChange={(event) => {
        const file = event.currentTarget.files?.item(0);
        event.currentTarget.value = "";
        if (!file) return;
        onRequestImport(file.name, readBrowserFile(file));
      }}
    />
  );
}

function InstanceActionButtons({
  onLoadProfile,
  onRequestImport,
}: {
  onLoadProfile: () => void;
  onRequestImport: RequestProfileImport;
}) {
  const { t } = useTranslation("common");
  const instanceInfoQueryOptions = useRouteContext({
    from: "/_dashboard/instance/$instance",
    select: (context) => context.instanceInfoQueryOptions,
  });
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const profile = instanceInfo.profile;
  const systemInfo = use(SystemInfoContext);
  const pickProfile = useAtomAction(pickDesktopProfileAtom);
  const saveProfile = useAtomSet(saveDesktopProfileAtom);
  const requestPicked = (selected: string | undefined) => {
    if (selected === undefined) return;
    onRequestImport(
      selected.split(/[\\/]/u).at(-1) ?? selected,
      readDesktopFile(selected),
    );
  };
  // Importing replaces every setting, account, and proxy in the project.
  const canImport = hasInstancePermission(
    instanceInfo,
    InstancePermission.UPDATE_INSTANCE_CONFIG,
  );

  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel className="max-w-64 truncate text-xs text-muted-foreground">
          {instanceInfo.friendlyName}
        </DropdownMenuLabel>
        {!canImport ? null : isDesktopApp() && systemInfo ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <UploadIcon className="size-4" />
              {t("instanceSidebar.loadProfile")}
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent>
                {systemInfo.availableProfiles.length > 0 && (
                  <>
                    {systemInfo.availableProfiles.map((file) => (
                      <DropdownMenuItem
                        key={file}
                        onClick={() => {
                          onRequestImport(file, readDesktopProfile(file));
                        }}
                      >
                        <FileIcon className="size-4" />
                        {file}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuItem
                  onClick={() => {
                    forkApp(
                      pickProfile(undefined).pipe(
                        Effect.flatten,
                        Effect.flatMap((selected) =>
                          Effect.sync(() => {
                            requestPicked(selected);
                          }),
                        ),
                      ),
                    );
                  }}
                >
                  <FolderIcon className="size-4" />
                  {t("instanceSidebar.loadFromFile")}
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
        ) : (
          <DropdownMenuItem onClick={onLoadProfile}>
            <UploadIcon className="size-4" />
            {t("instanceSidebar.loadProfile")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onClick={() => {
            const result = serializeProfileFile(profile);
            if (Option.isNone(result)) {
              toast.error(t("instanceSidebar.profileSaveError"));
              return;
            }
            const data = result.value;
            if (isDesktopApp()) {
              saveProfile(data);
            } else {
              saveAs(
                createTextBlob(data, "application/json"),
                "soulfire-configuration.json",
              );
              toast.success(t("instanceSidebar.profileSaved"));
            }
          }}
        >
          <DownloadIcon className="size-4" />
          <span className="flex max-w-64 flex-col gap-1">
            <span>{t("instanceSidebar.saveProfile")}</span>
            <span className="text-xs whitespace-normal text-muted-foreground">
              {t("instanceSidebar.exportWarning")}
            </span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
    </>
  );
}

function InstanceActionButtonsSkeleton() {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel className="max-w-64 truncate text-xs text-muted-foreground">
        <Skeleton className="h-3 w-32" />
      </DropdownMenuLabel>
      <DropdownMenuItem>
        <Skeleton className="size-4" />

        <Skeleton className="h-3 w-32" />
      </DropdownMenuItem>
    </DropdownMenuGroup>
  );
}

export function InstanceSwitcher() {
  const { t } = useTranslation("common");
  const { isMobile } = useSidebar();
  const { instance } = useParams({ from: "/_dashboard/instance/$instance" });
  const instanceProfileInputRef = useRef<HTMLInputElement>(null);
  // The menu unmounts its content when it closes, so the dialogs live outside it.
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [pendingImport, setPendingImport] =
    useState<PendingProfileImport | null>(null);
  const readProfile = useAtomAction(readProfileAtom);
  const requestImport: RequestProfileImport = (fileName, readFile) => {
    // The atom reports a file that cannot be read or parsed.
    const askToImport = (exit: Exit.Exit<ProfileRoot, ProfileFileError>) => {
      if (Exit.isFailure(exit)) return;
      setPendingImport({ fileName, profile: exit.value });
      setImportOpen(true);
    };
    const read = readProfile(readFile);
    forkApp(
      read.pipe(
        Effect.flatMap((exit) =>
          Effect.sync(() => {
            askToImport(exit);
          }),
        ),
      ),
    );
  };

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        {!isDesktopApp() && (
          <InstanceProfileFileInput
            inputRef={instanceProfileInputRef}
            onRequestImport={requestImport}
          />
        )}
        <DropdownMenu>
          <Suspense fallback={<SidebarInstanceButtonSkeleton />}>
            <SidebarInstanceButton />
          </Suspense>
          <DropdownMenuContent
            className="w-(--anchor-width) min-w-56 rounded-lg"
            align="start"
            side={isMobile ? "bottom" : "right"}
            sideOffset={4}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                {t("instanceSidebar.instancesGroup")}
              </DropdownMenuLabel>
              <Suspense fallback={<InstanceListSkeleton />}>
                <InstanceList />
              </Suspense>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link to="/user" />}>
              <HomeIcon className="size-4" />
              {t("instanceSidebar.backToDashboard")}
            </DropdownMenuItem>
            <Suspense>
              <CreateInstanceButton />
            </Suspense>
            <DropdownMenuSeparator />
            <Suspense fallback={<InstanceActionButtonsSkeleton />}>
              <InstanceActionButtons
                onLoadProfile={() => instanceProfileInputRef.current?.click()}
                onRequestImport={requestImport}
              />
            </Suspense>
            <Suspense>
              <DeleteInstanceMenuItem
                onSelect={() => {
                  setDeleteOpen(true);
                }}
              />
            </Suspense>
          </DropdownMenuContent>
        </DropdownMenu>
        <Suspense>
          <DeleteInstanceDialog
            key={instance}
            open={deleteOpen}
            onOpenChange={setDeleteOpen}
          />
        </Suspense>
        <Suspense>
          <ImportProfileDialog
            key={instance}
            pending={pendingImport}
            open={importOpen}
            onOpenChange={setImportOpen}
          />
        </Suspense>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function ImportProfileDialog({
  pending,
  open,
  onOpenChange,
}: {
  pending: PendingProfileImport | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("common");
  const { instanceInfo, importProfile } = useProfileImport();

  return (
    <AlertDialog open={open && pending !== null} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia>
            <UploadIcon />
          </AlertDialogMedia>
          <AlertDialogTitle>
            {t("dialog.importConfiguration.title")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("dialog.importConfiguration.description", {
              file: pending?.fileName ?? "",
              name: instanceInfo.friendlyName,
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              onOpenChange(false);
              if (!pending) return;
              // The atom reports the result. A demo write shows the demo notice.
              importProfile(pending.profile);
            }}
          >
            {t("dialog.importConfiguration.confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function CreateInstanceButton() {
  const { t } = useTranslation("common");
  const clientDataQueryOptions = useRouteContext({
    from: "/_dashboard",
    select: (context) => context.clientDataQueryOptions,
  });
  const { data: clientInfo } = useSuspenseQuery(clientDataQueryOptions);
  const createDialog = useCreateInstanceContext();

  if (!hasGlobalPermission(clientInfo, GlobalPermission.CREATE_INSTANCE)) {
    return null;
  }

  if (!createDialog) return <ProviderUnavailable name="create" />;
  const { openCreateInstance } = createDialog;
  return (
    <DropdownMenuItem onClick={openCreateInstance}>
      <PlusIcon className="size-4" />
      {t("instanceSidebar.createInstance")}
    </DropdownMenuItem>
  );
}

function useDeletableInstance() {
  const instanceInfoQueryOptions = useRouteContext({
    from: "/_dashboard/instance/$instance",
    select: (context) => context.instanceInfoQueryOptions,
  });
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  return {
    instanceInfo,
    canDelete: hasInstancePermission(
      instanceInfo,
      InstancePermission.DELETE_INSTANCE,
    ),
  };
}

function DeleteInstanceMenuItem({ onSelect }: { onSelect: () => void }) {
  const { t } = useTranslation("common");
  const { canDelete } = useDeletableInstance();
  if (!canDelete) return null;

  return (
    <DropdownMenuItem onClick={onSelect}>
      <TrashIcon />
      {t("instanceSidebar.deleteInstance")}
    </DropdownMenuItem>
  );
}

function DeleteInstanceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("common");
  const instanceListQueryOptions = useRouteContext({
    from: "/_dashboard",
    select: (context) => context.instanceListQueryOptions,
  });
  const transport = use(TransportContext);
  const { instanceInfo, canDelete } = useDeletableInstance();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const deleteAtom = deleteInstanceAtom(instanceInfo.id);
  const deletePending = AsyncResult.isWaiting(useAtomValue(deleteAtom));
  const deleteInstance = useAtomAction(deleteAtom);
  // Leave the project only after the server deleted it. The promise settles
  // even when the project layout unmounted this dialog, which happens once
  // its next poll finds the project gone.
  const leaveDeleted = (exit: Exit.Exit<void, unknown>) => {
    if (Exit.isFailure(exit)) return;
    onOpenChange(false);
    void navigate({ to: "/user" });
  };

  if (!canDelete) return null;

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!deletePending) onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia>
            <TrashIcon />
          </AlertDialogMedia>
          <AlertDialogTitle>
            {t("dialog.deleteInstance.title")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("dialog.deleteInstance.description", {
              name: instanceInfo.friendlyName,
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deletePending}>
            {t("dialog.createInstance.form.cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={deletePending}
            onClick={() => {
              if (transport === null) {
                onOpenChange(false);
                toastDemoReadOnly();
                return;
              }
              forkApp(
                deleteInstance({
                  queryClient,
                  instanceListQueryKey: instanceListQueryOptions.queryKey,
                }).pipe(
                  Effect.flatMap((exit) =>
                    Effect.sync(() => {
                      leaveDeleted(exit);
                    }),
                  ),
                ),
              );
            }}
          >
            {t("instanceSidebar.deleteInstance")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

import { localStorageOrUndefined } from "@/lib/browser-storage";
import { forkApp } from "@/lib/runtime";
import { useAtomAction } from "@/hooks/use-atom-action";
import { type QueryKey, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Effect, Exit } from "effect";
import { use, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { createFirstProjectAtom } from "@/components/instance-action-atoms.ts";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import {
  firstProjectStorageKey,
  hasCreatedFirstProject,
  markFirstProjectCreated,
  shouldCreateFirstProject,
} from "@/lib/first-project.ts";
import { getServerType } from "@/lib/web-rpc.ts";

/**
 * Creates the first project on a new local server and opens it, where the
 * setup guide takes over. Returns true while that project is being created.
 */
export function useFirstProject({
  instanceCount,
  canCreate,
  installationId,
  userId,
  instanceListQueryKey,
}: {
  instanceCount: number;
  canCreate: boolean;
  installationId: string | undefined;
  userId: string;
  instanceListQueryKey: QueryKey;
}): boolean {
  const { t } = useTranslation("common");
  const transport = use(TransportContext);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const storageKey = firstProjectStorageKey(installationId, userId);
  const shouldCreate = shouldCreateFirstProject({
    serverType: getServerType(),
    instanceCount,
    canCreate,
    demo: transport === null,
    alreadyCreated: hasCreatedFirstProject(
      localStorageOrUndefined(),
      storageKey,
    ),
  });

  const createFirstProject = useAtomAction(createFirstProjectAtom);
  const [failed, setFailed] = useState(false);

  // Strict Mode runs effects twice, and one server should get one project.
  const requested = useRef(false);
  useEffect(() => {
    if (!shouldCreate || requested.current) return;
    requested.current = true;
    // Try once only. On failure the empty page still offers the create button.
    markFirstProjectCreated(localStorageOrUndefined(), storageKey);
    forkApp(
      createFirstProject({
        queryClient,
        instanceListQueryKey,
        friendlyName: t("firstProject.name"),
      }).pipe(
        Effect.flatMap((exit) =>
          Effect.sync(() => {
            if (Exit.isFailure(exit)) {
              setFailed(true);
              return;
            }
            if (exit.value !== undefined)
              void navigate({
                to: "/instance/$instance",
                params: { instance: exit.value.id },
              });
          }),
        ),
      ),
    );
  }, [
    createFirstProject,
    instanceListQueryKey,
    navigate,
    queryClient,
    shouldCreate,
    storageKey,
    t,
  ]);

  return shouldCreate && !failed;
}

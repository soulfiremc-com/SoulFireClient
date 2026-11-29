import { ConnectError } from "@connectrpc/connect";
import {
  type QueryKey,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Effect } from "effect";
import { usePostHog } from "posthog-js/react";
import { use, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import { InstanceService } from "@/generated/soulfire/instance_pb";
import {
  firstProjectStorageKey,
  hasCreatedFirstProject,
  markFirstProjectCreated,
  shouldCreateFirstProject,
} from "@/lib/first-project.ts";
import { isPostHogConfigured } from "@/lib/posthog.ts";
import { createRpcClient } from "@/lib/rpc";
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
  const posthog = usePostHog();
  const storageKey = firstProjectStorageKey(installationId, userId);
  const shouldCreate = shouldCreateFirstProject({
    serverType: getServerType(),
    instanceCount,
    canCreate,
    demo: transport === null,
    alreadyCreated: hasCreatedFirstProject(localStorage, storageKey),
  });

  const { mutate, isError } = useMutation({
    mutationKey: ["instance", "create", "first-run"],
    mutationFn: async () => {
      if (transport === null)
        throw new Error("Demo mode cannot create projects");
      return Effect.runPromise(
        createRpcClient(InstanceService, transport).createInstance({
          friendlyName: t("firstProject.name"),
        }),
      );
    },
    onSuccess: async (created) => {
      markFirstProjectCreated(localStorage, storageKey);
      if (isPostHogConfigured) {
        posthog.capture("instance_created", { source: "first_run" });
      }
      await queryClient.invalidateQueries({ queryKey: instanceListQueryKey });
      await navigate({
        to: "/instance/$instance",
        params: { instance: created.id },
      });
    },
    onError: (error) => {
      // Try once only. The empty page still offers the create button.
      markFirstProjectCreated(localStorage, storageKey);
      console.error(error);
      toast.error(t("firstProject.error"), {
        description: ConnectError.from(error).rawMessage,
      });
    },
  });

  // Strict Mode runs effects twice, and one server should get one project.
  const requested = useRef(false);
  useEffect(() => {
    if (!shouldCreate || requested.current) return;
    requested.current = true;
    mutate();
  }, [shouldCreate, mutate]);

  return shouldCreate && !isError;
}

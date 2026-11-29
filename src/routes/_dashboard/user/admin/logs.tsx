import { create } from "@bufbuild/protobuf";
import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { LockIcon } from "lucide-react";
import UserPageLayout from "@/components/nav/user/user-page-layout";
import { TerminalComponent } from "@/components/terminal.tsx";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { GlobalPermission } from "@/generated/soulfire/common_pb";
import {
  GlobalLogScopeSchema,
  type LogScope,
  LogScopeSchema,
} from "@/generated/soulfire/logs_pb";
import i18n from "@/lib/i18n";
import { staticRouteChrome } from "@/lib/route-title.ts";
import { hasGlobalPermission } from "@/lib/utils.tsx";

export const Route = createFileRoute("/_dashboard/user/admin/logs")({
  beforeLoad: () =>
    staticRouteChrome(() => i18n.t("common:pageName.logs"), {
      kind: "dynamic",
      name: "logs",
    }),
  component: Logs,
});

function LogsSkeleton() {
  return (
    <div className="flex min-h-80 flex-1 flex-col">
      <Skeleton className="w-full flex-1 rounded-lg" />
    </div>
  );
}

function Logs() {
  const { t } = useTranslation("common");

  return (
    <UserPageLayout
      showUserCrumb={false}
      extraCrumbs={[
        {
          id: "admin",
          content: t("breadcrumbs.admin"),
        },
      ]}
      pageName={t("pageName.logs")}
      loadingSkeleton={<LogsSkeleton />}
    >
      <Content />
    </UserPageLayout>
  );
}

function Content() {
  const { t } = useTranslation("common");
  const { clientDataQueryOptions } = Route.useRouteContext();
  const { data: clientData } = useSuspenseQuery(clientDataQueryOptions);
  const logScope = useMemo<LogScope>(
    () =>
      create(LogScopeSchema, {
        scope: {
          case: "global",
          value: create(GlobalLogScopeSchema, {}),
        },
      }),
    [],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {hasGlobalPermission(
        clientData,
        GlobalPermission.GLOBAL_SUBSCRIBE_LOGS,
      ) ? (
        <TerminalComponent scope={logScope} className="min-h-80 flex-1" />
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <LockIcon />
            </EmptyMedia>
            <EmptyTitle>{t("terminal.logsNoPermission.title")}</EmptyTitle>
            <EmptyDescription>
              {t("terminal.logsNoPermission.description")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}

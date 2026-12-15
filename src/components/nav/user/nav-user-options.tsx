import { ProviderUnavailable } from "@/components/providers/provider-unavailable";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, type LinkProps, useRouteContext } from "@tanstack/react-router";
import { Grid2x2Icon, PlusIcon, SettingsIcon, ZapIcon } from "lucide-react";
import { type ReactNode, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { useCreateInstanceContext } from "@/components/dialog/create-instance-context.ts";
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar.tsx";
import { GlobalPermission } from "@/generated/soulfire/common_pb";
import { hasGlobalPermission } from "@/lib/utils.tsx";

type NavLinks = {
  title: string;
  icon: (props: { className: string }) => ReactNode;
  linkProps: LinkProps;
  createInstance?: boolean;
}[];

function CreateInstanceAction() {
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
    <SidebarMenuAction
      onClick={openCreateInstance}
      title={t("userSidebar.createInstance")}
      aria-label={t("userSidebar.createInstance")}
    >
      <PlusIcon />
    </SidebarMenuAction>
  );
}

export function NavUserOptions() {
  const { t } = useTranslation("common");

  const navLinks: NavLinks = [
    {
      title: t("userSidebar.instances"),
      icon: Grid2x2Icon,
      linkProps: {
        to: "/user",
        params: {},
      },
      createInstance: true,
    },
    {
      title: t("userSidebar.access"),
      icon: ZapIcon,
      linkProps: {
        to: "/user/access",
        params: {},
      },
    },
    {
      title: t("userSidebar.settings"),
      icon: SettingsIcon,
      linkProps: {
        to: "/user/settings",
        params: {},
      },
    },
  ];

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{t("userSidebar.userGroup")}</SidebarGroupLabel>
      <SidebarMenu>
        {navLinks.map((item) => (
          <SidebarMenuItem key={item.linkProps.to}>
            <SidebarMenuButton
              tooltip={item.title}
              render={
                <Link
                  activeOptions={{ exact: true, includeSearch: false }}
                  activeProps={{
                    "data-active": true,
                  }}
                  {...item.linkProps}
                />
              }
            >
              <item.icon className="size-4" />
              <span>{item.title}</span>
            </SidebarMenuButton>
            {item.createInstance && (
              <Suspense>
                <CreateInstanceAction />
              </Suspense>
            )}
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}

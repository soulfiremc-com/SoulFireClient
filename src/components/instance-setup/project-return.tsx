import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

export function ProjectReturn({
  instanceId,
  guide,
  ready = false,
}: {
  instanceId: string;
  guide: "setup" | "providers" | "connection";
  ready?: boolean;
}) {
  const { t } = useTranslation("instance");
  return (
    <Button
      variant={ready ? "default" : "secondary"}
      size="sm"
      nativeButton={false}
      render={
        <Link to="/instance/$instance" params={{ instance: instanceId }} />
      }
    >
      <ArrowLeftIcon data-icon="inline-start" />
      {guide === "connection"
        ? t("setup.backToProject")
        : ready
          ? t("setup.review")
          : t("setup.backToSetup")}
    </Button>
  );
}

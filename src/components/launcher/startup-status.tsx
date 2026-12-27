import {
  BoxIcon,
  ChevronRightIcon,
  RotateCcwIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  CheckIcon,
  CircleDashedIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { ExternalLink } from "@/components/external-link.tsx";
import { IntegratedServerProcessOutput } from "@/components/IntegratedServerDiagnostics";
import { Button } from "@/components/ui/button.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible.tsx";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert.tsx";
import {
  launcherHelpUrl,
  type LauncherFailure,
  type LauncherStartupStage,
} from "@/lib/launcher-startup.ts";
import { cn } from "@/lib/utils.tsx";

const STARTUP_STAGES = ["prepare", "start", "connect"] as const;

export function StartupProgress({
  stage,
  operation,
}: {
  stage: LauncherStartupStage;
  operation?: LauncherFailure["operation"] | undefined;
}) {
  const { t } = useTranslation("login");
  const activeIndex = STARTUP_STAGES.indexOf(stage);
  return (
    <ol
      className="flex flex-col gap-3"
      aria-label={t("integrated.progress.label")}
    >
      {STARTUP_STAGES.map((step, index) => {
        const done = index < activeIndex;
        const active = index === activeIndex;
        return (
          <li
            key={step}
            aria-current={active ? "step" : undefined}
            className={cn(
              "flex items-start gap-3",
              !done && !active && "text-muted-foreground",
            )}
          >
            {done ? (
              <CheckIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-success-emphasis"
              />
            ) : active ? (
              <LoaderCircleIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 motion-safe:animate-spin"
              />
            ) : (
              <CircleDashedIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
              />
            )}
            <div className="flex flex-col">
              <span className={cn("text-sm", active && "font-medium")}>
                {t(`integrated.progress.${step}.title`)}
              </span>
              {active && (
                <span className="text-sm text-muted-foreground">
                  {step === "prepare" &&
                  (operation === "runtime" || operation === "server")
                    ? t(`integrated.preparing.${operation}`)
                    : t(`integrated.progress.${step}.description`)}
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function StartupFailureNotice({
  failure,
}: {
  failure: LauncherFailure;
}) {
  const { t, i18n } = useTranslation("login");
  const { kind, operation } = failure;
  return (
    <Alert role="alert">
      <TriangleAlertIcon className="text-destructive" />
      <AlertTitle>{t(`integrated.failure.${kind}.title`)}</AlertTitle>
      <AlertDescription>
        <p>{t(`integrated.operation.${operation}`)}</p>
        <p>
          {kind === "download" && operation === "runtime"
            ? t("integrated.runtimeDownload")
            : t(`integrated.failure.${kind}.description`)}
        </p>
        {kind === "unknown" && (
          <p>
            {t("integrated.diagnosticCode", {
              code: `SF-${operation.toUpperCase()}`,
            })}
          </p>
        )}
        {kind === "download" && operation === "server" && (
          <ExternalLink
            href="https://github.com/soulfiremc-com/SoulFire/releases"
            className="underline"
          >
            {t("integrated.failure.download.manual")}
          </ExternalLink>
        )}
        <ExternalLink
          href={launcherHelpUrl(kind, i18n.resolvedLanguage ?? i18n.language)}
          className="underline"
        >
          {t("integrated.startupHelp")}
        </ExternalLink>
      </AlertDescription>
    </Alert>
  );
}

export function StartupRecovery({
  failure,
  onRetry,
  onConfigure,
  onUseOtherServer,
  disabled = false,
}: {
  failure: LauncherFailure;
  onRetry: () => void;
  onConfigure: () => void;
  onUseOtherServer: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation("login");
  const needsSettings =
    failure.kind === "custom-jar" ||
    failure.kind === "java" ||
    failure.kind === "settings" ||
    (failure.kind === "download" &&
      failure.operation === "server" &&
      !failure.retryable);
  const settings = (
    <Button
      size="sm"
      variant={needsSettings ? "default" : "outline"}
      disabled={disabled}
      onClick={onConfigure}
    >
      <SlidersHorizontalIcon data-icon="inline-start" />
      {t("integrated.changeSettings")}
    </Button>
  );
  return (
    <div className="flex flex-col gap-3">
      <StartupFailureNotice failure={failure} />
      <div className="flex flex-wrap gap-2">
        {needsSettings && settings}
        <Button
          size="sm"
          variant={needsSettings ? "outline" : "default"}
          disabled={disabled}
          onClick={onRetry}
        >
          <RotateCcwIcon data-icon="inline-start" />
          {t(
            failure.canResume === true
              ? "integrated.resume"
              : "integrated.retry",
          )}
        </Button>
        {!needsSettings && settings}
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={onUseOtherServer}
        >
          <ServerIcon data-icon="inline-start" />
          {t("integrated.useExisting")}
        </Button>
      </div>
    </div>
  );
}

export function ProcessDetails() {
  const { t } = useTranslation("login");
  return (
    <Collapsible>
      <CollapsibleTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="group/details w-fit"
          />
        }
      >
        <BoxIcon data-icon="inline-start" />
        {t("integrated.details")}
        <ChevronRightIcon
          data-icon="inline-end"
          className="group-data-panel-open/details:rotate-90"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-3">
        <IntegratedServerProcessOutput />
      </CollapsibleContent>
    </Collapsible>
  );
}

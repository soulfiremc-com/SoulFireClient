import { forkApp } from "@/lib/runtime";
import { externalCall } from "@/lib/external-call";
import { Effect } from "effect";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { LoaderCircleIcon, RotateCwIcon, WifiOffIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useQueryConnectionLost } from "@/hooks/use-query-refresh-failures";
import { isDesktopApp } from "@/lib/desktop.ts";
import { hasLostConnection } from "@/lib/query-refresh-state";
import { getServerType } from "@/lib/web-rpc.ts";

/**
 * Shown above a page when its polls cannot reach the server, for example
 * after the local server stopped. The page keeps its last data, and the user
 * can retry or go back to the start page.
 */
export function ConnectionLostAlert() {
  const { t } = useTranslation("common");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const lost = useQueryConnectionLost();
  const [retrying, setRetrying] = useState(false);
  if (!lost) return null;

  const canRestartLocal = getServerType() === "integrated" && isDesktopApp();

  return (
    <Alert variant="destructive">
      <WifiOffIcon />
      <AlertTitle>{t("error.page.kindTitle.connection")}</AlertTitle>
      <AlertDescription>
        <p>{t("queryStatus.connectionLost")}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={retrying}
            aria-busy={retrying}
            onClick={() => {
              setRetrying(true);
              forkApp(
                externalCall(() =>
                  queryClient.refetchQueries(
                    { type: "active", predicate: hasLostConnection },
                    { cancelRefetch: true },
                  ),
                ).pipe(
                  Effect.catch(() =>
                    Effect.logDebug("Failed to retry the active queries"),
                  ),
                  Effect.ensuring(
                    Effect.sync(() => {
                      setRetrying(false);
                    }),
                  ),
                ),
              );
            }}
          >
            {retrying ? (
              <LoaderCircleIcon
                data-icon="inline-start"
                className="motion-safe:animate-spin"
              />
            ) : (
              <RotateCwIcon data-icon="inline-start" />
            )}
            <span>{t("queryStatus.retryNow")}</span>
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void navigate({
                to: "/",
                replace: true,
                search: canRestartLocal
                  ? { startLocal: "true" }
                  : { configure: "true" },
              })
            }
          >
            {t(
              canRestartLocal
                ? "error.page.restartLocalServer"
                : "error.page.connectionSettings",
            )}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

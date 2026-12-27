import { forkApp } from "@/lib/runtime";
import { useAtomSet } from "@effect/atom-react";
import {
  CancelledError,
  useQueryClient,
  useQueryErrorResetBoundary,
} from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  BugIcon,
  ChevronDownIcon,
  LoaderCircleIcon,
  LogOutIcon,
  RotateCwIcon,
  VenetianMaskIcon,
  WifiOffIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { IntegratedServerSupportActions } from "@/components/IntegratedServerDiagnostics";
import { Button } from "@/components/ui/button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card.tsx";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible.tsx";
import { useDisconnectSession } from "@/hooks/use-disconnect-session.ts";
import { useRepeatingCall } from "@/hooks/use-repeating-call.ts";
import { Console, Effect } from "effect";
import { Atom } from "effect/reactivity";
import { isDesktopApp } from "@/lib/desktop.ts";
import { externalCall } from "@/lib/external-call.ts";
import { getConnectionErrorKind } from "@/lib/connection-errors";
import { isExpectedError } from "@/lib/error-reporting";
import posthog, { isPostHogConfigured } from "@/lib/posthog.ts";
import {
  getServerType,
  isImpersonating,
  stopImpersonation,
} from "@/lib/web-rpc.ts";

const RECONNECT_INTERVAL_MS = 10_000;

/**
 * Clears failed queries and reloads the route. `finish` runs afterwards, also
 * when a step fails, which is logged.
 */
const reloadAfterErrorAtom = Atom.fn(
  ({
    resetQueries,
    invalidate,
    finish,
  }: {
    readonly resetQueries: () => Promise<void>;
    readonly invalidate: () => Promise<void>;
    readonly finish: () => void;
  }) =>
    externalCall(resetQueries).pipe(
      Effect.andThen(externalCall(invalidate)),
      Effect.catch(Console.error),
      Effect.ensuring(Effect.sync(finish)),
    ),
).pipe(Atom.keepAlive);

interface ErrorComponentProps {
  error: Error;
  reset?: () => void;
}

export function ErrorComponent({ error, reset }: ErrorComponentProps) {
  const { t } = useTranslation("common");
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const queryErrorResetBoundary = useQueryErrorResetBoundary();
  const mountedRef = useRef(true);
  const retryingRef = useRef(false);
  const [revalidating, setRevalidating] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const disconnect = useDisconnectSession();
  const errorKind = getConnectionErrorKind(error);
  const canRestartLocal =
    errorKind === "connection" &&
    getServerType() === "integrated" &&
    isDesktopApp();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    queryErrorResetBoundary.reset();
  }, [queryErrorResetBoundary]);

  useEffect(() => {
    // Connection loss, cancellation, and rejected sessions have their own
    // recovery UI. Reporting them would hide real defects in error tracking.
    if (
      isPostHogConfigured &&
      !import.meta.env.DEV &&
      !isExpectedError(error)
    ) {
      posthog.captureException(error);
    }
  }, [error]);

  const runReload = useAtomSet(reloadAfterErrorAtom);
  const reloadPage = useCallback(() => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    setRevalidating(true);
    queryErrorResetBoundary.reset();
    runReload({
      // A boundary reset only permits retries; it does not clear cached query
      // errors. Reset inactive failures too, before the route mounts them again.
      resetQueries: () =>
        queryClient.resetQueries({
          predicate: (query) => query.state.status === "error",
        }),
      invalidate: () => router.invalidate({ sync: true }),
      finish: () => {
        retryingRef.current = false;
        if (mountedRef.current) {
          // Nested CatchBoundary instances are independent of route invalidation.
          // Allow failed queries to retry when their children mount again.
          queryErrorResetBoundary.reset();
          reset?.();
          setRevalidating(false);
        }
      },
    });
  }, [router, queryClient, queryErrorResetBoundary, reset, runReload]);

  const isCancelled = error instanceof CancelledError;
  const autoRetry = isCancelled || errorKind === "connection";

  // A cancelled load is not a failure, so retry it once without user action.
  // A lost connection retries until the server responds again.
  const reconnecting = autoRetry && !isCancelled;
  useEffect(() => {
    if (!autoRetry) return undefined;
    if (isCancelled) {
      reloadPage();
      return undefined;
    }
    globalThis.addEventListener("online", reloadPage);
    return () => {
      globalThis.removeEventListener("online", reloadPage);
    };
  }, [autoRetry, isCancelled, reloadPage]);
  useRepeatingCall(RECONNECT_INTERVAL_MS, reloadPage, reconnecting);

  const hasStack = error.stack && error.stack !== error.message;

  return (
    <div className="flex size-full grow">
      <Card className="m-auto flex max-w-2xl flex-col">
        <CardHeader>
          <CardTitle size="lg" className="flex flex-row gap-1 font-bold">
            {errorKind === "connection" ? (
              <WifiOffIcon className="h-8" />
            ) : (
              <BugIcon className="h-8" />
            )}
            <span>{t(`error.page.kindTitle.${errorKind}`)}</span>
          </CardTitle>
          <CardDescription>
            {t(`error.page.recovery.${errorKind}`)}
          </CardDescription>
          {errorKind === "connection" && (
            <CardDescription>{t("error.page.reconnecting")}</CardDescription>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <Collapsible open={expanded} onOpenChange={setExpanded}>
            <div className="flex flex-col gap-2">
              <p className="wrap-break-word text-destructive select-text">
                {error.message}
              </p>
              {hasStack && (
                <>
                  <CollapsibleTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="sm"
                        className="w-fit gap-1 px-2"
                      />
                    }
                  >
                    <ChevronDownIcon
                      className={`size-4 transition-transform ${expanded ? "rotate-180" : ""}`}
                    />
                    {t("error.page.showDetails")}
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <pre className="max-h-64 overflow-auto rounded-md bg-muted p-3 font-mono text-xs text-muted-foreground select-text">
                      {error.stack}
                    </pre>
                  </CollapsibleContent>
                </>
              )}
            </div>
          </Collapsible>
          {isDesktopApp() && getServerType() === "integrated" && (
            <IntegratedServerSupportActions />
          )}
        </CardContent>
        <CardFooter className="flex flex-wrap gap-2">
          {errorKind !== "unexpected" && (
            <Button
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
          )}
          {isImpersonating() && (
            <Button
              onClick={() => {
                stopImpersonation();
                void navigate({
                  to: "/user",
                  replace: true,
                  reloadDocument: true,
                });
              }}
            >
              <VenetianMaskIcon />
              {t("userSidebar.stopImpersonating")}
            </Button>
          )}
          <Button
            className="w-fit"
            disabled={signingOut}
            aria-busy={signingOut}
            onClick={() => {
              setSigningOut(true);
              forkApp(
                externalCall(() => disconnect()).pipe(
                  Effect.catch(() => Effect.logWarning("Sign out failed")),
                  Effect.ensuring(
                    Effect.sync(() => {
                      if (mountedRef.current) setSigningOut(false);
                    }),
                  ),
                ),
              );
            }}
          >
            {signingOut ? (
              <LoaderCircleIcon className="animate-spin" />
            ) : (
              <LogOutIcon />
            )}
            <span>{t("error.page.logOut")}</span>
          </Button>
          <Button onClick={reloadPage} disabled={revalidating}>
            {revalidating ? (
              <LoaderCircleIcon className="animate-spin" />
            ) : (
              <RotateCwIcon />
            )}
            <span>{t("error.page.reloadPage")}</span>
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}

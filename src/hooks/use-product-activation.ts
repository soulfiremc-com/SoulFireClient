import { Option } from "effect";
import { useQueryClient } from "@tanstack/react-query";
import { use, useEffect } from "react";
import { TransportContext } from "@/components/providers/transport-context";
import { isDesktopApp } from "@/lib/desktop";
import { useAnalyticsConsent } from "@/hooks/use-analytics-consent";
import {
  analyticsConsent,
  captureEvent,
  isPostHogConfigured,
} from "@/lib/posthog";
import {
  createProductActivationTracker,
  watchProductActivation,
} from "@/lib/product-activation";

export function useProductActivation(userId: string, enabled: boolean) {
  const queryClient = useQueryClient();
  const transport = use(TransportContext);
  const consent = useAnalyticsConsent();

  useEffect(() => {
    // Demo fleets and impersonated users must never generate activation events.
    if (
      !enabled ||
      !transport ||
      !userId ||
      !isPostHogConfigured ||
      consent !== "granted"
    )
      return undefined;

    const storage = Option.getOrUndefined(
      Option.liftThrowable(() => globalThis.localStorage)(),
    );

    const tracker = createProductActivationTracker({
      surface: isDesktopApp() ? "desktop" : "web",
      storage,
      capture: (event, properties) => {
        if (analyticsConsent.getStatus() !== "granted") return false;
        return Option.getOrElse(
          Option.liftThrowable(() => captureEvent(event, properties))(),
          () => false,
        );
      },
    });
    tracker.start(userId);

    return watchProductActivation(queryClient, userId, tracker);
  }, [consent, enabled, queryClient, transport, userId]);
}

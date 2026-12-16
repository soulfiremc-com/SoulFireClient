import { Cause, Effect } from "effect";
import { useEffect, useState } from "react";
import { SecureRandom } from "effect/crypto";
import { Atom } from "effect/reactivity";
import { useLatestEffectAtom } from "@/hooks/use-latest-effect.ts";
import { type ProviderHttp, withProviderHttp } from "@/lib/provider-request.ts";

/**
 * Runs a provider task with the provider HTTP client and passes its failure to
 * `report`. An interruption is not a failure, so it is never reported.
 */
export const reportedProviderTask = <A, E, R = never>(
  task: Effect.Effect<A, E, ProviderHttp | R>,
  report: (failure: unknown) => void,
): Effect.Effect<void, never, Exclude<R, ProviderHttp>> =>
  task.pipe(
    withProviderHttp,
    Effect.tapCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : Effect.sync(() => {
            report(Cause.squash(cause));
          }),
    ),
    Effect.catch((error) =>
      Effect.logDebug(
        "Reported provider request failure",
        error instanceof Error ? error.name : typeof error,
      ),
    ),
    Effect.asVoid,
  );

const providerRuntime = Atom.runtime(SecureRandom.layerWebCrypto);
export const makeProviderAtom = () =>
  providerRuntime.fn(
    (effect: Effect.Effect<void, never, SecureRandom.SecureRandom>) => effect,
  );

/**
 * Runs one provider task at a time with the provider HTTP client. A task that
 * starts while another runs is ignored. Unmounting interrupts the running
 * task, and an interrupted task never reports an error.
 */
export function useProviderTask({
  onBusyChange,
  describeError,
}: {
  onBusyChange?: (busy: boolean) => void;
  describeError: (cause: unknown) => string;
}) {
  const {
    running: busy,
    run: start,
    isRunning,
  } = useLatestEffectAtom(makeProviderAtom);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!busy) return undefined;
    onBusyChange?.(true);
    return () => {
      onBusyChange?.(false);
    };
  }, [busy, onBusyChange]);

  function run<A, E>(
    task: Effect.Effect<A, E, ProviderHttp | SecureRandom.SecureRandom>,
  ) {
    // The registry answers before React renders, so a double click cannot
    // start a second paid request.
    if (isRunning()) return;
    setError(null);
    start(
      reportedProviderTask(task, (failure) => {
        setError(describeError(failure));
      }),
    );
  }

  return { busy, error, setError, run };
}

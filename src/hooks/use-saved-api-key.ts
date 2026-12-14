import { useAtomSet } from "@effect/atom-react";
import { Effect } from "effect";
import { Atom } from "effect/reactivity";
import { useEffect, useEffectEvent, useState } from "react";
import {
  forgetApiKey,
  getSavedApiKey,
  saveApiKey,
  type SavedKeyProvider,
} from "@/lib/saved-api-keys.ts";

interface SavedKeyLoad {
  readonly provider: SavedKeyProvider;
  readonly onLoad: (key: string) => void;
}

/**
 * Loads a saved key and reports it when there is one. A new load or
 * unmounting the component interrupts the running one.
 */
const makeSavedKeyLoadAtom = () =>
  Atom.fn(({ provider, onLoad }: SavedKeyLoad) =>
    getSavedApiKey(provider).pipe(
      Effect.tap((key) =>
        key
          ? Effect.sync(() => {
              onLoad(key);
            })
          : Effect.void,
      ),
    ),
  );

const makeForgetKeyAtom = () => Atom.fn(forgetApiKey, { concurrent: true });

/**
 * Loads the saved API key of a provider once, then reports it through
 * `onLoad`. The desktop app reads keys from its keyring, so loading is async.
 * `save` gives an effect, so it runs inside the provider task that connects.
 */
export function useSavedApiKey(
  provider: SavedKeyProvider | null,
  onLoad: (key: string) => void,
) {
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized atom for the lifetime of the component.
  const [loadAtom] = useState(makeSavedKeyLoadAtom);
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized atom for the lifetime of the component.
  const [forgetAtom] = useState(makeForgetKeyAtom);
  const load = useAtomSet(loadAtom);
  const forgetKey = useAtomSet(forgetAtom);
  const [saved, setSaved] = useState(false);
  const loaded = useEffectEvent((key: string) => {
    setSaved(true);
    onLoad(key);
  });

  useEffect(() => {
    if (provider === null) {
      load(Atom.Interrupt);
      return;
    }
    load({
      provider,
      onLoad: (key) => {
        loaded(key);
      },
    });
  }, [provider, load]);

  return {
    saved,
    save: (key: string) =>
      provider === null
        ? Effect.void
        : saveApiKey(provider, key).pipe(
            Effect.tap((stored) =>
              Effect.sync(() => {
                setSaved(stored);
              }),
            ),
            Effect.asVoid,
          ),
    forget: () => {
      if (provider === null) return;
      setSaved(false);
      forgetKey(provider);
    },
  };
}

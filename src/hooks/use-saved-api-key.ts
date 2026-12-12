import { useEffect, useEffectEvent, useState } from "react";
import {
  forgetApiKey,
  getSavedApiKey,
  saveApiKey,
  type SavedKeyProvider,
} from "@/lib/saved-api-keys.ts";

/**
 * Loads the saved API key of a provider once, then reports it through
 * `onLoad`. The desktop app reads keys from its keyring, so loading is async.
 */
export function useSavedApiKey(
  provider: SavedKeyProvider | null,
  onLoad: (key: string) => void,
) {
  const [saved, setSaved] = useState(false);
  const loaded = useEffectEvent((key: string) => {
    setSaved(true);
    onLoad(key);
  });

  useEffect(() => {
    if (provider === null) return undefined;
    let active = true;
    void getSavedApiKey(provider).then((key) => {
      if (active && key) loaded(key);
    });
    return () => {
      active = false;
    };
  }, [provider]);

  return {
    saved,
    save: async (key: string) => {
      if (provider !== null) setSaved(await saveApiKey(provider, key));
    },
    forget: () => {
      if (provider === null) return;
      setSaved(false);
      void forgetApiKey(provider);
    },
  };
}

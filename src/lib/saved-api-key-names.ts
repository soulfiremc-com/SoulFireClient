// Storage names of the provider API keys that SoulFire saves on this device.
// They stay stable so saved keys survive updates. The desktop app accepts only
// these names for its encrypted key storage.
export const SAVED_API_KEY_NAMES = [
  "altsmc-api-key",
  "webshare-api-key",
  "nicealts-api-key",
  "localts-api-key",
  "fernan-api-key",
] as const;

export type SavedApiKeyName = (typeof SAVED_API_KEY_NAMES)[number];

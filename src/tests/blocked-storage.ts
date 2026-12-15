// Access can be revoked while the application still has a storage reference.
// Test getter denial separately in Chromium with an opaque origin.
const data = Proxy.revocable<Record<string, string>>({}, {});
export const blockedStorage = {
  getItem: (key: string) => data.proxy[key] ?? null,
  setItem: (key: string, value: string) => {
    data.proxy[key] = value;
  },
};
data.revoke();

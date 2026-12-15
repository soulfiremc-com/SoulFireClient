export function denyBrowserAccess(): never {
  // oxlint-disable-next-line effect-native/no-throw -- A browser can deny storage or clipboard access synchronously.
  throw new DOMException("Access blocked", "SecurityError");
}

export const blockedStorage = {
  getItem: denyBrowserAccess,
  setItem: denyBrowserAccess,
};

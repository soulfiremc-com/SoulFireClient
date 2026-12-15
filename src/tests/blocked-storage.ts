function denyAccess(): never {
  // oxlint-disable-next-line effect-native/no-throw -- Storage can reject synchronous reads and writes before a Promise exists.
  throw new DOMException("Storage access blocked", "SecurityError");
}

export const blockedStorage = { getItem: denyAccess, setItem: denyAccess };

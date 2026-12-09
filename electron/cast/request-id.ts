import { SecureRandom } from "effect/crypto";

export function newCastRequestId(): string {
  return SecureRandom.uuidV4Unsafe();
}

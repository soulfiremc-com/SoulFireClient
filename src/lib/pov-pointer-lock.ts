import { TaggedError as TaggedFailure } from "effect/Schema";
import { Schema, Effect } from "effect";
/** Why the browser did not capture the mouse for the POV view. */
export type PovPointerLockFailure = "cooldown" | "timeout" | "denied";

export class PovPointerLockError extends TaggedFailure<
  PovPointerLockError,
  { readonly brand: unique symbol }
>()("PovPointerLockError", {
  reason: Schema.Literals(["cooldown", "timeout", "denied"]),
  message: Schema.String,
}) {
  static new(reason: PovPointerLockFailure) {
    return PovPointerLockError.make({
      reason,
      message: `Mouse capture failed: ${reason}`,
    });
  }
}

type PointerLockTarget = Pick<HTMLCanvasElement, "requestPointerLock">;

// Chromium rejects a new lock for about one second after the user exits one,
// with "Pointer lock cannot be acquired immediately after the user has exited
// the lock". The click that started the request keeps its user activation for
// longer than that, so one delayed retry usually succeeds.
export const POINTER_LOCK_COOLDOWN_MS = 1100;
const ATTEMPT_TIMEOUT_MS = 2000;

function errorName(error: unknown) {
  return typeof error === "object" && error !== null && "name" in error
    ? String(error.name)
    : "";
}

function errorMessage(error: unknown) {
  return typeof error === "object" && error !== null && "message" in error
    ? String(error.message)
    : "";
}

/** True for the short block browsers apply right after a lock is released. */
export function isPointerLockCooldown(error: unknown) {
  return (
    errorName(error) === "SecurityError" &&
    /immediately after|exited the lock/iu.test(errorMessage(error))
  );
}

// Raw deltas are independent of OS pointer acceleration and display scaling.
// Retry without raw input only when the platform explicitly lacks support.
async function request(canvas: PointerLockTarget) {
  try {
    await canvas.requestPointerLock({ unadjustedMovement: true });
  } catch (error) {
    if (errorName(error) !== "NotSupportedError") throw error;
    await canvas.requestPointerLock();
  }
}

const attempt = (canvas: PointerLockTarget) =>
  Effect.tryPromise({
    try: () => request(canvas),
    catch: (error) =>
      isPointerLockCooldown(error)
        ? PovPointerLockError.new("cooldown")
        : toLockError(error),
  }).pipe(
    Effect.timeoutOrElse({
      duration: ATTEMPT_TIMEOUT_MS,
      orElse: () => Effect.fail(PovPointerLockError.new("timeout")),
    }),
  );

/**
 * Locks the mouse to the POV canvas. When the browser still blocks a new lock
 * after a recent release, waits out the block and tries once more.
 */
export function lockPovPointer(
  canvas: PointerLockTarget,
  options: { cooldownMs?: number } = {},
): Promise<void> {
  return Effect.runPromise(
    attempt(canvas).pipe(
      Effect.catchIf(
        (error) => error.reason === "cooldown",
        () =>
          Effect.sleep(options.cooldownMs ?? POINTER_LOCK_COOLDOWN_MS).pipe(
            Effect.andThen(attempt(canvas)),
          ),
      ),
    ),
  );
}

function toLockError(error: unknown) {
  return Schema.is(PovPointerLockError)(error)
    ? error
    : PovPointerLockError.new("denied");
}

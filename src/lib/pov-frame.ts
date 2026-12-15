import { Result } from "effect";

/** Release the owned frame before reporting a failure that can tear down the decoder. */
export function consumePovFrame(
  frame: VideoFrame,
  consume: () => void,
  onError: (reason: Error) => void,
) {
  const result = Result.try(consume);
  frame.close();
  if (Result.isFailure(result)) {
    const cause = result.failure;
    onError(cause instanceof Error ? cause : new Error(String(cause)));
  }
}

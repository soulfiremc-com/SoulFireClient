import { TaggedError as TaggedFailure } from "effect/Schema";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Effect, Schema } from "effect";
import { APP_PROTOCOL, APP_PROTOCOL_HOST } from "./url-policy";

class AppFileUnavailable extends TaggedFailure<
  AppFileUnavailable,
  { readonly brand: unique symbol }
>()("AppFileUnavailable", {
  cause: Schema.Unknown,
}) {}

/**
 * Maps an app protocol request to a file in the renderer build. Paths without
 * an extension are app routes and get index.html. Returns null for other
 * hosts, malformed escapes, paths outside `distRoot`, and missing files.
 */
export const resolveAppProtocolPath = Effect.fn("resolveAppProtocolPath")(
  function* (requestUrl: string, distRoot: string) {
    const filePath = appProtocolFilePath(requestUrl, distRoot);
    if (filePath === null) return null;
    return yield* Effect.tryPromise({
      try: () => stat(filePath),
      catch: (cause) => AppFileUnavailable.make({ cause }),
    }).pipe(
      Effect.map((fileInfo) => (fileInfo.isFile() ? filePath : null)),
      // A file that cannot be read is served as missing.
      Effect.catchTag("AppFileUnavailable", () => Effect.succeed(null)),
    );
  },
);

function appProtocolFilePath(
  requestUrl: string,
  distRoot: string,
): string | null {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(requestUrl);
  } catch {
    return null;
  }

  if (
    parsedUrl.protocol !== `${APP_PROTOCOL}:` ||
    parsedUrl.host !== APP_PROTOCOL_HOST
  ) {
    return null;
  }

  let pathname: string;
  try {
    pathname = decodeURIComponent(parsedUrl.pathname);
  } catch {
    return null;
  }
  const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
  const root = path.resolve(distRoot);
  const filePath = path.resolve(
    root,
    path.extname(relativePath) ? relativePath : "index.html",
  );

  return filePath.startsWith(`${root}${path.sep}`) ? filePath : null;
}

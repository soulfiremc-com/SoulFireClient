import { Option, Effect, FileSystem, Path } from "effect";
import { APP_PROTOCOL, APP_PROTOCOL_HOST } from "./url-policy.ts";

/**
 * Maps an app protocol request to a file in the renderer build. Paths without
 * an extension are app routes and get index.html. Returns null for other
 * hosts, malformed escapes, paths outside `distRoot`, and missing files.
 */
export const resolveAppProtocolPath = Effect.fn("resolveAppProtocolPath")(
  function* (requestUrl: string, distRoot: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const filePath = appProtocolFilePath(path, requestUrl, distRoot);
    if (filePath === null) return null;
    return yield* fs.stat(filePath).pipe(
      Effect.map((fileInfo) => (fileInfo.type === "File" ? filePath : null)),
      // A file that cannot be read is served as missing.
      Effect.orElseSucceed(() => null),
    );
  },
);

function appProtocolFilePath(
  path: Path.Path,
  requestUrl: string,
  distRoot: string,
): string | null {
  const parsedUrl = URL.parse(requestUrl);
  if (!parsedUrl) return null;

  if (
    parsedUrl.protocol !== `${APP_PROTOCOL}:` ||
    parsedUrl.host !== APP_PROTOCOL_HOST
  ) {
    return null;
  }

  const pathname = Option.getOrNull(
    Option.liftThrowable(decodeURIComponent)(parsedUrl.pathname),
  );
  if (pathname === null) return null;
  const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
  const root = path.resolve(distRoot);
  const filePath = path.resolve(
    root,
    path.extname(relativePath) ? relativePath : "index.html",
  );

  return filePath.startsWith(`${root}${path.sep}`) ? filePath : null;
}

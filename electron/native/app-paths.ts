import type { App } from "electron";
import type { Path } from "effect";

export function getAppConfigDir(path: Path.Path, app: App): string {
  return path.join(app.getPath("userData"), "config");
}

export function getAppLocalDataDir(path: Path.Path, app: App): string {
  return path.join(app.getPath("userData"), "local-data");
}

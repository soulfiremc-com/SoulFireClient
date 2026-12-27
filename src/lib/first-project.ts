import { Option } from "effect";

const CREATED_PREFIX = "first-project-created:";
const SDK_PREFIX = "sdk:";

/**
 * A new local server starts with no projects, and many people stopped at that
 * empty page. The app makes their first project for them, once per server
 * installation and user, so someone who deletes every project keeps that
 * choice. Shared servers keep the empty page, because team members should not
 * each get a project.
 */
export function shouldCreateFirstProject(input: {
  serverType: "integrated" | "dedicated" | null;
  instanceCount: number;
  canCreate: boolean;
  demo: boolean;
  alreadyCreated: boolean;
}): boolean {
  return (
    input.serverType === "integrated" &&
    input.instanceCount === 0 &&
    input.canCreate &&
    !input.demo &&
    !input.alreadyCreated
  );
}

export function firstProjectStorageKey(
  installationId: string | undefined,
  userId: string,
): string {
  return `${CREATED_PREFIX}${installationId ?? "unknown"}:${userId}`;
}

// Blocked site data makes storage throw. Treat the project as created then,
// so a broken flag never creates a project on every visit.
export function hasCreatedFirstProject(
  storage: Pick<Storage, "getItem"> | undefined,
  key: string,
): boolean {
  if (!storage) return true;
  return Option.getOrElse(
    Option.liftThrowable(() => storage.getItem(key) === "true")(),
    () => true,
  );
}

export function markFirstProjectCreated(
  storage: Pick<Storage, "setItem"> | undefined,
  key: string,
): void {
  // hasCreatedFirstProject already treats unreadable storage as created.
  Option.liftThrowable(() => {
    storage?.setItem(key, "true");
  })();
}

/** Scope the last project to one account on one installation. Never persist its name or address. */
export function recentProjectKey(
  installationId: string | undefined,
  userId: string,
  excluded: boolean,
) {
  return installationId && userId && !excluded
    ? `last-project:${installationId}:${userId}`
    : undefined;
}

export function rememberProject(
  storage: Pick<Storage, "setItem"> | undefined,
  key: string | undefined,
  instanceId: string,
  sdk = false,
) {
  if (!key || !storage) return;
  Option.liftThrowable(() => {
    storage.setItem(key, sdk ? SDK_PREFIX + instanceId : instanceId);
  })();
}

export function recentProject<T extends { id: string }>(
  storage: Pick<Storage, "getItem"> | undefined,
  key: string | undefined,
  projects: readonly T[],
) {
  if (!key || !storage) return undefined;
  const last = Option.getOrUndefined(
    Option.liftThrowable(() => storage.getItem(key))(),
  );
  if (!last) return undefined;
  // Older clients saved only an ID. Always resolve it against today's projects.
  const sdk = last.startsWith(SDK_PREFIX);
  const id = sdk ? last.slice(SDK_PREFIX.length) : last;
  const project = projects.find((entry) => entry.id === id);
  return project ? { project, sdk } : undefined;
}

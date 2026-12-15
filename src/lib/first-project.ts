import { Option } from "effect";

const CREATED_PREFIX = "first-project-created:";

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

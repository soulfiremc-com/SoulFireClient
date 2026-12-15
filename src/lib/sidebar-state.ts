import { Option } from "effect";

const SIDEBAR_STATE_KEY = "sidebar:state";

/** The saved desktop sidebar state, or null when the user never chose one. */
export function readSidebarOpen(
  storage: Pick<Storage, "getItem"> | undefined,
): boolean | null {
  if (!storage) return null;
  return Option.getOrNull(
    Option.liftThrowable(() => {
      const value = storage.getItem(SIDEBAR_STATE_KEY);
      return value === null ? null : value === "true";
    })(),
  );
}

export function writeSidebarOpen(
  storage: Pick<Storage, "setItem"> | undefined,
  open: boolean,
): void {
  // The sidebar still works for this session without storage.
  Option.liftThrowable(() => {
    storage?.setItem(SIDEBAR_STATE_KEY, String(open));
  })();
}

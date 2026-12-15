import { Option } from "effect";

const SIDEBAR_STATE_KEY = "sidebar:state";

/** The saved desktop sidebar state, or null when the user never chose one. */
export function readSidebarOpen(
  storage: Pick<Storage, "getItem">,
): boolean | null {
  return Option.getOrNull(
    Option.liftThrowable(() => {
      const value = storage.getItem(SIDEBAR_STATE_KEY);
      return value === null ? null : value === "true";
    })(),
  );
}

export function writeSidebarOpen(
  storage: Pick<Storage, "setItem">,
  open: boolean,
): void {
  // The sidebar still works for this session without storage.
  Option.liftThrowable(() => {
    storage.setItem(SIDEBAR_STATE_KEY, String(open));
  })();
}

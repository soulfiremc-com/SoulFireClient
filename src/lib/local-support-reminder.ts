import { Option } from "effect";
import { createSupportReminder } from "@/lib/support-reminder";

const storage = Option.getOrUndefined(
  Option.liftThrowable(() => globalThis.localStorage)(),
);

export const supportReminder = createSupportReminder({ storage });

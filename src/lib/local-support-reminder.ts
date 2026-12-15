import { localStorageOrUndefined } from "@/lib/browser-storage";
import { createSupportReminder } from "@/lib/support-reminder";

export const supportReminder = createSupportReminder({
  storage: localStorageOrUndefined(),
});

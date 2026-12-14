import { DateTime } from "effect";

const RECENT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface UserStats {
  total: number;
  admins: number;
  users: number;
  /** Users created in the last 30 days. */
  recent: number;
}

/** Counts users by role and by how recently they were created. */
export function summarizeUsers(
  users: readonly { admin: boolean; createdAt: Date | undefined }[],
  now = DateTime.toEpochMillis(DateTime.nowUnsafe()),
): UserStats {
  const recentSince = now - RECENT_DAYS * DAY_MS;
  const admins = users.filter((user) => user.admin).length;
  return {
    total: users.length,
    admins,
    users: users.length - admins,
    recent: users.filter(
      (user) =>
        user.createdAt !== undefined && user.createdAt.getTime() >= recentSince,
    ).length,
  };
}

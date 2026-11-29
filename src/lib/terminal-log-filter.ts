import { terminalLogText } from "@/lib/terminal-interactions";
import { formatTerminalPrefix } from "@/lib/terminal-output";
import type { TerminalLine } from "@/stores/terminal-log-store";

/** Log4j2 levels from most to least severe. Filters list them in this order. */
export const TERMINAL_LOG_LEVELS = [
  "FATAL",
  "ERROR",
  "WARN",
  "INFO",
  "DEBUG",
  "TRACE",
] as const;
export type TerminalLogLevel = (typeof TERMINAL_LOG_LEVELS)[number];

export function isTerminalLogLevel(level: string): level is TerminalLogLevel {
  return (TERMINAL_LOG_LEVELS as readonly string[]).includes(level);
}

/** The upper-case level of a line, or undefined for lines without one. */
export function terminalLineLevel(line: TerminalLine): string | undefined {
  const level = line.level?.trim().toUpperCase();
  if (!level) return undefined;
  return level === "WARNING" ? "WARN" : level;
}

function levelRank(level: string): number {
  const index = (TERMINAL_LOG_LEVELS as readonly string[]).indexOf(level);
  return index === -1 ? TERMINAL_LOG_LEVELS.length : index;
}

export interface TerminalLevelCount {
  level: string;
  count: number;
}

/**
 * Counts the lines of each level that occurs. Known levels come first, by
 * severity. Other levels follow in alphabetical order.
 */
export function countTerminalLevels(
  lines: readonly TerminalLine[],
): TerminalLevelCount[] {
  const counts = new Map<string, number>();
  for (const line of lines) {
    const level = terminalLineLevel(line);
    if (level) counts.set(level, (counts.get(level) ?? 0) + 1);
  }
  return [...counts]
    .map(([level, count]) => ({ level, count }))
    .toSorted(
      (a, b) =>
        levelRank(a.level) - levelRank(b.level) ||
        a.level.localeCompare(b.level),
    );
}

/** The text a search matches: the source labels and the message without colors. */
function searchableText(line: TerminalLine): string {
  return [
    line.level,
    line.instanceName,
    line.botAccountName,
    line.loggerName,
    terminalLogText(line.message, false),
  ]
    .filter(Boolean)
    .join(" ")
    .toLocaleLowerCase();
}

export interface TerminalLineFilter {
  /** Case-insensitive text to find. Blank matches every line. */
  query: string;
  /** Only lines of this level. Undefined matches every line. */
  level?: string | undefined;
}

export function filterTerminalLines(
  lines: readonly TerminalLine[],
  { query, level }: TerminalLineFilter,
): readonly TerminalLine[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle && !level) return lines;
  return lines.filter(
    (line) =>
      (!level || terminalLineLevel(line) === level) &&
      (!needle || searchableText(line).includes(needle)),
  );
}

/** Plain text for a .txt download: one prefix and message per line, no colors. */
export function terminalLinesToText(
  lines: readonly TerminalLine[],
  locale?: string,
): string {
  return lines
    .map((line) => {
      const prefix = formatTerminalPrefix(line, locale);
      const message = terminalLogText(line.message, false).replace(/\n$/u, "");
      return prefix ? `${prefix} ${message}` : message;
    })
    .join("\n")
    .concat(lines.length > 0 ? "\n" : "");
}

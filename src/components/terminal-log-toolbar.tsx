import {
  DownloadIcon,
  EraserIcon,
  PauseIcon,
  PlayIcon,
  SearchIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LivePill } from "@/components/live-pill";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  isTerminalLogLevel,
  type TerminalLevelCount,
} from "@/lib/terminal-log-filter";
import { cn } from "@/lib/utils";

function LevelChip({
  label,
  lines,
  pressed,
  onPress,
}: {
  label: string;
  lines: number;
  pressed: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
        pressed
          ? "border-foreground/30 bg-muted text-foreground"
          : "bg-card text-muted-foreground hover:bg-muted/50 hover:text-foreground",
      )}
      onClick={onPress}
    >
      {label}
      <span className="font-mono text-muted-foreground tabular-nums">
        {lines}
      </span>
    </button>
  );
}

function ToolbarIconButton({
  label,
  hint,
  disabled,
  onClick,
  children,
}: {
  label: string;
  hint?: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>{hint ?? label}</TooltipContent>
    </Tooltip>
  );
}

/** Search, level filters, and view actions above a log panel. */
export function TerminalLogToolbar({
  query,
  onQueryChange,
  levels,
  total,
  level,
  onLevelChange,
  paused,
  onPausedChange,
  updatedAt,
  canClear,
  onClear,
  canDownload,
  onDownload,
}: {
  query: string;
  onQueryChange: (query: string) => void;
  levels: readonly TerminalLevelCount[];
  /** Lines in the view before the level filter, for the "All" chip. */
  total: number;
  level: string | undefined;
  onLevelChange: (level: string | undefined) => void;
  paused: boolean;
  onPausedChange: (paused: boolean) => void;
  updatedAt: number | undefined;
  canClear: boolean;
  onClear: () => void;
  canDownload: boolean;
  onDownload: () => void;
}) {
  const { t } = useTranslation("common");
  return (
    <div
      role="toolbar"
      aria-label={t("terminal.toolbar.label")}
      className="flex shrink-0 flex-wrap items-center gap-2 border-b p-2"
    >
      <div className="w-full sm:w-56">
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label={t("terminal.toolbar.search")}
            placeholder={t("terminal.toolbar.search")}
            value={query}
            onChange={(event) => {
              onQueryChange(event.currentTarget.value);
            }}
          />
        </InputGroup>
      </div>
      {levels.length > 0 && (
        <fieldset className="flex flex-wrap items-center gap-1.5">
          <legend className="sr-only">
            {t("terminal.toolbar.levelFilter")}
          </legend>
          <LevelChip
            label={t("terminal.toolbar.all")}
            lines={total}
            pressed={level === undefined}
            onPress={() => {
              onLevelChange(undefined);
            }}
          />
          {levels.map((entry) => (
            <LevelChip
              key={entry.level}
              label={
                isTerminalLogLevel(entry.level)
                  ? t(`terminal.toolbar.levels.${entry.level}`)
                  : entry.level
              }
              lines={entry.count}
              pressed={level === entry.level}
              onPress={() => {
                onLevelChange(level === entry.level ? undefined : entry.level);
              }}
            />
          ))}
        </fieldset>
      )}
      <div className="ml-auto flex items-center gap-1">
        <LivePill updatedAt={updatedAt} stale={false} paused={paused} />
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={paused}
          onClick={() => {
            onPausedChange(!paused);
          }}
        >
          {paused ? (
            <PlayIcon data-icon="inline-start" />
          ) : (
            <PauseIcon data-icon="inline-start" />
          )}
          <span>
            {t(paused ? "terminal.toolbar.resume" : "terminal.toolbar.pause")}
          </span>
        </Button>
        <ToolbarIconButton
          label={t("terminal.toolbar.clear")}
          hint={t("terminal.toolbar.clearHint")}
          disabled={!canClear}
          onClick={onClear}
        >
          <EraserIcon />
        </ToolbarIconButton>
        <ToolbarIconButton
          label={t("terminal.toolbar.download")}
          disabled={!canDownload}
          onClick={onDownload}
        >
          <DownloadIcon />
        </ToolbarIconButton>
      </div>
    </div>
  );
}

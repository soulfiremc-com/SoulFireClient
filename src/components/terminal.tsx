import { resizeFrame } from "@/lib/resize-frame";
import { ProviderUnavailable } from "@/components/providers/provider-unavailable";
import { terminalSelection } from "@/lib/terminal-selection";
import { flavorEntries, flavors } from "@catppuccin/palette";
import { WTerm } from "@wterm/dom";
import { ArrowDownIcon } from "lucide-react";
import {
  type ReactNode,
  use,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { PlainTerminalOutput } from "@/components/plain-terminal-output";
import { ContextMenuPortal } from "@/components/context-menu-portal";
import { SelectedTextActions } from "@/components/custom-context-menu";
import { useTerminalThemeContext } from "@/components/providers/terminal-theme-context";
import { TransportContext } from "@/components/providers/transport-context";
import { TerminalLogToolbar } from "@/components/terminal-log-toolbar";
import { Button } from "@/components/ui/button";
import type { LogScope } from "@/generated/soulfire/logs_pb";
import {
  TerminalCommandContext,
  type TerminalCommandHandler,
} from "@/components/terminal-command-context";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { useTerminalInteractionActions } from "@/hooks/use-terminal-interaction-actions";
import {
  terminalInteractionAt,
  visibleTerminalInteractions,
  type TerminalInteractionRun,
} from "@/lib/terminal-interaction-cells";
import { useContextMenu } from "@/hooks/use-context-menu";
import { useDelayedCall } from "@/hooks/use-delayed-call.ts";
import { useLatestEffect } from "@/hooks/use-latest-effect.ts";
import { millisToIso, nowMillis } from "@/lib/clock.ts";
import { externalCall } from "@/lib/external-call.ts";
import { Console, Effect } from "effect";
import { useTerminalLogs } from "@/hooks/use-terminal-logs";
import { contrastRatio, readableTerminalColor } from "@/lib/terminal-colors";
import { toIntlLocale } from "@/lib/intl-locale.ts";
import {
  countTerminalLevels,
  filterTerminalLines,
  terminalLinesToText,
} from "@/lib/terminal-log-filter";
import { createTerminalOutput } from "@/lib/terminal-output";
import { cn, isDemo } from "@/lib/utils";
import { type TerminalLine, toTerminalLine } from "@/stores/terminal-log-store";

/** Resolves any CSS color, such as an oklch() theme token, to #rrggbb. */
function cssColorToHex(color: string): string | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return undefined;
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

export function TerminalView({
  entries,
  theme,
  className = "h-96",
  toolbar,
  children,
}: {
  entries: readonly TerminalLine[];
  /** The Catppuccin flavor that supplies the ANSI colors. */
  theme: string;
  /** Sizes the panel. The log output fills the height left by the toolbar and prompt. */
  className?: string | undefined;
  toolbar?: ReactNode;
  children?: ReactNode;
}) {
  const { t, i18n } = useTranslation("common");
  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const themeKey = useRef("");
  const terminalRef = useRef<WTerm | null>(null);
  const { run: runInit } = useLatestEffect();
  const outputRef = useRef<ReturnType<typeof createTerminalOutput> | null>(
    null,
  );
  const interactionId = useId();
  const commandHandler = useRef<TerminalCommandHandler | null>(null);
  const hasPrompt = !!children;
  // A stable handler lets the plain output skip unchanged messages.
  const onCommand = useMemo<TerminalCommandHandler | undefined>(
    () =>
      hasPrompt
        ? (action, value) => commandHandler.current?.(action, value)
        : undefined,
    [hasPrompt],
  );
  const actions = useTerminalInteractionActions(onCommand);
  const [runs, setRuns] = useState<TerminalInteractionRun[]>([]);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const pointerDown = useRef<{
    x: number;
    y: number;
    uri?: string | undefined;
    touch: boolean;
  } | null>(null);
  // Set when output arrives while the reader has scrolled away from the end.
  const [newBelow, setNewBelow] = useState(false);
  const lastEntry = useRef<TerminalLine | undefined>(undefined);
  const interactionFrame = useRef(0);
  const metrics = useRef({ width: 0, height: 0, top: 0, left: 0 });

  // Reads only refs, so scroll handlers can call it through animation frames.
  const updateInteractions = () => {
    const host = hostRef.current;
    const core = terminalRef.current?.bridge;
    const registry = outputRef.current?.interactions;
    if (!host || !core || !registry) return;
    const style = getComputedStyle(host);
    const width = Number.parseFloat(
      style.getPropertyValue("--term-cell-width"),
    );
    const height = Number.parseFloat(
      style.getPropertyValue("--term-row-height"),
    );
    const top = Number.parseFloat(style.paddingTop) || 0;
    const left = Number.parseFloat(style.paddingLeft) || 0;
    if (!(width > 0 && height > 0)) return;
    metrics.current = { width, height, top, left };
    const first = Math.floor((host.scrollTop - top) / height);
    setRuns(
      visibleTerminalInteractions(
        core,
        registry,
        first,
        Math.ceil((host.scrollTop + host.clientHeight - top) / height),
      ),
    );
  };
  const scheduleInteractions = () => {
    cancelAnimationFrame(interactionFrame.current);
    interactionFrame.current = requestAnimationFrame(() => {
      updateInteractions();
    });
  };
  const interactionAt = (x: number, y: number) => {
    const host = hostRef.current;
    const core = terminalRef.current?.bridge;
    if (!host || !core) return undefined;
    const rect = host.getBoundingClientRect();
    const { width, height, top, left } = metrics.current;
    if (!width || !height) return undefined;
    return terminalInteractionAt(
      core,
      Math.floor((y - rect.top + host.scrollTop - top) / height),
      Math.floor((x - rect.left + host.scrollLeft - left) / width),
    );
  };
  const scrollFrame = useRef(0);
  const [failed, setFailed] = useState(false);
  const { contextMenu, handleContextMenu, dismiss, menuRef } =
    useContextMenu<string>();
  const selectedTheme =
    flavorEntries.find(([name]) => name === theme)?.[1] ?? flavors.latte;
  const { colors } = selectedTheme;

  // The panel uses the app's neutral card colors in both themes. The chosen
  // flavor only supplies the ANSI colors, lifted to readable contrast.
  const applyTheme = useEffectEvent(() => {
    const root = rootRef.current;
    const style = root ? getComputedStyle(root) : undefined;
    const background =
      (style && cssColorToHex(style.backgroundColor)) ?? colors.base.hex;
    const foreground = (style && cssColorToHex(style.color)) ?? colors.text.hex;
    const key = [theme, background, foreground].join(",");
    if (key === themeKey.current || !terminalRef.current) return;
    themeKey.current = key;
    const dark =
      contrastRatio(background, "#ffffff") >
      contrastRatio(background, "#000000");
    const rgb = (hex: string) => Number.parseInt(hex.slice(1), 16);
    const palette = [
      dark ? colors.surface1 : colors.subtext1,
      colors.red,
      colors.green,
      colors.yellow,
      colors.blue,
      colors.pink,
      colors.teal,
      dark ? colors.subtext0 : colors.surface2,
      dark ? colors.surface2 : colors.subtext0,
      colors.red,
      colors.green,
      colors.yellow,
      colors.blue,
      colors.pink,
      colors.teal,
      dark ? colors.subtext1 : colors.surface1,
    ];
    terminalRef.current.setThemeColors({
      foreground: rgb(foreground),
      background: rgb(background),
      cursor: rgb(foreground),
      // Catppuccin keeps some ANSI colors close to its own base color. Logs
      // and chat use them for text, so lift each one to readable contrast.
      palette: palette.map((color) =>
        rgb(readableTerminalColor(color.hex, background, foreground)),
      ),
    });
  });

  const syncOutput = useEffectEvent((resized = false) => {
    const host = hostRef.current;
    const output = outputRef.current;
    if (!host || !output) return;
    const top = host.scrollTop;
    const atBottom = top + host.clientHeight >= host.scrollHeight - 1;
    const update = output.sync(
      entries,
      toIntlLocale(i18n.resolvedLanguage),
      resized,
    );
    const latest = entries.at(-1);
    if (!atBottom && lastEntry.current && latest !== lastEntry.current)
      setNewBelow(true);
    lastEntry.current = latest;
    setHovered(null);
    scheduleInteractions();
    if (update.reset && !atBottom) {
      const rowHeight = Number.parseFloat(
        getComputedStyle(host).getPropertyValue("--term-row-height"),
      );
      cancelAnimationFrame(scrollFrame.current);
      scrollFrame.current = requestAnimationFrame(() => {
        // A scroll between the reset and the next paint takes precedence.
        if (host.scrollTop === top)
          host.scrollTop = Math.max(0, top + update.rowShift * rowHeight);
        scheduleInteractions();
      });
    }
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    let disposed = false;
    const previouslyFocused = document.activeElement;
    const resize = resizeFrame(() => {
      if (!disposed && outputRef.current) syncOutput(true);
    });
    const terminal = new WTerm(host, {
      cursorBlink: false,
      // Commands continue to use CommandInput and its permission checks.
      onData: () => {},
      onResize: () => {
        if (outputRef.current) resize.schedule();
      },
    });
    const stopSelection = terminalSelection(host);
    terminalRef.current = terminal;
    applyTheme();
    runInit(
      externalCall(() => terminal.init()).pipe(
        Effect.matchEffect({
          onSuccess: () =>
            Effect.sync(() => {
              if (disposed) return;
              const input = host.querySelector("textarea");
              if (input) {
                input.readOnly = true;
                // WTerm focuses its input during init. Opening a log view should keep
                // focus on the command field or navigation that opened it.
                if (document.activeElement === input) {
                  input.blur();
                  if (previouslyFocused instanceof HTMLElement)
                    previouslyFocused.focus({ preventScroll: true });
                }
              }
              outputRef.current = createTerminalOutput(terminal);
              syncOutput();
            }),
          onFailure: (error) =>
            Console.error("Could not initialize terminal", error.cause).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  if (disposed) return;
                  terminal.destroy();
                  terminalRef.current = null;
                  setFailed(true);
                }),
              ),
            ),
        }),
      ),
    );
    return () => {
      stopSelection?.();
      disposed = true;
      resize.cancel();
      cancelAnimationFrame(scrollFrame.current);
      cancelAnimationFrame(interactionFrame.current);
      outputRef.current = null;
      terminalRef.current = null;
      // A remounted terminal starts with default colors and needs the theme.
      themeKey.current = "";
      terminal.destroy();
    };
  }, [runInit]);

  useEffect(() => {
    syncOutput();
  }, [entries, i18n.resolvedLanguage]);

  useEffect(() => {
    applyTheme();
  }, [selectedTheme]);

  // The app theme switches by changing classes on the root element.
  useEffect(() => {
    const observer = new MutationObserver(() => {
      applyTheme();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <TerminalCommandContext value={commandHandler}>
      <div
        ref={rootRef}
        data-terminal-output
        className={cn(
          "flex flex-col overflow-hidden rounded-lg border bg-card text-card-foreground",
          className,
        )}
      >
        {toolbar}
        {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- pointer capture only clears the hover state; keyboard focus is handled by the links */}
        <div
          className="relative min-h-0 flex-1 overflow-hidden focus-within:ring-1 focus-within:ring-ring/50 focus-within:ring-inset"
          onPointerDownCapture={(event) => {
            pointerDown.current = {
              x: event.clientX,
              y: event.clientY,
              uri: interactionAt(event.clientX, event.clientY),
              touch: event.pointerType === "touch",
            };
          }}
          onPointerMove={(event) => {
            const uri = event.buttons
              ? undefined
              : interactionAt(event.clientX, event.clientY);
            const host = hostRef.current;
            const row = host
              ? Math.floor(
                  (event.clientY -
                    host.getBoundingClientRect().top +
                    host.scrollTop -
                    metrics.current.top) /
                    metrics.current.height,
                )
              : -1;
            setHovered(
              runs.find((run) => run.uri === uri && run.row === row)?.key ??
                null,
            );
          }}
          onPointerLeave={() => {
            setHovered(null);
          }}
          onClickCapture={(event) => {
            if (
              (event.target instanceof HTMLElement &&
                event.target.closest("[data-terminal-jump]")) ||
              !event.detail ||
              event.detail > 1 ||
              event.button !== 0 ||
              event.ctrlKey ||
              event.metaKey ||
              event.altKey ||
              event.shiftKey ||
              terminalRef.current?.getSelectionText() ||
              hostRef.current?.ownerDocument.getSelection()?.isCollapsed ===
                false
            )
              return;
            const down = pointerDown.current;
            const uri = interactionAt(event.clientX, event.clientY);
            const metadata = uri
              ? outputRef.current?.interactions.get(uri)
              : undefined;
            if (
              !metadata?.click ||
              !down ||
              down.uri !== uri ||
              Math.hypot(down.x - event.clientX, down.y - event.clientY) > 5
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            actions.activate(metadata);
          }}
          onClick={(event) => {
            const down = pointerDown.current;
            pointerDown.current = null;
            if (
              !children ||
              // Focusing the prompt after a tap opens the on-screen keyboard
              // and covers the log the reader was scrolling.
              down?.touch ||
              event.detail > 1 ||
              event.ctrlKey ||
              event.metaKey ||
              event.altKey ||
              terminalRef.current?.getSelectionText() ||
              hostRef.current?.ownerDocument.getSelection()?.isCollapsed ===
                false
            )
              return;
            event.currentTarget.parentElement
              ?.querySelector<HTMLInputElement>("[data-terminal-command] input")
              ?.focus({ preventScroll: true });
          }}
          onContextMenu={(event) => {
            const text = terminalRef.current?.getSelectionText();
            if (text) handleContextMenu(event, text);
          }}
          onMouseDownCapture={(event) => {
            if (event.button === 2 && terminalRef.current?.getSelectionText())
              event.preventDefault();
          }}
          onKeyDownCapture={(event) => {
            if (
              failed ||
              (event.target instanceof HTMLElement &&
                event.target.closest(
                  "[data-terminal-interaction], [data-terminal-jump]",
                ))
            )
              return;
            const terminal = terminalRef.current;
            const host = hostRef.current;
            if (!terminal || !host) return;
            const key = event.key.toLowerCase();
            if ((event.ctrlKey || event.metaKey) && key === "c") return;
            event.stopPropagation();
            if ((event.ctrlKey || event.metaKey) && key === "a") {
              event.preventDefault();
              void terminal.selectAll();
            } else if (event.key === "Escape") {
              terminal.clearSelection();
              setHovered(null);
              setFocused(null);
            } else if (!event.ctrlKey && !event.metaKey && !event.altKey) {
              const delta = {
                ArrowUp: -16,
                ArrowDown: 16,
                PageUp: -host.clientHeight,
                PageDown: host.clientHeight,
                Home: -host.scrollHeight,
                End: host.scrollHeight,
              }[event.key];
              if (delta !== undefined) {
                event.preventDefault();
                host.scrollTop += delta;
              }
            }
          }}
        >
          {failed ? (
            <PlainTerminalOutput
              entries={entries}
              locale={toIntlLocale(i18n.resolvedLanguage)}
              onCommand={onCommand}
            />
          ) : (
            <section
              ref={hostRef}
              data-terminal-viewport
              // React replaces the whole class attribute when className changes,
              // which would drop the classes that wterm adds. Keep it static.
              data-hovered={hovered ? "" : undefined}
              className="px-3 py-2 select-text data-hovered:cursor-pointer"
              aria-label={t("pageName.terminal")}
              onScroll={(event) => {
                setHovered(null);
                scheduleInteractions();
                const host = event.currentTarget;
                if (host.scrollTop + host.clientHeight >= host.scrollHeight - 1)
                  setNewBelow(false);
              }}
            />
          )}
          {!failed && newBelow && (
            <Button
              data-terminal-jump
              type="button"
              size="sm"
              variant="secondary"
              className="absolute right-3 bottom-3 shadow-lg"
              onClick={(event) => {
                event.stopPropagation();
                const host = hostRef.current;
                if (host) host.scrollTop = host.scrollHeight;
                setNewBelow(false);
              }}
            >
              <ArrowDownIcon data-icon="inline-start" />
              {t("terminal.jumpToLatest")}
            </Button>
          )}
          {!failed &&
            runs.map((run) => {
              const description = actions.description(run.metadata.click);
              const tooltip = actions.tooltip(run.metadata);
              return (
                <Tooltip
                  key={run.key}
                  triggerId={`${interactionId}-${run.key}`}
                  onOpenChange={(open) => {
                    if (!open) {
                      setHovered(null);
                      setFocused(null);
                    }
                  }}
                  open={(hovered ?? focused) === run.key}
                >
                  <TooltipTrigger
                    // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- the component renders its children inside this button, which gives it its text label
                    render={<button type="button" />}
                    data-terminal-interaction
                    id={`${interactionId}-${run.key}`}
                    className="pointer-events-none absolute top-(--interaction-top) left-(--interaction-left) h-(--term-row-height) w-(--interaction-width) focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-(--terminal-prompt)"
                    style={{
                      "--interaction-top": `${metrics.current.top + run.row * metrics.current.height - (hostRef.current?.scrollTop ?? 0)}px`,
                      "--interaction-left": `${metrics.current.left + run.col * metrics.current.width - (hostRef.current?.scrollLeft ?? 0)}px`,
                      "--interaction-width": `${run.width * metrics.current.width}px`,
                      "--term-row-height": `${metrics.current.height}px`,
                    }}
                    aria-label={[run.text, description]
                      .filter(Boolean)
                      .join(". ")}
                    aria-describedby={
                      (hovered ?? focused) === run.key
                        ? `${interactionId}-${run.key}-tooltip`
                        : undefined
                    }
                    aria-disabled={
                      actions.disabled(run.metadata.click) ? true : undefined
                    }
                    onFocus={() => {
                      setFocused(run.key);
                    }}
                    onBlur={() => {
                      setFocused(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setFocused(null);
                        setHovered(null);
                      }
                    }}
                    onClick={(event) => {
                      if (event.detail !== 0) return;
                      event.stopPropagation();
                      actions.activate(run.metadata);
                    }}
                  >
                    <span className="sr-only">{run.text}</span>
                  </TooltipTrigger>
                  <TooltipContent
                    role="tooltip"
                    id={`${interactionId}-${run.key}-tooltip`}
                  >
                    <span className="break-all whitespace-pre-wrap">
                      {tooltip}
                    </span>
                  </TooltipContent>
                </Tooltip>
              );
            })}
        </div>
        {children && (
          <div data-terminal-command className="shrink-0 border-t p-1">
            {children}
          </div>
        )}
      </div>
      {contextMenu && (
        <ContextMenuPortal
          menuRef={menuRef}
          x={contextMenu.position.x}
          y={contextMenu.position.y}
          onClose={dismiss}
        >
          <SelectedTextActions text={contextMenu.data} onClose={dismiss} />
        </ContextMenuPortal>
      )}
    </TerminalCommandContext>
  );
}

const noCleared: ReadonlySet<string> = new Set();

function downloadText(
  text: string,
  filename: string,
  later: (run: () => void) => void,
) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/plain;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  // Some browsers start the download after click returns.
  later(() => {
    URL.revokeObjectURL(url);
  });
}

function lineTime(line: TerminalLine | undefined): number | undefined {
  return line?.timestamp
    ? Number(line.timestamp.seconds) * 1000 + line.timestamp.nanos / 1e6
    : undefined;
}

export function TerminalComponent({
  scope,
  className,
  children,
}: {
  scope: LogScope;
  /** Sizes the panel, for example `min-h-80 flex-1` to fill a page. */
  className?: string | undefined;
  children?: ReactNode;
}) {
  const { t, i18n } = useTranslation("common");
  const transport = use(TransportContext);
  const demo = isDemo();
  const revokeLater = useDelayedCall();
  // Read-only views, such as the logs page, have no command prompt.
  const readOnly = !children;
  const {
    entries: liveEntries,
    historyLoaded,
    denied,
  } = useTerminalLogs(demo ? null : transport, scope, !readOnly);
  // A new array resets the terminal and drops the selection, so the notices
  // change only when their inputs change.
  const entries = useMemo(() => {
    const notice = (id: string, message: string) =>
      toTerminalLine({ id, message, personal: false });
    if (demo)
      return [
        notice("demo-welcome", t("terminal.demo.welcome")),
        notice(
          "demo-view",
          t(readOnly ? "terminal.demo.logs" : "terminal.demo.commands"),
        ),
        notice("demo-install", t("terminal.demo.install")),
        notice("demo-discord", t("terminal.demo.discord")),
      ];
    // Replies to this user's own commands can still arrive, so keep them
    // below the notice.
    if (denied)
      return [notice("denied", t("terminal.logsDenied")), ...liveEntries];
    if (liveEntries.length === 0 && historyLoaded)
      return [
        notice(
          "empty",
          t(readOnly ? "terminal.noLogsReadOnly" : "terminal.noLogs"),
        ),
      ];
    return liveEntries;
  }, [demo, denied, historyLoaded, liveEntries, readOnly, t]);
  const terminalTheme = useTerminalThemeContext();

  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [level, setLevel] = useState<string | undefined>();
  // While paused, the view keeps the lines it had and new ones wait.
  const [pausedEntries, setPausedEntries] = useState<
    readonly TerminalLine[] | null
  >(null);
  // Clearing only hides lines in this view. The server keeps its logs.
  const [cleared, setCleared] = useState(noCleared);
  const source = pausedEntries ?? entries;
  const kept = useMemo(
    () =>
      cleared.size === 0
        ? source
        : source.filter((entry) => !cleared.has(entry.id)),
    [cleared, source],
  );
  const levels = useMemo(() => countTerminalLevels(kept), [kept]);
  // A level whose lines were all cleared no longer filters the view.
  const activeLevel = levels.some((entry) => entry.level === level)
    ? level
    : undefined;
  const visible = useMemo(
    () =>
      filterTerminalLines(kept, { query: deferredQuery, level: activeLevel }),
    [kept, deferredQuery, activeLevel],
  );
  const shown = useMemo(() => {
    if (visible.length > 0) return visible;
    const notice = (id: string, message: string) => [
      toTerminalLine({ id, message, personal: false }),
    ];
    if (kept.length > 0)
      return notice("no-matches", t("terminal.toolbar.noMatches"));
    if (cleared.size > 0)
      return notice("cleared", t("terminal.toolbar.cleared"));
    return visible;
  }, [cleared.size, kept.length, t, visible]);

  const toolbar = (
    <TerminalLogToolbar
      query={query}
      onQueryChange={setQuery}
      levels={levels}
      total={kept.length}
      level={activeLevel}
      onLevelChange={setLevel}
      paused={pausedEntries !== null}
      onPausedChange={(paused) => {
        setPausedEntries(paused ? entries : null);
      }}
      updatedAt={lineTime(entries.at(-1))}
      canClear={kept.length > 0}
      onClear={() => {
        setCleared((current) => {
          const next = new Set(current);
          for (const entry of source) next.add(entry.id);
          return next;
        });
      }}
      canDownload={visible.length > 0}
      onDownload={() => {
        const stamp = millisToIso(nowMillis()).replaceAll(/[:.]/gu, "-");
        downloadText(
          terminalLinesToText(visible, toIntlLocale(i18n.resolvedLanguage)),
          `soulfire-logs-${stamp}.txt`,
          (revoke) => {
            revokeLater({ delay: 0, run: revoke });
          },
        );
      }}
    />
  );

  if (!terminalTheme) return <ProviderUnavailable name="theme" />;
  return (
    <TerminalView
      entries={shown}
      theme={terminalTheme.value}
      className={className}
      toolbar={toolbar}
    >
      {children}
    </TerminalView>
  );
}

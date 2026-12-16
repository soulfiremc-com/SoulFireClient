import { Schema, Option } from "effect";
import type { Edge, Node } from "@xyflow/react";
import { encodeJson } from "@/lib/json.ts";
import { scriptGraphSchema } from "@/lib/script-graph";

const CLIPBOARD_PREFIX = "SOULFIRE_SCRIPT_CLIPBOARD:";
const LOCAL_STORAGE_KEY = "script-editor-clipboard";

export interface ScriptClipboardData {
  nodes: Node[];
  edges: Edge[];
}

/**
 * Parse clipboard text into ScriptClipboardData if valid.
 */
const decodeClipboardJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(scriptGraphSchema),
);

function parseClipboardJson(text: string): ScriptClipboardData | null {
  return Option.getOrNull(decodeClipboardJson(text));
}

function parseClipboardText(text: string): ScriptClipboardData | null {
  return text.startsWith(CLIPBOARD_PREFIX)
    ? parseClipboardJson(text.slice(CLIPBOARD_PREFIX.length))
    : null;
}

function readStoredClipboard(): ScriptClipboardData | null {
  return Option.getOrNull(
    Option.liftThrowable(() =>
      parseClipboardJson(localStorage.getItem(LOCAL_STORAGE_KEY) ?? ""),
    )(),
  );
}

/**
 * Handle native copy event - write to clipboard without permission prompt.
 * Call this from a 'copy' event handler.
 */
export function handleNativeCopy(
  event: ClipboardEvent,
  data: ScriptClipboardData,
): void {
  const text = encodeJson(data);
  if (Option.isNone(text)) return;
  const serialized = CLIPBOARD_PREFIX + text.value;

  // Write to native clipboard via the event (no permission needed)
  event.clipboardData?.setData("text/plain", serialized);
  event.preventDefault();

  // Also save to localStorage as fallback
  localStorage.setItem(LOCAL_STORAGE_KEY, text.value);
}

/**
 * Handle native paste event - read from clipboard without permission prompt.
 * Call this from a 'paste' event handler.
 */
export function handleNativePaste(
  event: ClipboardEvent,
): ScriptClipboardData | null {
  const text = event.clipboardData?.getData("text/plain") ?? "";

  // Supplied text takes precedence, even when invalid or unrelated to a script.
  // Only fall back when the browser cannot provide clipboard text.
  const data = text ? parseClipboardText(text) : readStoredClipboard();
  if (data) event.preventDefault();
  return data;
}

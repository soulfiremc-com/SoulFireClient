import type { JsonValue } from "@bufbuild/protobuf";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { useQueryClient } from "@tanstack/react-query";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import type { SettingsDefinition } from "@/generated/soulfire/common_pb";
import {
  type SettingSave,
  settingDisplayName,
  settingWriteAtom,
} from "@/components/setting-atoms.ts";
import type { SettingTarget } from "@/lib/operation-scope.ts";

export type SettingWriteStatus = "idle" | "pending" | "success" | "error";

/** The state of the writes this field started. */
export function settingWriteStatus(
  started: boolean,
  result: AsyncResult.AsyncResult<unknown, unknown>,
): SettingWriteStatus {
  if (!started) return "idle";
  if (result.waiting) return "pending";
  if (AsyncResult.isInitial(result)) return "idle";
  return AsyncResult.isSuccess(result) ? "success" : "error";
}

/**
 * Picks the value a setting shows. Toggles and option pickers have no draft
 * state, so they show the chosen value while it saves instead of waiting for
 * the refetch. Without a server, the chosen value stays in this session.
 */
function getShownSettingValue(
  definition: SettingsDefinition | undefined,
  storedValue: JsonValue,
  pending: { value: JsonValue } | undefined,
  unsaved: { value: JsonValue } | undefined,
): JsonValue {
  if (unsaved) return unsaved.value;
  const type = definition?.type.case;
  if (pending !== undefined && (type === "bool" || type === "combo")) {
    return pending.value;
  }
  return storedValue;
}

/** Saves one setting value and reports what the field should show. */
export function useSettingValueMutation(options: {
  definition: SettingsDefinition | undefined;
  target: SettingTarget;
  namespace: string;
  settingKey: string;
  storedValue: JsonValue;
  persisted: boolean;
  save: SettingSave;
}) {
  const { definition, namespace, settingKey } = options;
  const type = definition?.type.case;
  const queryClient = useQueryClient();
  const atom = settingWriteAtom({
    target: options.target,
    namespace,
    key: settingKey,
    action: "value",
  });
  const result = useAtomValue(atom);
  const write = useAtomSet(atom);
  const writeAsync = useAtomSet(atom, { mode: "promise" });
  const [unsavedValue, setUnsavedValue] = useState<{ value: JsonValue }>();
  const [lastValue, setLastValue] = useState<{ value: JsonValue }>();
  const status = settingWriteStatus(lastValue !== undefined, result);
  const name = settingDisplayName(definition, `${namespace}:${settingKey}`);
  const start = (value: JsonValue) => {
    if (!options.persisted) setUnsavedValue({ value });
    setLastValue({ value });
    return {
      queryClient,
      name,
      write: options.save(namespace, settingKey, value),
    };
  };
  const saveNow = (value: JsonValue) => {
    write(start(value));
  };
  return {
    value: getShownSettingValue(
      definition,
      options.storedValue,
      status === "pending" ? lastValue : undefined,
      unsavedValue,
    ),
    pending: status === "pending",
    status,
    // Toggles and option pickers save at once. Fields with drafts await the
    // save, so they can keep the draft and handle the failure themselves.
    changeCallback:
      type === "bool" || type === "combo" || type === undefined
        ? saveNow
        : (value: JsonValue) => writeAsync(start(value)),
    reset: saveNow,
  };
}

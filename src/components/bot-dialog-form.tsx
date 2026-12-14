import { type KeyboardEvent, type SubmitEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { DialogInput, ServerDialog } from "@/generated/soulfire/bot_pb";
import { getNumericSettingValue } from "@/lib/numeric-setting-value";
import {
  acknowledgeServerInputDraft,
  createServerInputDraft,
  editServerInputDraft,
  type ServerInputDraft,
  syncServerInputDraft,
} from "@/lib/server-input-draft";
import { cn } from "@/lib/utils";

import { Record as Rec } from "effect";

function inputValue(input: DialogInput["input"]): string {
  switch (input.case) {
    case "text": {
      return input.value.initial;
    }
    case "boolean": {
      return String(input.value.initial);
    }
    case "singleOption": {
      return input.value.initialOptionId;
    }
    case "numberRange": {
      return String(input.value.initial);
    }
    case undefined:
    default: {
      return "";
    }
  }
}

/**
 * Enter in a single-line input would submit with the first button, which can
 * be any server action. Only a button the user activates submits the dialog.
 */
function preventImplicitSubmit(event: KeyboardEvent) {
  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
    event.preventDefault();
  }
}

export function BotDialogForm({
  dialog,
  pending,
  onSubmit,
}: {
  dialog: ServerDialog;
  pending: boolean;
  onSubmit: (
    buttonIndex: number,
    inputValues: Record<string, string>,
  ) => Promise<ServerDialog | undefined>;
}) {
  const { t } = useTranslation("instance");
  const id = useId();
  const [drafts, setDrafts] = useState(
    () => new Map<string, ServerInputDraft>(),
  );
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized value for the lifetime of the component.
  const [actions] = useState(() =>
    dialog.actions.map((button, index) => ({
      button,
      index,
      id: `${id}-action-${index}`,
    })),
  );
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized value for the lifetime of the component.
  const [body] = useState(() =>
    dialog.body.map((element, index) => ({
      element: element.element,
      id: `${id}-body-${index}`,
    })),
  );
  const currentDrafts = new Map(drafts);
  let changed = false;
  for (const { input } of dialog.inputs) {
    if (!input.case) continue;
    const key = input.value.key;
    const draft = drafts.get(key);
    const current = draft
      ? syncServerInputDraft(draft, inputValue(input))
      : createServerInputDraft(inputValue(input));
    currentDrafts.set(key, current);
    changed ||= current !== draft;
  }
  if (changed) setDrafts(currentDrafts);
  const values = Rec.fromEntries(
    Array.from(currentDrafts, ([key, draft]) => [key, draft.value]),
  );
  const update = (input: DialogInput["input"], value: string) => {
    if (!input.case) return;
    setDrafts((current) =>
      new Map(current).set(
        input.value.key,
        editServerInputDraft(
          current.get(input.value.key) ??
            createServerInputDraft(inputValue(input)),
          value,
          pending,
        ),
      ),
    );
  };

  const submitDialog = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = event.nativeEvent.submitter;
    const index =
      submitter instanceof HTMLButtonElement ? Number(submitter.value) : 0;
    if (pending) return;
    const inputValues = new Map(Rec.toEntries(values));
    if (index === -1) {
      // Cancel keeps native range values when their text drafts are incomplete.
      for (const { input } of dialog.inputs) {
        if (input.case !== "numberRange") continue;
        const { key, start, end } = input.value;
        const draft = inputValues.get(key);
        if (
          !draft?.trim() ||
          getNumericSettingValue(
            Number(draft),
            Math.min(start, end),
            Math.max(start, end),
            false,
          ) === undefined
        ) {
          inputValues.delete(key);
        }
      }
    }
    const acknowledge = (updated: ServerDialog | undefined) => {
      if (updated?.screenId !== dialog.screenId) return;
      setDrafts((current) => {
        const next = new Map(current);
        for (const { input } of updated.inputs) {
          if (!input.case) continue;
          const key = input.value.key;
          const draft = current.get(key);
          const submitted = inputValues.get(key);
          if (draft && submitted !== undefined) {
            next.set(
              key,
              acknowledgeServerInputDraft(draft, submitted, inputValue(input)),
            );
          }
        }
        return next;
      });
    };
    // Like an async caller, treat a thrown error as a failed submit.
    void Promise.resolve()
      .then(() => onSubmit(index, Rec.fromEntries(inputValues)))
      .then(acknowledge, () => {
        // The mutation reports the error. Keep all local drafts for a retry.
      });
  };

  return (
    <form
      onSubmit={submitDialog}
      className="flex min-w-0 flex-col gap-4 wrap-anywhere"
    >
      <p className="font-medium">{dialog.title}</p>
      {body.map(({ element, id: elementId }) => {
        if (element.case === "plainMessage")
          return (
            <p key={elementId} className="text-sm whitespace-pre-wrap">
              {element.value.contents}
            </p>
          );
        if (element.case === "item")
          return (
            <p key={elementId} className="text-sm">
              {element.value.description ?? element.value.itemId} ×{" "}
              {element.value.count}
            </p>
          );
        return null;
      })}
      {dialog.inputs.length > 0 && (
        <FieldGroup>
          {dialog.inputs.map(({ input }) => {
            if (!input.case) return null;
            const control = input.value;
            const fieldId = `${id}-${control.key}`;
            const value = values[control.key] ?? "";
            if (input.case === "boolean")
              return (
                <Field key={control.key} orientation="horizontal">
                  <Checkbox
                    id={fieldId}
                    checked={value === "true"}
                    onCheckedChange={(checked) => {
                      update(input, String(checked));
                    }}
                  />
                  <FieldLabel htmlFor={fieldId}>
                    {control.label || control.key}
                  </FieldLabel>
                </Field>
              );
            return (
              <Field
                key={control.key}
                data-disabled={
                  input.case === "numberRange" &&
                  input.value.start === input.value.end
                }
              >
                <FieldLabel
                  id={`${fieldId}-label`}
                  htmlFor={fieldId}
                  className={cn(
                    "labelVisible" in control &&
                      !control.labelVisible &&
                      "sr-only",
                  )}
                >
                  {control.label || control.key}
                </FieldLabel>
                {input.case === "text" &&
                  (input.value.multiline ? (
                    <Textarea
                      id={fieldId}
                      value={value}
                      maxLength={input.value.maxLength}
                      rows={Math.min(input.value.multilineMaxLines || 3, 10)}
                      onChange={(event) => {
                        update(input, event.target.value);
                      }}
                    />
                  ) : (
                    <Input
                      id={fieldId}
                      value={value}
                      maxLength={input.value.maxLength}
                      onKeyDown={preventImplicitSubmit}
                      onChange={(event) => {
                        update(input, event.target.value);
                      }}
                    />
                  ))}
                {input.case === "singleOption" && (
                  <Select
                    value={value}
                    onValueChange={(selected) => {
                      if (selected !== null) update(input, selected);
                    }}
                    items={input.value.options.map((option) => ({
                      value: option.id,
                      label: option.display,
                    }))}
                  >
                    <SelectTrigger id={fieldId} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    {/* Base UI names the trigger but not the option list. */}
                    <SelectContent
                      listProps={{ "aria-labelledby": `${fieldId}-label` }}
                    >
                      <SelectGroup>
                        {input.value.options.map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            {option.display}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                )}
                {input.case === "numberRange" && (
                  <Input
                    id={fieldId}
                    type="number"
                    value={value}
                    min={Math.min(input.value.start, input.value.end)}
                    max={Math.max(input.value.start, input.value.end)}
                    step="any"
                    required
                    onKeyDown={preventImplicitSubmit}
                    onChange={(event) => {
                      update(input, event.target.value);
                    }}
                    disabled={input.value.start === input.value.end}
                  />
                )}
              </Field>
            );
          })}
        </FieldGroup>
      )}
      <div className="flex flex-wrap gap-2">
        {actions.map(({ button, index, id: actionId }) => (
          <Button
            key={actionId}
            type="submit"
            value={index}
            variant="outline"
            className="h-auto min-h-8 max-w-full whitespace-normal"
            title={button.tooltip}
            disabled={pending}
          >
            {button.label || t("bots.dialogPanel.submit")}
          </Button>
        ))}
        {dialog.canCloseWithEscape && (
          <Button
            type="submit"
            value={-1}
            variant="ghost"
            formNoValidate
            disabled={pending}
          >
            {t("bots.dialogPanel.dismiss")}
          </Button>
        )}
      </div>
    </form>
  );
}

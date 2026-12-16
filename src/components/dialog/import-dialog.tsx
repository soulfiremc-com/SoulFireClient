import { createRpcClient } from "@/lib/rpc";
import { toFormSchema } from "@/lib/form-validation";
import { Cause, Console, Effect, Schema } from "effect";
import { Atom } from "effect/reactivity";

import { useForm } from "@tanstack/react-form";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useRouteContext } from "@tanstack/react-router";
import { ClipboardIcon, FileIcon, GlobeIcon, TextIcon } from "lucide-react";
import type { ReactNode } from "react";
import { use, useCallback, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { TransportContext } from "@/components/providers/transport-context.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Credenza,
  CredenzaBody,
  CredenzaContent,
  CredenzaDescription,
  CredenzaHeader,
  CredenzaTitle,
} from "@/components/ui/credenza.tsx";
import { Field, FieldError, FieldLabel } from "@/components/ui/field.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Separator } from "@/components/ui/separator.tsx";
import { Textarea } from "@/components/ui/textarea.tsx";
import { InstancePermission } from "@/generated/soulfire/common_pb";
import { DownloadService } from "@/generated/soulfire/download_pb";
import { decodeTextDownload, DownloadHttpError } from "@/lib/download.ts";
import { desktop, isDesktopApp } from "@/lib/desktop.ts";
import { useLatestEffect } from "@/hooks/use-latest-effect.ts";
import { externalCall } from "@/lib/external-call.ts";
import { readImportText } from "@/lib/import-read.ts";
import { hasInstancePermission } from "@/lib/utils.tsx";

export interface ImportTextInput {
  defaultValue: string;
}

export interface ImportDialogProps {
  title: string;
  description: string;
  closer: () => void;
  listener: (data: string) => void;
  isPending?: boolean;
  filters: {
    name: string;
    mimeType: string;
    extensions: string[];
  }[];
  allowMultiple: boolean;
  textInput: ImportTextInput | null;
  extraContent?: ReactNode;
}

export default function ImportDialog(props: ImportDialogProps) {
  const [menuState, setMenuState] = useState<"main" | "url">("main");

  switch (menuState) {
    case "url": {
      return <UrlDialog {...props} />;
    }
    case "main": {
      return (
        <MainDialog
          {...props}
          openUrlDialog={() => {
            setMenuState("url");
          }}
        />
      );
    }
    default: {
      return menuState satisfies never;
    }
  }
}

function UrlDialog(props: ImportDialogProps) {
  const { t } = useTranslation("common");
  const transport = use(TransportContext);
  const instanceInfoQueryOptions = useRouteContext({
    from: "/_dashboard/instance/$instance",
    select: (context) => context.instanceInfoQueryOptions,
  });
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);

  // Unmounting the dialog interrupts the download.
  const { runExit: download } = useLatestEffect();

  const urlSchema = Schema.Struct({
    url: Schema.String.check(
      Schema.makeFilter(
        (value) => URL.canParse(value) || t("dialog.import.url.form.url.empty"),
      ),
    ),
  });

  const form = useForm({
    defaultValues: {
      url: "",
    },
    validators: {
      onSubmit: toFormSchema(urlSchema),
    },
    onSubmit: ({ value }) => {
      if (transport === null) return undefined;
      return download(
        createRpcClient(DownloadService, transport)
          .download({
            instanceId: instanceInfo.id,
            uri: value.url,
            headers: [],
          })
          .pipe(
            Effect.flatMap(decodeTextDownload),
            Effect.tap((text) =>
              Effect.sync(() => {
                if (!text.trim()) {
                  toast.error(t("dialog.import.url.toast.empty"));
                  return;
                }
                props.listener(text);
                toast.success(t("dialog.import.url.toast.success"));
              }),
            ),
            Effect.tapCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.void
                : cause.pipe(
                    Cause.squash,
                    Console.error,
                    Effect.andThen(
                      Effect.sync(() => {
                        const error = Cause.squash(cause);
                        toast.error(
                          Schema.is(DownloadHttpError)(error)
                            ? t("dialog.import.url.toast.httpError", {
                                status: error.statusCode,
                              })
                            : t("dialog.import.url.toast.error"),
                        );
                      }),
                    ),
                  ),
            ),
            Effect.catch((error) =>
              Effect.logDebug(
                "Reported import failure",
                error instanceof Error ? error.name : typeof error,
              ),
            ),
            Effect.asVoid,
          ),
      );
    },
  });

  return (
    <Credenza open onOpenChange={props.closer}>
      <CredenzaContent className="min-w-0">
        <form
          className="min-w-0"
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <CredenzaHeader>
            <CredenzaTitle>{props.title}</CredenzaTitle>
            <CredenzaDescription>
              {t("dialog.import.url.description")}
            </CredenzaDescription>
          </CredenzaHeader>
          <CredenzaBody className="pb-4 md:pb-0">
            <div className="flex flex-col gap-4">
              <form.Field name="url">
                {(field) => {
                  const isInvalid =
                    field.state.meta.isTouched && !field.state.meta.isValid;
                  return (
                    <Field data-invalid={isInvalid}>
                      <FieldLabel htmlFor={field.name} className="sr-only">
                        {t("dialog.import.url.form.url.placeholder")}
                      </FieldLabel>
                      <Input
                        id={field.name}
                        name={field.name}
                        placeholder={t(
                          "dialog.import.url.form.url.placeholder",
                        )}
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(e) => {
                          field.handleChange(e.currentTarget.value);
                        }}
                        type="url"
                        inputMode="url"
                        disabled={props.isPending}
                        aria-invalid={isInvalid}
                        aria-describedby={
                          isInvalid ? `${field.name}-error` : undefined
                        }
                      />
                      {isInvalid && (
                        <FieldError
                          id={`${field.name}-error`}
                          errors={field.state.meta.errors}
                        />
                      )}
                    </Field>
                  );
                }}
              </form.Field>
              <form.Subscribe selector={(state) => state.isSubmitting}>
                {(isSubmitting) => (
                  <Button
                    type="submit"
                    variant="secondary"
                    className="w-full"
                    disabled={isSubmitting || props.isPending}
                    aria-busy={isSubmitting || props.isPending}
                  >
                    <GlobeIcon />
                    <span>
                      {t(
                        isSubmitting
                          ? "dialog.import.url.toast.loading"
                          : "dialog.import.url.submit",
                      )}
                    </span>
                  </Button>
                )}
              </form.Subscribe>
            </div>
          </CredenzaBody>
        </form>
      </CredenzaContent>
    </Credenza>
  );
}

function MainDialog(
  props: ImportDialogProps & {
    openUrlDialog: () => void;
  },
) {
  const { t } = useTranslation("common");
  const instanceInfoQueryOptions = useRouteContext({
    from: "/_dashboard/instance/$instance",
    select: (context) => context.instanceInfoQueryOptions,
  });
  const { data: instanceInfo } = useSuspenseQuery(instanceInfoQueryOptions);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // One read runs at a time. A new read, leaving the dialog or unmounting
  // interrupts it, so a late result is never imported.
  const reader = useLatestEffect();
  const isPending = props.isPending || reader.running;

  const read = <E,>(
    load: Effect.Effect<readonly string[], E>,
    source: "file" | "clipboard",
  ) => {
    reader.run(
      load.pipe(
        Effect.tap((texts) =>
          Effect.sync(() => {
            // No files means the user closed the file picker.
            if (texts.length === 0 && source === "file") return;
            if (texts.some((text) => text.includes("\u0000"))) {
              toast.error(t("dialog.import.main.unsupportedFile"));
              return;
            }
            if (texts.every((text) => !text.trim())) {
              toast.error(
                t(
                  source === "file"
                    ? "dialog.import.main.emptyFile"
                    : "dialog.import.main.emptyClipboard",
                ),
              );
              return;
            }
            // A blank line keeps files apart, so multi-line formats such as
            // cookie jars stay one entry per file.
            props.listener(texts.join("\n\n"));
          }),
        ),
        Effect.tapCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : cause.pipe(
                Cause.squash,
                Console.error,
                Effect.andThen(
                  Effect.sync(() => {
                    toast.error(
                      t(
                        source === "file"
                          ? "dialog.import.main.fileError"
                          : "dialog.import.main.clipboardError",
                      ),
                    );
                  }),
                ),
              ),
        ),
        Effect.catch((error) =>
          Effect.logDebug(
            "Reported import failure",
            error instanceof Error ? error.name : typeof error,
          ),
        ),
        Effect.asVoid,
      ),
    );
  };

  // Handle Ctrl+V paste - uses native event to avoid permission prompts
  const handlePaste = useCallback(
    (event: React.ClipboardEvent) => {
      if (isPending) return;
      // Ignore if typing in an input or textarea
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      const text = event.clipboardData.getData("text/plain");
      if (text) {
        event.preventDefault();

        props.listener(text);
      }
    },
    [props, isPending],
  );

  return (
    <Credenza
      open
      onOpenChange={() => {
        reader.run(Atom.Interrupt);
        props.closer();
      }}
    >
      <CredenzaContent className="min-w-0">
        <div className="min-w-0" onPaste={handlePaste}>
          <CredenzaHeader>
            <CredenzaTitle>{props.title}</CredenzaTitle>
            <CredenzaDescription>{props.description}</CredenzaDescription>
          </CredenzaHeader>
          <CredenzaBody className="pb-4 md:pb-0">
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap justify-between gap-4">
                {!isDesktopApp() && (
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={props.filters.map((f) => f.mimeType).join(",")}
                    multiple={props.allowMultiple}
                    className="hidden"
                    disabled={isPending}
                    onChange={(e) => {
                      const target = e.target;
                      if (!target.files) {
                        return;
                      }

                      const files = Array.from(target.files);
                      target.value = "";
                      if (files.length === 0 || isPending) return;
                      read(
                        Effect.forEach(files, readImportText, {
                          concurrency: "unbounded",
                        }),
                        "file",
                      );
                    }}
                  />
                )}
                <Button
                  variant="secondary"
                  className="h-auto min-w-0 flex-1 basis-40 whitespace-normal"
                  disabled={isPending}
                  onClick={() => {
                    if (isDesktopApp()) {
                      read(
                        Effect.gen(function* () {
                          const downloadsDir = yield* externalCall(() =>
                            desktop.path.downloadDir(),
                          );
                          const input = yield* externalCall(() =>
                            desktop.dialog.open({
                              title: props.title,
                              filters: props.filters,
                              defaultPath: downloadsDir,
                              multiple: props.allowMultiple,
                              directory: false,
                            }),
                          );
                          if (input === null) return [];
                          const toParse: string[] = Array.isArray(input)
                            ? input
                            : [input];
                          return yield* Effect.forEach(
                            toParse,
                            (file) =>
                              externalCall(() => desktop.fs.readTextFile(file)),
                            { concurrency: 1 },
                          );
                        }),
                        "file",
                      );
                    } else {
                      fileInputRef.current?.click();
                    }
                  }}
                >
                  <FileIcon />
                  <span>{t("dialog.import.main.fromFile")}</span>
                </Button>
                {hasInstancePermission(
                  instanceInfo,
                  InstancePermission.DOWNLOAD_URL,
                ) && (
                  <Button
                    variant="secondary"
                    className="h-auto min-w-0 flex-1 basis-40 whitespace-normal"
                    disabled={isPending}
                    onClick={() => {
                      reader.run(Atom.Interrupt);
                      props.openUrlDialog();
                    }}
                  >
                    <GlobeIcon />
                    <span>{t("dialog.import.main.fromUrl")}</span>
                  </Button>
                )}
                <Button
                  variant="secondary"
                  className="h-auto min-w-0 flex-1 basis-40 whitespace-normal"
                  disabled={isPending}
                  onClick={() => {
                    read(
                      Effect.gen(function* () {
                        const mimeTypes = new Set(
                          props.filters.map((f) => f.mimeType),
                        );
                        const items = yield* externalCall(() =>
                          navigator.clipboard.read(),
                        );
                        let clipboardEntries = items
                          .map((item) => ({
                            item,
                            firstSupportedType: item.types.find((type) =>
                              mimeTypes.has(type),
                            ),
                          }))
                          .filter(
                            (
                              e,
                            ): e is typeof e & {
                              firstSupportedType: string;
                            } => e.firstSupportedType !== undefined,
                          );
                        if (
                          !props.allowMultiple &&
                          clipboardEntries.length > 1
                        ) {
                          toast.warning(
                            t("dialog.import.main.firstClipboardItem"),
                          );
                          clipboardEntries = clipboardEntries.slice(0, 1);
                        }
                        return yield* Effect.forEach(
                          clipboardEntries,
                          (entry) =>
                            externalCall(() =>
                              entry.item.getType(entry.firstSupportedType),
                            ).pipe(
                              Effect.flatMap((blob) =>
                                externalCall(() => blob.text()),
                              ),
                            ),
                          { concurrency: 1 },
                        );
                      }),
                      "clipboard",
                    );
                  }}
                >
                  <ClipboardIcon />
                  <span>{t("dialog.import.main.fromClipboard")}</span>
                </Button>
              </div>
              {props.textInput !== null && (
                <TextInput
                  {...props}
                  isPending={isPending}
                  textInput={props.textInput}
                />
              )}
              {props.extraContent && (
                <>
                  <Separator orientation="horizontal" />
                  {props.extraContent}
                </>
              )}
            </div>
          </CredenzaBody>
        </div>
      </CredenzaContent>
    </Credenza>
  );
}

function TextInput(
  props: Omit<ImportDialogProps, "textInput"> & {
    textInput: ImportTextInput;
  },
) {
  const { t } = useTranslation("common");
  const [inputText, setInputText] = useState(props.textInput.defaultValue);
  const [showEmptyError, setShowEmptyError] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const textareaId = useId();
  return (
    <>
      <Separator orientation="horizontal" />
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!inputText.trim()) {
            setShowEmptyError(true);
            textareaRef.current?.focus();
            return;
          }
          props.listener(inputText);
        }}
      >
        <Field data-invalid={showEmptyError}>
          <FieldLabel htmlFor={textareaId} className="sr-only">
            {t("dialog.import.main.textarea.label")}
          </FieldLabel>
          <Textarea
            ref={textareaRef}
            id={textareaId}
            autoFocus
            data-ph-no-capture
            className="max-h-64 min-h-24 overflow-y-auto"
            disabled={props.isPending}
            placeholder={t("dialog.import.main.textarea.placeholder")}
            value={inputText}
            aria-invalid={showEmptyError}
            onChange={(e) => {
              setInputText(e.currentTarget.value);
              setShowEmptyError(false);
            }}
          />
          {showEmptyError && (
            <FieldError>{t("dialog.import.main.textarea.empty")}</FieldError>
          )}
        </Field>
        <Button
          type="submit"
          variant="secondary"
          className="w-full"
          disabled={props.isPending}
          aria-busy={props.isPending}
        >
          <TextIcon />
          <span>{t("dialog.import.main.textarea.submit")}</span>
        </Button>
      </form>
    </>
  );
}

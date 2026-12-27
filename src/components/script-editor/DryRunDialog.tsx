import { nowDate } from "@/lib/clock.ts";
import {
  ScriptEditorBoundary,
  type ScriptEditorBindings,
} from "@/components/script-editor/script-editor-bindings";
import { useAtomAction } from "@/hooks/use-atom-action";
import { forkApp } from "@/lib/runtime";
import { createRpcClient } from "@/lib/rpc";
import type { Transport } from "@connectrpc/connect";
import { useAtomValue } from "@effect/atom-react";
import { Cause, Effect, Exit, Record as Rec, Schema, Stream } from "effect";
import { TaggedError as TaggedFailure } from "effect/Schema";
import { Atom } from "effect/reactivity";

import { useSelector } from "@tanstack/react-store";
import { FlaskConical, LoaderCircle } from "lucide-react";
import { use, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TransportContext } from "@/components/providers/transport-context";
import { getNodeDefinition } from "@/components/script-editor/nodes/types";
import { sameNodeLabels } from "@/components/script-editor/node-label";
import { Button } from "@/components/ui/button";
import {
  Credenza,
  CredenzaBody,
  CredenzaContent,
  CredenzaDescription,
  CredenzaHeader,
  CredenzaTitle,
  CredenzaTrigger,
} from "@/components/ui/credenza";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  type ScriptEvent,
  ScriptService,
} from "@/generated/soulfire/script_pb";
import {
  StreamHandlerError,
  streamHandlerFailure,
  valueToJson,
} from "@/lib/protobuf";
import { InvalidMockInput, parseMockInputs } from "@/lib/script-dry-run";
import { ExecutionLogs } from "./ExecutionLogs";
import { getNodeDisplayLabel } from "./node-label";
import type { LogEntry, LogLevel } from "./types";
import { isOneOf } from "@/lib/is-one-of";
import { displayText } from "@/lib/display-text";
import { stringifyJson } from "@/lib/json.ts";

const LOG_LEVELS: readonly LogLevel[] = ["debug", "info", "warn", "error"];

interface RunResult {
  status: "idle" | "completed" | "failed" | "cancelled";
  error: string | null;
}

/** The dry run stream ended before the script finished. */
class DryRunIncompleteError extends TaggedFailure<
  DryRunIncompleteError,
  { readonly brand: unique symbol }
>()("DryRunIncompleteError", {}) {}

/**
 * Runs a saved script once with mock trigger outputs and reports each event.
 * It succeeds with whether the script succeeded. Each dialog makes its own
 * atom, so closing the dialog stops the run.
 */
const makeDryRunAtom = () =>
  Atom.fn(
    Effect.fn("dryRunScript")(function* ({
      transport,
      request,
      onEvent,
    }: {
      readonly transport: Transport;
      readonly request: {
        readonly instanceId: string;
        readonly scriptId: string;
        readonly triggerNodeId: string;
        readonly mockInputs: ReturnType<typeof parseMockInputs>;
      };
      readonly onEvent: (event: ScriptEvent) => void;
    }) {
      const mockInputs = yield* request.mockInputs.pipe(
        Effect.mapError((cause) => StreamHandlerError.make({ cause })),
      );
      let success: boolean | undefined;
      yield* createRpcClient(ScriptService, transport)
        .dryRunScript({ ...request, mockInputs })
        .pipe(
          Stream.runForEach((event) =>
            Effect.try({
              try: () => {
                if (event.event.case === "scriptCompleted")
                  success = event.event.value.success;
                onEvent(event);
              },
              catch: (cause) => StreamHandlerError.make({ cause }),
            }),
          ),
        );
      if (success === undefined) return yield* DryRunIncompleteError.make({});
      return success;
    }),
  );

export function DryRunDialog(props: { instanceId: string }) {
  return <ScriptEditorBoundary view={DryRunDialogView} props={props} />;
}

function DryRunDialogView({
  editor,
  props: { instanceId },
}: ScriptEditorBindings<{ instanceId: string }>) {
  const transport = use(TransportContext);
  const { t } = useTranslation("instance");
  const id = useId();
  const nodes = useSelector(editor.document, (s) => s.nodes, {
    compare: sameNodeLabels,
  });
  const isDirty = useSelector(editor.document, (s) => s.isDirty);
  const scriptId = useSelector(editor.document, (s) => s.scriptId);
  const [open, setOpen] = useState(false);
  const [selectedTrigger, setSelectedTrigger] = useState("");
  const [mockInputs, setMockInputs] = useState<Record<string, string>>({});
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const nextLogId = useRef(0);
  const triggerNodes = useMemo(
    () => nodes.filter((node) => getNodeDefinition(node.type ?? "")?.isTrigger),
    [nodes],
  );
  const selectedNode = triggerNodes.find((node) => node.id === selectedTrigger);
  const triggerItems = useMemo(
    () =>
      triggerNodes.map((node) => ({
        value: node.id,
        label: displayText(
          node.data["label"] ??
            getNodeDefinition(node.type ?? "")?.label ??
            node.id,
        ),
      })),
    [triggerNodes],
  );
  const triggerOutputs =
    getNodeDefinition(selectedNode?.type ?? "")?.outputs.filter(
      (port) => port.type !== "execution",
    ) ?? [];
  const needsSave = !scriptId || isDirty;

  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized atom for the lifetime of the component.
  const [dryRunAtom] = useState(makeDryRunAtom);
  const isPending = useAtomValue(dryRunAtom).waiting;
  const dryRun = useAtomAction(dryRunAtom);
  const cancel = () => {
    void dryRun(Atom.Interrupt);
  };
  const [result, setResult] = useState<RunResult>({
    status: "idle",
    error: null,
  });
  const fail = (error_: unknown) => {
    const error = streamHandlerFailure(error_);
    const port = Schema.is(InvalidMockInput)(error)
      ? triggerOutputs.find((candidate) => candidate.id === error.portId)
      : undefined;
    setResult({
      status: "failed",
      error: port
        ? t("scripts.editor.dryRun.invalidInput", {
            name: port.label,
            type: port.type,
          })
        : Schema.is(DryRunIncompleteError)(error)
          ? t("scripts.editor.dryRun.incomplete")
          : error instanceof Error
            ? error.message
            : String(error),
    });
  };

  const nodeName = (nodeId: string) =>
    getNodeDisplayLabel(editor.document.get().nodes, nodeId) ?? nodeId;
  const addLog = (
    level: LogLevel,
    message: string,
    nodeId: string | null = null,
  ) => {
    const entry: LogEntry = {
      id: `${id}-log-${nextLogId.current++}`,
      timestamp: nowDate(),
      level,
      message,
      nodeId,
    };
    setLogs((previous) => [...previous, entry].slice(-500));
  };
  const showEvent = (response: ScriptEvent) => {
    const event = response.event;
    switch (event.case) {
      case "nodeStarted": {
        addLog(
          "debug",
          t("scripts.nodeStarted", {
            nodeId: nodeName(event.value.nodeId),
          }),
          event.value.nodeId,
        );
        break;
      }
      case "nodeCompleted": {
        const outputs = Rec.fromEntries(
          Rec.toEntries(event.value.outputs).map(([key, value]) => [
            key,
            valueToJson(value),
          ]),
        );
        const outputText =
          Rec.keys(outputs).length > 0 ? stringifyJson(outputs) : "";
        addLog(
          "debug",
          `${t("scripts.nodeCompleted", { nodeId: nodeName(event.value.nodeId) })}${outputText ? ` ${outputText}` : ""}`,
          event.value.nodeId,
        );
        break;
      }
      case "nodeError": {
        addLog("error", event.value.errorMessage, event.value.nodeId);
        break;
      }
      case "scriptLog": {
        addLog(
          isOneOf(event.value.level, LOG_LEVELS) ? event.value.level : "info",
          event.value.message,
          event.value.nodeId ?? null,
        );
        break;
      }
      case "executionStats": {
        addLog(
          "info",
          t("scripts.editor.dryRun.stats", {
            count: Number(event.value.nodeCount),
          }),
        );
        break;
      }
      case "scriptCompleted":
      case "scriptStarted":
      case undefined: {
        break;
      }
    }
  };

  const run = (form: FormData) => {
    const saved = editor.document.get();
    if (!saved.scriptId || saved.isDirty) {
      setResult({
        status: "failed",
        error: t("scripts.editor.dryRun.saveFirst"),
      });
      return;
    }
    if (!transport || !selectedNode) {
      setResult({
        status: "failed",
        error: t("scripts.editor.dryRun.unavailable"),
      });
      return;
    }
    const inputs = Rec.fromEntries(
      triggerOutputs.map((port) => [port.id, formText(form.get(port.id))]),
    );
    forkApp(
      dryRun({
        transport,
        request: {
          instanceId,
          scriptId: saved.scriptId,
          triggerNodeId: selectedNode.id,
          mockInputs: parseMockInputs(triggerOutputs, inputs),
        },
        onEvent: showEvent,
      }).pipe(
        Effect.flatMap((exit) =>
          Effect.sync(() => {
            if (Exit.isSuccess(exit)) {
              setResult({
                status: exit.value ? "completed" : "failed",
                error: null,
              });
            } else if (Cause.hasInterruptsOnly(exit.cause)) {
              setResult({ status: "cancelled", error: null });
            } else {
              fail(exit.cause.pipe(Cause.squash));
            }
          }),
        ),
      ),
    );
  };

  if (triggerNodes.length === 0) return null;

  return (
    <Credenza
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) cancel();
      }}
    >
      <CredenzaTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            title={t("scripts.editor.dryRun.tooltip")}
          />
        }
      >
        <FlaskConical data-icon="inline-start" />
        {t("scripts.editor.dryRun.button")}
      </CredenzaTrigger>
      <CredenzaContent className="max-h-[90dvh] overflow-y-auto">
        <CredenzaHeader>
          <CredenzaTitle>{t("scripts.editor.dryRun.title")}</CredenzaTitle>
          <CredenzaDescription>
            {t("scripts.editor.dryRun.description")}
          </CredenzaDescription>
        </CredenzaHeader>
        <CredenzaBody>
          <form
            action={run}
            onSubmit={() => {
              setLogs([]);
            }}
            className="flex flex-col gap-4"
          >
            <Field>
              <FieldLabel htmlFor={`${id}-trigger`}>
                {t("scripts.editor.dryRun.triggerNode")}
              </FieldLabel>
              <Select
                items={triggerItems}
                value={selectedTrigger || null}
                onValueChange={(value) => {
                  setSelectedTrigger(value ?? "");
                  setMockInputs({});
                }}
                disabled={isPending}
              >
                <SelectTrigger id={`${id}-trigger`} className="w-full">
                  <SelectValue
                    placeholder={t("scripts.editor.dryRun.selectTrigger")}
                  />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {triggerItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldDescription>
                {t("scripts.editor.dryRun.triggerDescription")}
              </FieldDescription>
            </Field>
            {triggerOutputs.length > 0 && (
              <FieldDescription id={`${id}-hint`}>
                {t("scripts.editor.dryRun.inputHint")}
              </FieldDescription>
            )}
            {triggerOutputs.map((port) => (
              <Field key={`${selectedTrigger}:${port.id}`}>
                <FieldLabel htmlFor={`${id}-${port.id}`}>
                  {port.label}
                </FieldLabel>
                <Input
                  id={`${id}-${port.id}`}
                  name={port.id}
                  value={mockInputs[port.id] ?? ""}
                  onChange={(event) => {
                    setMockInputs((previous) => ({
                      ...previous,
                      [port.id]: event.target.value,
                    }));
                  }}
                  aria-describedby={`${id}-hint`}
                  disabled={isPending}
                  placeholder={t("scripts.editor.dryRun.valuePlaceholder", {
                    type: port.type,
                  })}
                  className="h-8 text-sm"
                />
              </Field>
            ))}
            {needsSave && (
              <FieldDescription>
                {t("scripts.editor.dryRun.saveFirst")}
              </FieldDescription>
            )}
            {result.error && !isPending && (
              <FieldError>{result.error}</FieldError>
            )}
            <div className="flex gap-2">
              <Button
                type="submit"
                disabled={!selectedNode || needsSave || !transport || isPending}
                className="flex-1"
              >
                {isPending ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <FlaskConical className="size-4" />
                )}
                <span>
                  {t(
                    isPending
                      ? "scripts.editor.dryRun.running"
                      : "scripts.editor.dryRun.start",
                  )}
                </span>
              </Button>
              {isPending && (
                <Button type="button" variant="outline" onClick={cancel}>
                  {t("scripts.editor.dryRun.cancel")}
                </Button>
              )}
            </div>
            {!isPending && result.status !== "idle" && (
              <output className="block text-sm text-muted-foreground">
                {t(`scripts.editor.dryRun.${result.status}`)}
              </output>
            )}
            {logs.length > 0 && (
              <div className="h-48 min-w-0">
                <ExecutionLogs
                  logs={logs}
                  onClearLogs={() => {
                    setLogs([]);
                  }}
                  getNodeLabel={(nodeId) => getNodeDisplayLabel(nodes, nodeId)}
                />
              </div>
            )}
          </form>
        </CredenzaBody>
      </CredenzaContent>
    </Credenza>
  );
}

function formText(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}

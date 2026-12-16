import { TaggedError as TaggedFailure } from "effect/Schema";
import type { QueryClient } from "@tanstack/react-query";
import { Console, Effect, Result, Schema } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { toast } from "sonner";
import { ScriptService } from "@/generated/soulfire/script_pb";
import { appRuntime, ServerTransport } from "@/lib/atom-runtime.ts";
import i18n from "@/lib/i18n";
import { captureEvent } from "@/lib/posthog.ts";
import { queryKeys } from "@/lib/query-keys.ts";
import { activateScript } from "@/lib/resume-script.ts";
import { createRpcClient } from "@/lib/rpc";
import { saveScript } from "@/lib/save-script.ts";
import type { createScriptEditorSession } from "@/stores/script-editor-store";
import {
  type ScriptTemplate,
  scriptTemplateToProto,
} from "@/lib/script-templates.ts";

type ScriptEditorSession = ReturnType<typeof createScriptEditorSession>;

export class ScriptActionError extends TaggedFailure<
  ScriptActionError,
  { readonly brand: unique symbol }
>()("ScriptActionError", {
  message: Schema.String,
}) {}

const currentTransport = Effect.gen(function* () {
  const transport = yield* (yield* ServerTransport).current;
  if (transport === null)
    return yield* ScriptActionError.make({
      message: "No transport available",
    });
  return transport;
});

const scriptClient = currentTransport.pipe(
  Effect.map((transport) => createRpcClient(ScriptService, transport)),
);

const refreshScripts = (queryClient: QueryClient, instanceId: string) =>
  Effect.promise(() =>
    queryClient.invalidateQueries({ queryKey: queryKeys.scripts(instanceId) }),
  );

// Creation does not wait for the list to refresh.
const startScriptsRefresh = (queryClient: QueryClient, instanceId: string) =>
  Effect.sync(() => {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.scripts(instanceId),
    });
  });

const reportFailure =
  (log: string, title: () => string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.tapError((error) =>
        Console.error(log, error).pipe(
          Effect.andThen(
            Effect.sync(() => {
              toast.error(title());
            }),
          ),
        ),
      ),
    );

const reportCreated = (source?: "template") =>
  Effect.sync(() => {
    if (source === undefined) captureEvent("script_created");
    else captureEvent("script_created", { source });
    toast.success(i18n.t("instance:scripts.createSuccess"));
  });

interface ScriptCreation {
  readonly queryClient: QueryClient;
  /** Called with the new script's ID, if the server returned the script. */
  readonly onCreated: (scriptId: string | undefined) => void;
}

/**
 * Creates a paused script from a template, so that nothing happens before
 * the user reviews it.
 */
export const createScriptFromTemplateAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("createScriptFromTemplate")(
        function* ({
          template,
          onCreated,
        }: ScriptCreation & { readonly template: ScriptTemplate }) {
          const client = yield* scriptClient;
          const graph = scriptTemplateToProto(template);
          if (Result.isFailure(graph))
            return yield* ScriptActionError.make({ message: graph.failure });
          const response = yield* client.createScript({
            instanceId,
            name: i18n.t(`instance:scripts.templates.${template.id}.title`),
            description: i18n.t(
              `instance:scripts.templates.${template.id}.description`,
            ),
            ...graph.success,
            paused: true,
          });
          yield* reportCreated("template");
          return yield* Effect.sync(() => {
            onCreated(response.script?.id);
          });
        },
        (effect, { queryClient }) =>
          effect.pipe(
            reportFailure("Failed to create script:", () =>
              i18n.t("instance:scripts.createError"),
            ),
            Effect.ensuring(startScriptsRefresh(queryClient, instanceId)),
          ),
      ),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

/** Creates a blank, paused script. */
export const createScriptAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("createScript")(
        function* ({
          name,
          description,
          onCreated,
        }: ScriptCreation & {
          readonly name: string;
          readonly description: string;
        }) {
          const client = yield* scriptClient;
          const response = yield* client.createScript({
            instanceId,
            name: name.trim() || i18n.t("instance:scripts.untitledScript"),
            description: description.trim(),
            nodes: [],
            edges: [],
            paused: true,
          });
          yield* reportCreated();
          yield* Effect.sync(() => {
            onCreated(response.script?.id);
          });
        },
        (effect, { queryClient }) =>
          effect.pipe(
            reportFailure("Failed to create script:", () =>
              i18n.t("instance:scripts.createError"),
            ),
            Effect.ensuring(startScriptsRefresh(queryClient, instanceId)),
          ),
      ),
      { concurrent: true },
    )
    .pipe(Atom.keepAlive),
);

export type ScriptTargetAction = "delete" | "resume" | "pause";

interface ScriptTargetKey {
  readonly instanceId: string;
  readonly action: ScriptTargetAction;
}

/** The script that the latest call of an action targeted. */
const lastScriptTargetAtom = Atom.family((_key: ScriptTargetKey) =>
  Atom.make<string | undefined>(undefined).pipe(Atom.keepAlive),
);

interface ScriptChange {
  readonly queryClient: QueryClient;
  readonly scriptId: string;
}

const scriptTargetAction = <E>(
  key: ScriptTargetKey,
  run: (scriptId: string) => Effect.Effect<void, E, ServerTransport>,
  refresh: (
    queryClient: QueryClient,
  ) => Effect.Effect<void, never, AtomRegistry.AtomRegistry>,
) =>
  appRuntime
    .fn(
      ({ queryClient, scriptId }: ScriptChange) =>
        Effect.gen(function* () {
          const registry = yield* AtomRegistry.AtomRegistry;
          registry.set(lastScriptTargetAtom(key), scriptId);
          yield* run(scriptId);
        }).pipe(Effect.ensuring(refresh(queryClient))),
      { concurrent: true },
    )
    // A change finishes even when the page unmounts.
    .pipe(Atom.keepAlive);

/** Deletes a script. */
export const deleteScriptAtom = Atom.family((instanceId: string) =>
  scriptTargetAction(
    { instanceId, action: "delete" },
    Effect.fn("deleteScript")(
      function* (scriptId: string) {
        const client = yield* scriptClient;
        yield* client.deleteScript({ instanceId, scriptId });
        yield* Effect.sync(() => {
          captureEvent("script_deleted");
          toast.success(i18n.t("instance:scripts.deleteSuccess"));
        });
      },
      reportFailure("Failed to delete script:", () =>
        i18n.t("instance:scripts.deleteError"),
      ),
    ),
    (queryClient) => startScriptsRefresh(queryClient, instanceId),
  ),
);

/** Resumes a paused script and waits until the server started it. */
export const resumeScriptAtom = Atom.family((instanceId: string) =>
  scriptTargetAction(
    { instanceId, action: "resume" },
    Effect.fn("resumeScript")(
      function* (scriptId: string) {
        const transport = yield* currentTransport;
        yield* activateScript(transport, instanceId, scriptId);
        yield* Effect.sync(() => {
          captureEvent("script_resumed");
          toast.success(i18n.t("instance:scripts.resumeSuccess"));
        });
      },
      reportFailure("Failed to resume script:", () =>
        i18n.t("instance:scripts.resumeError"),
      ),
    ),
    // Keep the button busy until the list shows the new state.
    (queryClient) => refreshScripts(queryClient, instanceId),
  ),
);

/** Pauses a running script. */
export const pauseScriptAtom = Atom.family((instanceId: string) =>
  scriptTargetAction(
    { instanceId, action: "pause" },
    Effect.fn("pauseScript")(
      function* (scriptId: string) {
        const client = yield* scriptClient;
        yield* client.deactivateScript({ instanceId, scriptId });
        yield* Effect.sync(() => {
          captureEvent("script_paused");
          toast.success(i18n.t("instance:scripts.pauseSuccess"));
        });
      },
      reportFailure("Failed to pause script:", () =>
        i18n.t("instance:scripts.pauseError"),
      ),
    ),
    (queryClient) => refreshScripts(queryClient, instanceId),
  ),
);

/**
 * Saves the editor's script. A failure is logged and shown. The script list
 * refreshes afterwards without reloading the editor.
 */
export const saveEditorScriptAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("saveEditorScript")(
        function* ({
          editor,
          defaultName,
        }: {
          readonly queryClient: QueryClient;
          readonly editor: ScriptEditorSession;
          readonly defaultName: string;
        }) {
          const transport = yield* currentTransport;
          return yield* saveScript(transport, instanceId, editor, defaultName);
        },
        reportFailure("Failed to save script:", () =>
          i18n.t("instance:scripts.saveError"),
        ),
        (effect, { queryClient }) =>
          Effect.ensuring(effect, startScriptsRefresh(queryClient, instanceId)),
      ),
    )
    .pipe(Atom.keepAlive),
);

/** Stops a script from the editor. A failure is logged and shown. */
export const stopEditorScriptAtom = Atom.family((instanceId: string) =>
  appRuntime
    .fn(
      Effect.fn("stopEditorScript")(
        function* (scriptId: string) {
          const client = yield* scriptClient;
          yield* client.deactivateScript({ instanceId, scriptId });
        },
        reportFailure("Failed to deactivate script:", () =>
          i18n.t("instance:scripts.pauseError"),
        ),
      ),
    )
    .pipe(Atom.keepAlive),
);

const scriptActionAtoms = {
  delete: deleteScriptAtom,
  resume: resumeScriptAtom,
  pause: pauseScriptAtom,
} satisfies Record<ScriptTargetAction, unknown>;

/**
 * The script an action is working on: the target of its latest call while
 * any call of it is still running, like a mutation's pending variables.
 */
export const pendingScriptTargetAtom = Atom.family((key: ScriptTargetKey) =>
  Atom.make((get) =>
    get(scriptActionAtoms[key.action](key.instanceId)).waiting
      ? get(lastScriptTargetAtom(key))
      : undefined,
  ),
);

import { create } from "@bufbuild/protobuf";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReactFlowProvider } from "@xyflow/react";
import { Effect } from "effect";
import { useState } from "react";
import { expect, waitFor, within } from "storybook/test";
import { cdp, userEvent as browserUser } from "vitest/browser";
import { ThemeProvider } from "@/components/providers/theme-provider";
import {
  CategoryDefinitionSchema,
  GetNodeTypesResponseSchema,
  NodeTypeDefinitionSchema,
  PortDefinitionSchema,
  PortType,
} from "@/generated/soulfire/script_pb";
import { nodeTypesQueryOptions } from "@/lib/script-service";
import {
  createScriptEditorSession,
  type ScriptEditorSession,
} from "@/stores/script-editor-store";
import { NodeTypesProvider } from "./NodeTypesContext";
import { ScriptEditor } from "./ScriptEditor";
import { ScriptEditorProvider } from "./ScriptEditorProvider";
import { initNodeDefinitions, protoNodeTypeToLocal } from "./nodes/types";
import "@/components/script-editor/react-flow.css";
import { assert } from "chai";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";
import { runStoryEffect } from "@/stories-support/run-story-effect";

const port = (
  id: string,
  portType: PortType,
  extra: { defaultValue?: string } = {},
) =>
  create(PortDefinitionSchema, {
    id,
    displayName: id.charAt(0).toUpperCase() + id.slice(1),
    portType,
    ...extra,
  });

const definitions = [
  create(NodeTypeDefinitionSchema, {
    type: "test.source",
    displayName: "Source",
    category: "test",
    outputs: [port("value", PortType.NUMBER), port("entity", PortType.ENTITY)],
  }),
  create(NodeTypeDefinitionSchema, {
    type: "test.sink",
    displayName: "Sink",
    category: "test",
    inputs: [
      port("amount", PortType.NUMBER, { defaultValue: "5" }),
      port("enabled", PortType.BOOLEAN, { defaultValue: "false" }),
      port("position", PortType.VECTOR3, {
        defaultValue: '{"x":1,"y":2,"z":3}',
      }),
    ],
  }),
];

let session: ScriptEditorSession;
let sourceId: string;
let sinkId: string;

function ScriptCanvasExample() {
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized value for the lifetime of the component.
  const [editor] = useState(() => {
    session = createScriptEditorSession();
    sourceId = session.actions.addNode("test.source", { x: 0, y: 0 });
    sinkId = session.actions.addNode("test.sink", { x: 320, y: 0 });
    return session;
  });
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized value for the lifetime of the component.
  const [client] = useState(() => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(
      nodeTypesQueryOptions(null).queryKey,
      create(GetNodeTypesResponseSchema, {
        nodeTypes: definitions,
        categories: [
          create(CategoryDefinitionSchema, { id: "test", displayName: "Test" }),
        ],
        portTypeMetadata: [],
      }),
    );
    return queryClient;
  });
  return (
    <ThemeProvider attribute="class" forcedTheme="light" enableSystem={false}>
      <QueryClientProvider client={client}>
        <ScriptEditorProvider session={editor}>
          <ReactFlowProvider>
            <NodeTypesProvider>
              <div className="h-dvh w-full">
                <ScriptEditor />
              </div>
            </NodeTypesProvider>
          </ReactFlowProvider>
        </ScriptEditorProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

function handle(nodeId: string, handleId: string) {
  const element = document.querySelector<HTMLElement>(
    `.react-flow__node[data-id="${nodeId}"] .react-flow__handle[data-handleid="${handleId}"]`,
  );
  assert.exists(
    element,
    "Expected document.querySelector<HTMLElement>(.react-flow__node[dat... to exist",
  );
  return element;
}

function center(element: Element) {
  const rect = element.getBoundingClientRect();
  return {
    clientX: rect.x + rect.width / 2,
    clientY: rect.y + rect.height / 2,
  };
}

/** Waits for the next animation frame, so React Flow can handle each move. */
const nextFrame = Effect.callback<number>((resume) => {
  const frame = requestAnimationFrame((time) => {
    resume(Effect.succeed(time));
  });
  return Effect.sync(() => {
    cancelAnimationFrame(frame);
  });
});

/** Drags a wire with mouse events, the way React Flow listens for them. */
const dragWire = Effect.fn("dragWire")(function* (
  from: HTMLElement,
  to: { clientX: number; clientY: number },
) {
  const start = center(from);
  const init = { bubbles: true, button: 0, buttons: 1 };
  from.dispatchEvent(new MouseEvent("mousedown", { ...init, ...start }));
  for (const step of [0.25, 0.5, 0.75, 1]) {
    document.dispatchEvent(
      new MouseEvent("mousemove", {
        ...init,
        clientX: start.clientX + (to.clientX - start.clientX) * step,
        clientY: start.clientY + (to.clientY - start.clientY) * step,
      }),
    );
    yield* nextFrame;
  }
  document.dispatchEvent(new MouseEvent("mouseup", { ...init, ...to }));
});

const viewport = () =>
  document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform;

/** Waits until the first fit has moved the nodes into view. */
const canvasReady = Effect.fn("canvasReady")(function* () {
  let last: string | undefined;
  yield* perform(() =>
    waitFor(() =>
      runStoryEffect(
        Effect.gen(function* () {
          yield* perform(() => expect(handle(sinkId, "amount")).toBeTruthy());
          const current = viewport();
          const settled =
            current === last && current !== "translate(0px, 0px) scale(1)";
          last = current;
          yield* perform(() => expect(settled).toBe(true));
        }),
      ),
    ),
  );
});

const meta = {
  title: "Scripts/Canvas",
  component: ScriptCanvasExample,
  parameters: { layout: "fullscreen" },
  beforeEach: () => {
    initNodeDefinitions(
      definitions.map((definition) => protoNodeTypeToLocal(definition)),
    );
    // A stored dark theme must not leak into the canvas while the page is
    // forced to light. The preview restores storage after each story.
    localStorage.setItem("theme", "dark");
  },
} satisfies Meta<typeof ScriptCanvasExample>;
export default meta;
type Story = StoryObj<typeof meta>;

export const DragConnectsMatchingPorts: Story = {
  play: storyPlay(function* () {
    yield* canvasReady();
    // Playwright moves the real mouse, so this covers native pointer handling.
    yield* perform(() =>
      browserUser.dragAndDrop(
        handle(sourceId, "value"),
        handle(sinkId, "amount"),
      ),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(session.document.get().edges).toEqual([
          expect.objectContaining({
            source: sourceId,
            sourceHandle: "value",
            target: sinkId,
            targetHandle: "amount",
          }),
        ]),
      ),
    );
    // A connected input hides its inline field.
    yield* perform(() =>
      expect(
        within(document.body).queryByRole("spinbutton", { name: "Amount" }),
      ).toBeNull(),
    );
  }),
};

export const DragExplainsWrongPortType: Story = {
  play: storyPlay(function* () {
    yield* canvasReady();
    yield* dragWire(
      handle(sourceId, "entity"),
      center(handle(sinkId, "amount")),
    );
    yield* perform(() =>
      within(document.body).findByText(
        "You cannot connect entity outputs to number inputs.",
      ),
    );
    yield* perform(() => expect(session.document.get().edges).toEqual([]));
  }),
};

export const DragToEmptyCanvasOpensQuickAdd: Story = {
  play: storyPlay(function* () {
    yield* canvasReady();
    const from = center(handle(sourceId, "value"));
    yield* dragWire(handle(sourceId, "value"), {
      clientX: from.clientX + 120,
      clientY: from.clientY + 260,
    });
    yield* perform(() =>
      within(document.body).findByRole("dialog", {
        name: "Quick add node menu",
      }),
    );
  }),
};

function sinkNode() {
  const sink = session.document.get().nodes.find((node) => node.id === sinkId);
  assert.exists(sink);
  return sink;
}

export const ToggleDoesNotMoveNode: Story = {
  play: storyPlay(function* ({ userEvent }) {
    yield* canvasReady();
    const body = within(document.body);
    const toggle = yield* perform(() =>
      body.findByRole("checkbox", { name: "Enabled" }),
    );
    const position = sinkNode().position;
    const transform = viewport();
    yield* perform(() => userEvent.click(toggle));
    yield* perform(() =>
      waitFor(() => expect(sinkNode().data["enabled"]).toBe(true)),
    );
    yield* perform(() => userEvent.keyboard("[Space]"));
    yield* perform(() =>
      waitFor(() => expect(sinkNode().data["enabled"]).toBe(false)),
    );
    yield* perform(() => expect(sinkNode().position).toEqual(position));
    yield* perform(() => expect(viewport()).toEqual(transform));
  }),
};

export const Vector3DefaultsAreEditable: Story = {
  play: storyPlay(function* ({ userEvent }) {
    yield* canvasReady();
    const body = within(document.body);
    const y = yield* perform(() =>
      body.findByRole("spinbutton", { name: "Position Y" }),
    );
    yield* perform(() =>
      expect(body.getByRole("spinbutton", { name: "Position X" })).toHaveValue(
        1,
      ),
    );
    yield* perform(() => expect(y).toHaveValue(2));
    yield* perform(() =>
      expect(body.getByRole("spinbutton", { name: "Position Z" })).toHaveValue(
        3,
      ),
    );
    yield* perform(() => userEvent.clear(y));
    yield* perform(() => userEvent.type(y, "7"));
    yield* perform(() =>
      waitFor(() =>
        expect(
          session.document.get().nodes.find((node) => node.id === sinkId)?.data[
            "position"
          ],
        ).toEqual({ x: 1, y: 7, z: 3 }),
      ),
    );
  }),
};

export const NodeBadgesOpenOnTap: Story = {
  play: storyPlay(function* ({ userEvent }) {
    yield* canvasReady();
    session.actions.setValidationDiagnostics([
      {
        nodeId: sinkId,
        edgeId: "",
        message: "Amount must be positive.",
        severity: "error",
      },
      {
        nodeId: sinkId,
        edgeId: "",
        message: "Position is far away.",
        severity: "warning",
      },
    ]);
    session.actions.addNodeExecutionTime(sinkId, 12.4);
    const body = within(document.body);
    const badges = yield* perform(() =>
      body.findByRole("button", { name: "1 error, 1 warning" }),
    );
    yield* perform(() => userEvent.click(badges));
    yield* perform(() => body.findByText("Amount must be positive."));
    yield* perform(() => body.findByText("Position is far away."));
    yield* perform(() => userEvent.keyboard("{Escape}"));
    yield* perform(() =>
      userEvent.click(
        body.getByRole("button", { name: "12 ms average run time" }),
      ),
    );
    yield* perform(() =>
      waitFor(() =>
        expect(
          document.querySelector('[data-slot="popover-content"]'),
        ).toHaveTextContent("Average run time: 12.4 ms (last 1 run)"),
      ),
    );
  }),
};

/** Drags a wire with touch events and drops it near, not on, the port dot. */
const touchWire = Effect.fn("touchWire")(function* (
  from: HTMLElement,
  to: HTMLElement,
  offset: number,
) {
  const point = (element: HTMLElement) => {
    const { clientX, clientY } = center(element);
    return { clientX: clientX + offset, clientY: clientY + offset };
  };
  const start = point(from);
  const end = point(to);
  const startTarget = document.elementFromPoint(start.clientX, start.clientY);
  assert.exists(
    startTarget,
    "Expected document.elementFromPoint(start.clientX, start.clientY) to exist",
  );
  const touch = (at: { clientX: number; clientY: number }) =>
    new Touch({ identifier: 1, target: startTarget, ...at });
  startTarget.dispatchEvent(
    new TouchEvent("touchstart", {
      bubbles: true,
      cancelable: true,
      touches: [touch(start)],
      changedTouches: [touch(start)],
    }),
  );
  for (const step of [0.25, 0.5, 0.75, 1]) {
    const at = {
      clientX: start.clientX + (end.clientX - start.clientX) * step,
      clientY: start.clientY + (end.clientY - start.clientY) * step,
    };
    document.dispatchEvent(
      new TouchEvent("touchmove", {
        bubbles: true,
        cancelable: true,
        touches: [touch(at)],
        changedTouches: [touch(at)],
      }),
    );
    yield* nextFrame;
  }
  document.dispatchEvent(
    new TouchEvent("touchend", {
      bubbles: true,
      cancelable: true,
      touches: [],
      changedTouches: [touch(end)],
    }),
  );
});

export const TouchConnectsWithLargerTargets: Story = {
  beforeEach: () =>
    runStoryEffect(
      Effect.gen(function* () {
        // Touch emulation makes the primary pointer coarse.
        yield* perform(() =>
          cdp().send("Emulation.setTouchEmulationEnabled", {
            enabled: true,
            maxTouchPoints: 1,
          }),
        );
        return () =>
          runStoryEffect(
            perform(() =>
              cdp().send("Emulation.setTouchEmulationEnabled", {
                enabled: false,
              }),
            ),
          );
      }),
    ),
  play: storyPlay(function* () {
    yield* canvasReady();
    yield* perform(() =>
      expect(matchMedia("(pointer: coarse)").matches).toBe(true),
    );
    // 8 px from the center lands outside the 8 px dot but inside its touch area.
    yield* touchWire(handle(sourceId, "value"), handle(sinkId, "amount"), 8);
    yield* perform(() =>
      waitFor(() =>
        expect(session.document.get().edges).toEqual([
          expect.objectContaining({
            source: sourceId,
            sourceHandle: "value",
            target: sinkId,
            targetHandle: "amount",
          }),
        ]),
      ),
    );
  }),
};

import { create } from "@bufbuild/protobuf";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { expect, waitFor, within } from "storybook/test";
import { page } from "vitest/browser";
import { Button } from "@/components/ui/button";
import {
  CategoryDefinitionSchema,
  GetNodeTypesResponseSchema,
  NodeTypeDefinitionSchema,
} from "@/generated/soulfire/script_pb";
import { nodeTypesQueryOptions } from "@/lib/script-service";
import { createScriptEditorSession } from "@/stores/script-editor-store";
import { DryRunDialog } from "./DryRunDialog";
import { NodeTypesProvider } from "./NodeTypesContext";
import { QuickAddMenu } from "./QuickAddMenu";
import { ScriptEditorProvider } from "./ScriptEditorProvider";
import { initNodeDefinitions, protoNodeTypeToLocal } from "./nodes/types";
import { assert } from "chai";
import { Effect } from "effect";
import { perform, storyPlay } from "@/stories-support/effect-play.ts";
import { runStoryEffect } from "@/stories-support/run-story-effect";

const definitions = Array.from({ length: 40 }, (_, id) =>
  create(NodeTypeDefinitionSchema, {
    type: `test.${id}`,
    displayName: `Test node ${String(id).padStart(2, "0")}`,
    category: "test",
    isTrigger: id < 2,
  }),
);

function ScriptMenuExample({ kind }: { kind: "quick" | "dry-run" }) {
  // oxlint-disable-next-line react/hook-use-state -- Keep the lazily initialized value for the lifetime of the component.
  const [session] = useState(() => {
    const editor = createScriptEditorSession();
    editor.actions.addNode(
      "test.0",
      { x: 0, y: 0 },
      { label: "First trigger" },
    );
    editor.actions.addNode(
      "test.1",
      { x: 100, y: 0 },
      { label: "Second trigger" },
    );
    return editor;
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
    <QueryClientProvider client={client}>
      <ScriptEditorProvider session={session}>
        {kind === "dry-run" ? (
          <DryRunDialog instanceId="test-instance" />
        ) : (
          <NodeTypesProvider>
            <Button
              onClick={() => {
                session.actions.openQuickAddMenu(
                  { x: 0, y: 0 },
                  { x: innerWidth - 4, y: innerHeight - 4 },
                );
              }}
            >
              Open Quick Add at edge
            </Button>
            <QuickAddMenu />
          </NodeTypesProvider>
        )}
      </ScriptEditorProvider>
    </QueryClientProvider>
  );
}

const meta = {
  title: "Scripts/Menu layout",
  component: ScriptMenuExample,
  args: { kind: "quick" },
  beforeEach: () => {
    initNodeDefinitions(
      definitions.map((definition) => protoNodeTypeToLocal(definition)),
    );
  },
} satisfies Meta<typeof ScriptMenuExample>;
export default meta;
type Story = StoryObj<typeof meta>;

export const QuickAddStaysOnScreen: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    yield* perform(() =>
      userEvent.click(
        within(canvasElement).getByRole("button", {
          name: "Open Quick Add at edge",
        }),
      ),
    );
    const menu = yield* perform(() =>
      within(document.body).findByRole("dialog", {
        name: "Quick add node menu",
      }),
    );
    yield* perform(() =>
      waitFor(() =>
        runStoryEffect(
          Effect.gen(function* () {
            const rect = menu.getBoundingClientRect();
            yield* perform(() =>
              expect(rect.right).toBeLessThanOrEqual(innerWidth - 4),
            );
            yield* perform(() =>
              expect(rect.bottom).toBeLessThanOrEqual(innerHeight - 4),
            );
          }),
        ),
      ),
    );
  }),
};

export const QuickAddRevealsKeyboardSelection: Story = {
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    yield* perform(() =>
      userEvent.click(
        within(canvasElement).getByRole("button", {
          name: "Open Quick Add at edge",
        }),
      ),
    );
    const menu = yield* perform(() =>
      within(document.body).findByRole("dialog", {
        name: "Quick add node menu",
      }),
    );
    yield* perform(() =>
      userEvent.type(
        within(menu).getByPlaceholderText("Search nodes..."),
        "Test node",
      ),
    );
    for (let step = 0; step < 25; step++)
      yield* perform(() => userEvent.keyboard("{ArrowDown}"));
    const row = within(menu).getByRole("button", {
      name: "Test node 24",
    });
    const viewport = menu.querySelector('[data-slot="scroll-area-viewport"]');
    assert.exists(
      viewport,
      "Expected menu.querySelector([data-slot=scroll-area-viewport]) to exist",
    );
    yield* perform(() =>
      waitFor(() =>
        runStoryEffect(
          Effect.gen(function* () {
            const bounds = viewport.getBoundingClientRect();
            const selected = row.getBoundingClientRect();
            yield* perform(() =>
              expect(selected.top).toBeGreaterThanOrEqual(bounds.top),
            );
            yield* perform(() =>
              expect(selected.bottom).toBeLessThanOrEqual(bounds.bottom),
            );
          }),
        ),
      ),
    );
  }),
};

export const QuickAddFitsSmallScreen: Story = {
  beforeEach: () =>
    runStoryEffect(
      Effect.gen(function* () {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- Storybook outside Vitest has no browser page
        if (!page) return undefined;
        const original = { width: innerWidth, height: innerHeight };
        yield* perform(() => page.viewport(320, 320));
        return () => page.viewport(original.width, original.height);
      }),
    ),
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    yield* perform(() =>
      userEvent.click(
        within(canvasElement).getByRole("button", {
          name: "Open Quick Add at edge",
        }),
      ),
    );
    const menu = yield* perform(() =>
      within(document.body).findByRole("dialog", {
        name: "Quick add node menu",
      }),
    );
    yield* perform(() =>
      userEvent.type(
        within(menu).getByRole("textbox", { name: "Search nodes..." }),
        "Test node",
      ),
    );
    const viewport = menu.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]',
    );
    assert.exists(
      viewport,
      "Expected menu.querySelector<HTMLElement>([data-slot=scroll-area-vi... to exist",
    );
    yield* perform(() =>
      waitFor(() =>
        runStoryEffect(
          Effect.gen(function* () {
            const rect = menu.getBoundingClientRect();
            yield* perform(() => expect(rect.left).toBeGreaterThanOrEqual(16));
            yield* perform(() =>
              expect(rect.right).toBeLessThanOrEqual(innerWidth - 16),
            );
            yield* perform(() =>
              expect(rect.bottom).toBeLessThanOrEqual(innerHeight - 16),
            );
            yield* perform(() =>
              expect(rect.height).toBeLessThanOrEqual(innerHeight / 2),
            );
            yield* perform(() =>
              expect(viewport.clientHeight).toBeGreaterThan(0),
            );
            yield* perform(() =>
              expect(viewport.scrollHeight).toBeGreaterThan(
                viewport.clientHeight,
              ),
            );
          }),
        ),
      ),
    );
  }),
};

export const QuickAddDarkTheme: Story = {
  ...QuickAddStaysOnScreen,
  globals: { theme: "dark" },
};

export const DryRunOptionsHaveInset: Story = {
  args: { kind: "dry-run" },
  play: storyPlay(function* ({ canvasElement, userEvent }) {
    yield* perform(() =>
      userEvent.click(
        within(canvasElement).getByRole("button", {
          name: "Test run",
        }),
      ),
    );
    const dialog = yield* perform(() =>
      within(document.body).findByRole("dialog", {
        name: "Test run",
      }),
    );
    yield* perform(() => userEvent.click(within(dialog).getByRole("combobox")));
    const first = yield* perform(() =>
      within(document.body).findByRole("option", {
        name: "First trigger",
      }),
    );
    const popup = first.closest('[data-slot="select-content"]');
    assert.exists(
      popup,
      "Expected first.closest([data-slot=select-content]) to exist",
    );
    yield* perform(() =>
      waitFor(() =>
        runStoryEffect(
          Effect.gen(function* () {
            const inset =
              first.getBoundingClientRect().left -
              popup.getBoundingClientRect().left;
            yield* perform(() => expect(inset).toBeGreaterThanOrEqual(4));
          }),
        ),
      ),
    );
  }),
};

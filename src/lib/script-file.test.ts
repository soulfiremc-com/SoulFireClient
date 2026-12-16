import assert from "node:assert/strict";
import { Effect } from "effect";
import { create, equals } from "@bufbuild/protobuf";
import { ScriptQuotasSchema } from "@/generated/soulfire/script_pb";
import { createScriptEditorSession } from "@/stores/script-editor-store";
import { stringifyJson } from "./json";
import { parseScriptFile, serializeScriptFile } from "./script-file";
import { effectTest } from "@/tests/effect-test";

effectTest(
  "script files retain exact quotas and graph data through import and save",
  () =>
    Effect.gen(function* () {
      const source = createScriptEditorSession();
      source.actions.setScriptName("Round trip");
      source.actions.setScriptDescription("Quota and graph fixture");
      source.actions.setPaused(true);
      const first = source.actions.addNode(
        "constant.number",
        { x: 12, y: 34 },
        { value: 42 },
      );
      const second = source.actions.addNode("constant.number", {
        x: 56,
        y: 78,
      });
      source.actions.onConnect({
        source: first,
        target: second,
        sourceHandle: null,
        targetHandle: null,
      });
      for (const quotas of [
        create(ScriptQuotasSchema, {
          maxExecutionCount: 9_007_199_254_740_993n,
          maxExecutionTimeMs: 9_223_372_036_854_775_807n,
          maxConcurrentTriggers: 3,
          maxStateStoreEntries: 42n,
        }),
        create(ScriptQuotasSchema, {
          maxExecutionCount: 0n,
          disableTimeouts: true,
        }),
        create(ScriptQuotasSchema),
      ]) {
        source.actions.setQuotas(quotas);
        const submitted = source.actions.getScriptData();
        const target = createScriptEditorSession();
        const parsed = yield* Effect.fromOption(
          serializeScriptFile(submitted),
        ).pipe(Effect.flatMap(parseScriptFile));
        target.actions.loadScriptData(parsed);
        const imported = target.actions.getScriptData();
        assert.deepEqual(imported, submitted);
        assert.ok(
          imported.quotas &&
            equals(ScriptQuotasSchema, imported.quotas, quotas),
        );
        target.actions.markSaved(submitted);
        assert.equal(target.document.get().isDirty, false);
      }
    }),
);

effectTest(
  "files without quota overrides restore defaults instead of inheriting the old script",
  () =>
    Effect.gen(function* () {
      for (const content of [
        { nodes: [], edges: [] },
        { version: 1, nodes: [], edges: [], quotas: null, paused: true },
      ]) {
        const target = createScriptEditorSession();
        target.actions.setQuotas(
          create(ScriptQuotasSchema, {
            maxExecutionCount: 99n,
            disableTimeouts: true,
          }),
        );
        const parsed = yield* parseScriptFile(stringifyJson(content));
        target.actions.loadScriptData(parsed);
        assert.equal(target.actions.getScriptData().quotas, undefined);
        assert.equal(target.document.get().isDirty, true);
        const saved = yield* Effect.fromOption(
          serializeScriptFile(target.actions.getScriptData()),
        ).pipe(Effect.flatMap(parseScriptFile));
        assert.equal(saved.quotas, undefined);
      }
    }),
);

effectTest("earlier version 1 quota exports remain importable", () =>
  Effect.gen(function* () {
    const imported = yield* parseScriptFile(
      stringifyJson({
        version: 1,
        nodes: [],
        edges: [],
        quotas: {
          $typeName: "soulfire.v1.ScriptQuotas",
          disableTimeouts: true,
        },
      }),
    );
    assert.deepEqual(
      imported.quotas,
      create(ScriptQuotasSchema, { disableTimeouts: true }),
    );
  }),
);

effectTest(
  "invalid quota files fail before they can replace an editor document",
  () =>
    Effect.gen(function* () {
      const target = createScriptEditorSession();
      target.actions.addNode("constant.number", { x: 0, y: 0 }, { value: 1 });
      const before = target.actions.getScriptData();
      for (const quotas of [
        { maxExecutionCount: "1.5" },
        { maxExecutionCount: "9223372036854775808" },
        { maxConcurrentTriggers: 2.5 },
        { disableTimeouts: "false" },
      ]) {
        yield* Effect.flip(
          parseScriptFile(stringifyJson({ nodes: [], edges: [], quotas })),
        );
        assert.deepEqual(target.actions.getScriptData(), before);
      }
    }),
);

effectTest("malformed graph elements cannot replace an existing draft", () =>
  Effect.gen(function* () {
    const target = createScriptEditorSession();
    target.actions.addNode("constant.number", { x: 0, y: 0 }, { value: 42 });
    const before = target.actions.getScriptData();
    const node = {
      id: "imported",
      type: "constant.number",
      position: { x: 1, y: 2 },
      data: { value: 1 },
    };
    const edge = { id: "edge", source: node.id, target: node.id };
    for (const graph of [
      ...[
        null,
        42,
        {},
        { ...node, position: null },
        { ...node, position: { x: "1", y: 2 } },
        { ...node, position: { x: 1 } },
        { ...node, data: null },
        { ...node, data: [] },
        { ...node, id: "" },
        { ...node, type: 42 },
      ].map((invalid) => ({ nodes: [invalid], edges: [] })),
      ...[
        null,
        42,
        {},
        { ...edge, id: "" },
        { ...edge, source: 42 },
        { ...edge, target: null },
        { ...edge, sourceHandle: 42 },
        { ...edge, data: [] },
      ].map((invalid) => ({ nodes: [node], edges: [invalid] })),
      { nodes: [node, node], edges: [] },
      { nodes: [node], edges: [edge, edge] },
    ]) {
      yield* Effect.flip(parseScriptFile(stringifyJson(graph)));
      assert.deepEqual(target.actions.getScriptData(), before);
    }
    yield* Effect.flip(
      parseScriptFile(
        '{"nodes":[{"id":"overflow","position":{"x":1e999,"y":0},"data":{}}],"edges":[]}',
      ),
    );
  }),
);

effectTest("graph imports preserve unknown node types and extension data", () =>
  Effect.gen(function* () {
    const graph = {
      nodes: [
        {
          id: "custom",
          type: "extension.custom",
          position: { x: -1, y: 2 },
          data: { nested: { items: [1, "世界", null] } },
          style: { opacity: 0.5 },
          extension: { revision: 2 },
        },
      ],
      edges: [
        {
          id: "self",
          source: "custom",
          target: "custom",
          sourceHandle: null,
          targetHandle: "input",
          data: { order: 3 },
          animated: true,
        },
      ],
    };
    const imported = yield* parseScriptFile(stringifyJson(graph));
    assert.deepEqual(imported.nodes, graph.nodes);
    assert.deepEqual(imported.edges, graph.edges);
  }),
);

effectTest(
  "older exported node sizes are normalized without losing frame sizes or other styles",
  () =>
    Effect.gen(function* () {
      const session = createScriptEditorSession();
      const ordinary = {
        id: "ordinary",
        type: "action.print",
        position: { x: 10, y: 20 },
        data: {},
        width: 180,
        height: 126,
        style: { width: 180, height: 126, opacity: 0.5 },
      };
      const frame = {
        id: "frame",
        type: "layout.frame",
        position: { x: 0, y: 0 },
        data: {},
        width: 300,
        height: 200,
      };
      session.actions.loadScriptData({
        nodes: [ordinary, frame],
        edges: [],
        quotas: undefined,
      });
      const imported = yield* Effect.fromOption(
        serializeScriptFile(session.actions.getScriptData()),
      ).pipe(Effect.flatMap(parseScriptFile));
      const [importedOrdinary] = imported.nodes;
      assert.ok(importedOrdinary);
      assert.equal(importedOrdinary.width, undefined);
      assert.equal(importedOrdinary.height, undefined);
      assert.deepEqual(importedOrdinary.style, { opacity: 0.5 });
      assert.deepEqual(imported.nodes[1], frame);
      assert.equal(ordinary.width, 180);
      assert.equal(ordinary.style.height, 126);
    }),
);

effectTest(
  "invalid editor metadata cannot replace an existing script draft",
  () =>
    Effect.gen(function* () {
      const session = createScriptEditorSession();
      session.actions.addNode("constant.number", { x: 0, y: 0 }, { value: 42 });
      const before = session.actions.getScriptData();
      for (const [type, data] of [
        ["constant.number", { hiddenSockets: 42 }],
        ["constant.number", { hiddenSockets: [null] }],
        ["constant.number", { label: { text: "invalid" } }],
        ["constant.number", { parentGroupId: [] }],
        ["constant.number", { collapsed: "false" }],
        ["constant.number", { muted: "false" }],
        ["layout.reroute", { resolvedType: {} }],
        ["layout.note", { content: [] }],
        ["layout.frame", { color: {} }],
        ["layout.group_input", { outputs: "invalid" }],
        ["layout.group_output", { inputs: [null] }],
        [
          "layout.group",
          { inputs: [{ id: "port", type: 42, label: "Input" }] },
        ],
        [
          "layout.group",
          { outputs: [{ id: "port", type: "number", label: {} }] },
        ],
      ] as const) {
        yield* Effect.flip(
          parseScriptFile(
            stringifyJson({
              nodes: [{ id: "imported", type, position: { x: 0, y: 0 }, data }],
              edges: [],
            }),
          ),
        );
        assert.deepEqual(session.actions.getScriptData(), before);
      }
    }),
);

effectTest(
  "editor metadata validation preserves layout ports and unrelated node parameters",
  () =>
    Effect.gen(function* () {
      const graph = {
        nodes: [
          {
            id: "group",
            type: "layout.group",
            position: { x: 10, y: 20 },
            data: {
              label: "Group",
              inputs: [{ id: "in", label: "Input", type: "number" }],
              outputs: [
                { id: "out", label: "Output", type: "extension.future" },
              ],
              collapsed: false,
            },
          },
          {
            id: "custom",
            type: "extension.custom",
            position: { x: 1, y: 2 },
            data: {
              parentGroupId: "group",
              parentFrameId: null,
              hiddenSockets: ["__hide_unconnected__", "out"],
              inputs: { nested: [1, "世界", null] },
              outputs: "parameter",
              label: null,
              muted: false,
              resolvedType: "extension.future",
            },
          },
          {
            id: "frame",
            type: "layout.frame",
            position: { x: 0, y: 0 },
            width: 300,
            height: 200,
            data: { containedNodes: ["group"], color: "#ffcc00" },
          },
        ],
        edges: [],
      };
      const imported = yield* parseScriptFile(stringifyJson(graph));
      assert.deepEqual(imported.nodes, graph.nodes);
    }),
);

import assert from "node:assert/strict";
import { test } from "node:test";
import { stringifyJson } from "./json";
import { handleNativePaste } from "./script-clipboard";

const graph = {
  nodes: [
    {
      id: "copied",
      type: "constant.number",
      position: { x: 0, y: 0 },
      data: { value: 42 },
    },
  ],
  edges: [],
};

const paste = (text: string) => {
  let consumed = false;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test double implements only the members this test uses
  const data = handleNativePaste({
    clipboardData: { getData: () => text },
    preventDefault: () => {
      consumed = true;
    },
  } as unknown as ClipboardEvent);
  return { data, consumed };
};
const encoded = (data: unknown) =>
  `SOULFIRE_SCRIPT_CLIPBOARD:${stringifyJson(data)}`;

test("clipboard reads validate both supplied text and the stored fallback", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let stored = stringifyJson(graph);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => stored },
  });
  try {
    const invalid = {
      ...graph,
      nodes: [{ ...graph.nodes[0], data: { hiddenSockets: 42 } }],
    };
    assert.deepEqual(paste(encoded(graph)), { data: graph, consumed: true });
    for (const text of [
      encoded(invalid),
      encoded({ nodes: 42, edges: [] }),
      "ordinary text",
    ]) {
      assert.deepEqual(paste(text), { data: null, consumed: false });
    }
    assert.deepEqual(paste(""), { data: graph, consumed: true });
    stored = stringifyJson(invalid);
    assert.deepEqual(paste(""), { data: null, consumed: false });
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("clipboard text from older clients still pastes", () => {
  assert.deepEqual(paste(encoded({ ...graph, sourceScriptId: "old" })), {
    data: graph,
    consumed: true,
  });
});

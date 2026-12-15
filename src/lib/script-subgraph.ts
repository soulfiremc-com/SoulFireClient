import type { Edge, Node, XYPosition } from "@xyflow/react";
import { SecureRandom } from "effect/crypto";
import { nodeDataString } from "@/lib/script-node-data";

const GROUP_INTERFACE_TYPES = new Set([
  "layout.group_input",
  "layout.group_output",
]);

/** Group input and output nodes belong to their group and move with it. */
export function isGroupInterfaceNode(node: Pick<Node, "type">) {
  return GROUP_INTERFACE_TYPES.has(node.type ?? "");
}

/** The group whose canvas shows this node, or null for the root canvas. */
export function parentGroupOf(node: Pick<Node, "data">): string | null {
  return nodeDataString(node.data, "parentGroupId") ?? null;
}

/** Node data placed on a group canvas, without a key on the root canvas. */
export function withParentGroup(
  data: Record<string, unknown>,
  groupId: string | null,
): Record<string, unknown> {
  const { parentGroupId: _previous, ...rest } = data;
  return groupId ? { ...rest, parentGroupId: groupId } : rest;
}

export function selectedSubgraph(
  nodes: Node[],
  edges: Edge[],
  groupId: string | null,
) {
  const children = new Map<string, string[]>();
  const pending: string[] = [];
  for (const node of nodes) {
    const parent = nodeDataString(node.data, "parentGroupId");
    if (parent) {
      const siblings = children.get(parent) ?? [];
      siblings.push(node.id);
      children.set(parent, siblings);
    }
    // A group keeps exactly one input and one output node. They are only
    // copied or removed together with the whole group.
    if (
      node.selected &&
      (parent ?? null) === groupId &&
      !isGroupInterfaceNode(node)
    )
      pending.push(node.id);
  }

  const ids = new Set(pending);
  // The loop also visits children pushed while it runs.
  for (const id of pending) {
    for (const child of children.get(id) ?? []) {
      if (ids.has(child)) continue;
      ids.add(child);
      pending.push(child);
    }
  }

  return {
    nodes: nodes.filter((node) => ids.has(node.id)),
    edges: edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
  };
}

export function subgraphRoots(nodes: Node[]) {
  const ids = new Set(nodes.map((node) => node.id));
  return nodes.filter(
    (node) => !ids.has(nodeDataString(node.data, "parentGroupId") ?? ""),
  );
}

export function cloneSubgraph(
  graph: { nodes: Node[]; edges: Edge[] },
  groupId: string | null,
  offset: XYPosition,
) {
  const copies = graph.nodes.map((node) => ({
    node,
    id: SecureRandom.uuidV4Unsafe(),
  }));
  const ids = new Map(copies.map(({ node, id }) => [node.id, id]));
  const nodes: Node[] = [];
  for (const { node, id } of copies) {
    const parent = ids.get(nodeDataString(node.data, "parentGroupId") ?? "");
    nodes.push({
      ...node,
      id,
      // Each group has its own canvas. Only roots move in the target canvas.
      position: parent
        ? { ...node.position }
        : { x: node.position.x + offset.x, y: node.position.y + offset.y },
      data: withParentGroup(node.data, parent ?? groupId),
      selected: !parent,
    });
  }
  return {
    nodes,
    edges: graph.edges.flatMap((edge): Edge[] => {
      const source = ids.get(edge.source);
      const target = ids.get(edge.target);
      if (source === undefined || target === undefined) return [];
      return [
        {
          ...edge,
          id: SecureRandom.uuidV4Unsafe(),
          source,
          target,
          selected: false,
        },
      ];
    }),
  };
}

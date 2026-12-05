import { createContext, useContext, useMemo } from "react";
import {
  JSONUIProvider,
  Renderer,
  type ComponentRenderProps,
  type RendererProps,
} from "@json-render/react";
import { WidgetNode } from "./WidgetNodes";
import type { ParsedNode } from "./widgetDocument";

const WidgetNodes = createContext<ReadonlyMap<string, ParsedNode>>(new Map());

function CowboyNode({ element, children }: ComponentRenderProps<{ key: string }>) {
  const node = useContext(WidgetNodes).get(element.props.key);
  return node ? <WidgetNode node={node}>{children}</WidgetNode> : null;
}

const registry = { cowboy: CowboyNode } satisfies RendererProps["registry"];

// Feed json-render only host-built links and keys. Cowboy's parsed props
// bypass its expression, state, and action interpreters.
function renderTree(root: ParsedNode) {
  const nodes = new Map<string, ParsedNode>();
  const elements: NonNullable<RendererProps["spec"]>["elements"] = {};
  function add(node: ParsedNode, path: string): string {
    const key = node.id ? `node-${node.id}` : path;
    nodes.set(key, node);
    const children =
      node.type === "stack" || node.type === "card" || node.type === "section"
        ? node.children.map((child, index) => add(child, `${path}-${index}`))
        : [];
    elements[key] = { type: "cowboy", props: { key }, children };
    return key;
  }
  return { nodes, spec: { root: add(root, "root"), elements } };
}

export function WidgetRenderer({ root }: { root: ParsedNode }) {
  const { nodes, spec } = useMemo(() => renderTree(root), [root]);
  return (
    <WidgetNodes.Provider value={nodes}>
      <JSONUIProvider registry={registry}>
        <Renderer spec={spec} registry={registry} />
      </JSONUIProvider>
    </WidgetNodes.Provider>
  );
}

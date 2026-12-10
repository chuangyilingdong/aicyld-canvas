import { useMemo } from "react";

import type { CanvasNodeGraphContextValue } from "@/components/canvas/canvas-node-graph-context";
import { isResourceNode } from "@/lib/canvas/canvas-resource-references";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";

export function useCanvasNodeGraphContext(connections: CanvasConnection[], nodeById: Map<string, CanvasNodeData>): CanvasNodeGraphContextValue {
    // Expandable nodes read their upstream graph through context. Keep the
    // provider value memoized and use O(1) node/edge lookups so high-frequency
    // canvas updates do not rescan every node and connection per consumer.
    const incomingConnectionsByTargetNodeId = useMemo(() => {
        const incoming = new Map<string, CanvasConnection[]>();
        for (const connection of connections) {
            const edges = incoming.get(connection.toNodeId);
            if (edges) edges.push(connection);
            else incoming.set(connection.toNodeId, [connection]);
        }
        return incoming;
    }, [connections]);

    return useMemo<CanvasNodeGraphContextValue>(() => ({
        getNode: (nodeId: string) => nodeById.get(nodeId),
        getUpstreamNodes: (nodeId: string) => (incomingConnectionsByTargetNodeId.get(nodeId) || [])
            .map((connection) => nodeById.get(connection.fromNodeId))
            .filter((node): node is CanvasNodeData => Boolean(node && isResourceNode(node))),
    }), [incomingConnectionsByTargetNodeId, nodeById]);
}

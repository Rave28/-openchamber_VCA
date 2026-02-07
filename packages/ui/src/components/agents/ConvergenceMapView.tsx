import React, { useMemo } from "react";
import {
  RiNodeTree,
  RiFlashlightLine,
  RiTaskLine,
  RiFolderZipLine,
  RiGitMergeLine,
  RiArrowRightSLine,
  RiArrowDownSLine,
} from "@remixicon/react";
import "./ConvergenceMapView.css";
import { cn } from "@/lib/utils";
import { useSwarmEventsStore } from "@/stores/useSwarmEventsStore";
import type { SwarmTaskData } from "@/types/agent";

export interface ConvergenceNode {
  id: string;
  type: "mission" | "task" | "bundle" | "merge";
  label: string;
  status: "pending" | "active" | "completed" | "failed" | "blocked";
  metadata?: Record<string, string | number | boolean | null | undefined>;
  escalation?: {
    suggestedProviderId: string;
    reason: string;
    strategy: string;
  };
  children?: ConvergenceNode[];
}

interface ConvergenceMapViewProps {
  missionId?: string;
  rootNode?: ConvergenceNode;
  onEscalate?: (agentId: string, suggestedProviderId: string) => void;
  className?: string;
}

const NodeIcon = ({
  type,
  status,
}: {
  type: ConvergenceNode["type"];
  status: ConvergenceNode["status"];
}) => {
  const statusClass = `status-${status}`;
  const props = { size: 18, className: statusClass };

  switch (type) {
    case "mission":
      return <RiFlashlightLine {...props} />;
    case "task":
      return <RiTaskLine {...props} />;
    case "bundle":
      return <RiFolderZipLine {...props} />;
    case "merge":
      return <RiGitMergeLine {...props} />;
    default:
      return <RiNodeTree {...props} />;
  }
};
const TreeItem = ({
  node,
  level = 0,
  onEscalate,
}: {
  node: ConvergenceNode;
  level?: number;
  onEscalate?: (agentId: string, suggestedProviderId: string) => void;
}) => {
  const [isExpanded, setIsExpanded] = React.useState(true);
  const hasChildren = node.children && node.children.length > 0;

  return (
    <div className="flex flex-col">
      <div
        className={cn(
          "flex items-center gap-2 py-1.5 px-2 rounded-md cursor-pointer transition-colors hover:bg-interactive-hover/30",
          level === 0 && "font-semibold mb-1",
        )}
        onClick={() => setIsExpanded(!isExpanded)}
      >
        <div className="flex-shrink-0 w-4 h-4 flex items-center justify-center">
          {hasChildren ? (
            isExpanded ? (
              <RiArrowDownSLine size={14} />
            ) : (
              <RiArrowRightSLine size={14} />
            )
          ) : null}
        </div>

        <NodeIcon type={node.type} status={node.status} />

        <div className="flex-1 min-w-0">
          <div className="text-sm truncate convergence-map-node-label">
            {node.label}
          </div>
          {node.metadata?.description && (
            <div className="text-xs truncate opacity-60 convergence-map-node-description">
              {node.metadata.description}
            </div>
          )}
        </div>

        {node.metadata?.providerId && (
          <div className="text-[9px] px-1.5 py-0.5 rounded bg-primary/10 text-primary border border-primary/20 font-mono tracking-tight">
            {String(node.metadata.providerId)}
          </div>
        )}

        {node.metadata?.cost && (
          <div className="text-[10px] px-1.5 py-0.5 rounded bg-surface-muted opacity-80">
            ${node.metadata.cost}
          </div>
        )}

        {node.escalation && onEscalate && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onEscalate(node.id, node.escalation!.suggestedProviderId);
            }}
            className="flex items-center gap-1.5 px-2 py-1 rounded bg-amber-500/10 hover:bg-amber-500/20 text-amber-500 text-[10px] font-bold border border-amber-500/30 transition-all hover:scale-105"
            title={node.escalation.reason}
          >
            <RiFlashlightLine size={12} />
            ESCALATE TO {node.escalation.suggestedProviderId.toUpperCase()}
          </button>
        )}
      </div>

      {hasChildren && isExpanded && (
        <div className="ml-6 border-l pl-2 convergence-map-tree-connector">
          {node.children!.map((child) => (
            <TreeItem
              key={child.id}
              node={child}
              level={level + 1}
              onEscalate={onEscalate}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const ConvergenceMapView: React.FC<ConvergenceMapViewProps> = ({
  missionId,
  rootNode: propRootNode,
  onEscalate,
  className,
}) => {
  const missions = useSwarmEventsStore((state) => state.missions);

  const handleEscalate = async (agentId: string, providerId: string) => {
    if (onEscalate) {
      onEscalate(agentId, providerId);
      return;
    }

    try {
      const response = await fetch(`/api/agents/${agentId}/escalate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId }),
      });
      if (!response.ok) {
        console.error("Escalation failed");
      }
    } catch (err) {
      console.error("Escalation error:", err);
    }
  };

  const rootNode = useMemo(() => {
    if (propRootNode) return propRootNode;
    if (!missionId || !missions[missionId]) return null;

    const mission = missions[missionId];

    // Map Mission to ConvergenceNode
    const node: ConvergenceNode = {
      id: mission.id,
      type: "mission",
      label: mission.id.startsWith("mission-")
        ? `Mission: ${mission.id.slice(8, 16)}`
        : `Mission: ${mission.id}`,
      status: mission.status as ConvergenceNode["status"],
      metadata: {
        description: mission.projectDirectory,
      },
      children: mission.tasks.map((task: SwarmTaskData) => ({
        id: task.id,
        type: "task",
        label: `${task.role.toUpperCase()}: ${task.id.slice(0, 8)}`,
        status: task.status as ConvergenceNode["status"],
        escalation: task.escalation,
        metadata: {
          description: undefined, // Cleared to avoid redundancy
          cost: task.costEstimate,
          providerId: task.providerId, // Explicit field for badge
        },
      })),
    };

    return node;
  }, [missionId, missions, propRootNode]);

  if (!rootNode) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center h-full opacity-50",
          className,
        )}
      >
        <RiNodeTree size={32} className="mb-2" />
        <span className="text-sm">No mission trace selected</span>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col h-full bg-background p-4", className)}>
      <div className="flex items-center gap-2 mb-4">
        <RiNodeTree className="h-5 w-5 convergence-map-header-icon" />
        <h3 className="text-sm font-bold uppercase tracking-wider convergence-map-title">
          Convergence Map
        </h3>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar">
        <TreeItem node={rootNode} onEscalate={handleEscalate} />
      </div>
    </div>
  );
};

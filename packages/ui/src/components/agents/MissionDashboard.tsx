import React, { useEffect, useState } from "react";
import {
  RiFlashlightLine,
  RiTimeLine,
  RiTerminalBoxLine,
  RiCheckDoubleLine,
  RiAlertLine,
  RiDeleteBinLine,
} from "@remixicon/react";
import { cn } from "@/lib/utils";
import { useSwarmEventsStore } from "@/stores/useSwarmEventsStore";
import type { MissionData } from "@/types/agent";
import { ConvergenceMapView } from "./ConvergenceMapView";

export const MissionDashboard: React.FC = () => {
  const [missions, setMissions] = useState<MissionData[]>([]);
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState(true);

  // Sync with live store for real-time updates of currently tracked missions
  const liveMissions = useSwarmEventsStore((state) => state.missions);

  const fetchMissions = async () => {
    try {
      setIsLoading(true);
      const response = await fetch("/api/agents/missions");
      if (response.ok) {
        const data = await response.json();
        setMissions(data.missions || []);
      }
    } catch (error) {
      console.error("Failed to fetch missions:", error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchMissions();
  }, []);

  // Merge live mission states into the list
  const mergedMissions = React.useMemo(() => {
    const list = [...missions];
    Object.values(liveMissions).forEach((live) => {
      const idx = list.findIndex((m) => m.id === live.id);
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...live };
      } else {
        list.push(live);
      }
    });
    return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }, [missions, liveMissions]);

  const getStatusIcon = (status: MissionData["status"]) => {
    switch (status) {
      case "completed":
        return <RiCheckDoubleLine className="text-green-500" size={16} />;
      case "failed":
        return <RiAlertLine className="text-red-500" size={16} />;
      case "active":
        return (
          <RiFlashlightLine className="text-blue-500 animate-pulse" size={16} />
        );
      default:
        return <RiTimeLine className="text-gray-400" size={16} />;
    }
  };

  const handleDeleteMission = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm("Are you sure you want to delete this mission?")) return;

    try {
      const response = await fetch(`/api/agents/missions/${id}`, {
        method: "DELETE",
      });
      if (response.ok) {
        setMissions((prev) => prev.filter((m) => m.id !== id));
        if (selectedMissionId === id) setSelectedMissionId(null);
      }
    } catch (error) {
      console.error("Failed to delete mission:", error);
    }
  };

  const handleDeleteAgent = async (id: string) => {
    if (!confirm("Are you sure you want to terminate and delete this agent?"))
      return;

    try {
      const response = await fetch(`/api/agents/${id}`, {
        method: "DELETE",
      });
      if (response.ok) {
        // Refresh missions to update task list
        fetchMissions();
      }
    } catch (error) {
      console.error("Failed to delete agent:", error);
    }
  };

  return (
    <div className="flex h-full w-full bg-background overflow-hidden">
      {/* Sidebar List */}
      <div className="w-80 border-r flex flex-col bg-surface-base">
        <div className="p-4 border-b flex items-center justify-between">
          <h2 className="text-sm font-bold uppercase tracking-wider flex items-center gap-2">
            <RiFlashlightLine size={18} />
            Swarm Missions
          </h2>
          <button
            onClick={fetchMissions}
            className="p-1.5 hover:bg-interactive-hover rounded-md transition-colors"
            title="Refresh"
          >
            <RiTimeLine size={14} className={isLoading ? "animate-spin" : ""} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-1">
          {mergedMissions.length === 0 && !isLoading && (
            <div className="text-center p-8 opacity-40">
              <RiFlashlightLine size={32} className="mx-auto mb-2" />
              <p className="text-xs">No missions found</p>
            </div>
          )}

          {mergedMissions.map((m) => (
            <div
              key={m.id}
              onClick={() => setSelectedMissionId(m.id)}
              className={cn(
                "p-3 rounded-lg cursor-pointer transition-all border group",
                selectedMissionId === m.id
                  ? "bg-primary-base/10 border-primary-base/30"
                  : "bg-surface-elevated border-transparent hover:border-surface-border",
              )}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs font-mono opacity-60">
                  {m.id.slice(0, 12)}
                </span>
                <div className="flex items-center gap-2">
                  {getStatusIcon(m.status)}
                  <button
                    onClick={(e) => handleDeleteMission(m.id, e)}
                    className="p-1 opacity-0 group-hover:opacity-60 hover:opacity-100 hover:text-red-500 transition-all"
                    title="Delete Mission"
                  >
                    <RiDeleteBinLine size={12} />
                  </button>
                </div>
              </div>
              <div className="text-sm font-medium truncate mb-1">
                {m.name || "Untitled Mission"}
              </div>
              <div className="flex items-center justify-between opacity-60">
                <span className="text-[10px] flex items-center gap-1">
                  <RiTerminalBoxLine size={10} />
                  {m.tasks?.length || 0} agents
                </span>
                <span className="text-[10px]">
                  {new Date(m.createdAt).toLocaleDateString()}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Detail View */}
      <div className="flex-1 flex flex-col overflow-hidden bg-background">
        {selectedMissionId ? (
          <div className="flex flex-col h-full">
            <div className="p-4 border-b bg-surface-base flex items-center justify-between">
              <div>
                <h1 className="text-lg font-bold flex items-center gap-2">
                  {mergedMissions.find((m) => m.id === selectedMissionId)
                    ?.name || "Mission Detail"}
                </h1>
                <p className="text-xs opacity-60 font-mono">
                  ID: {selectedMissionId}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {/* Actions could go here */}
              </div>
            </div>
            <div className="flex-1 flex overflow-hidden">
              <div className="w-1/2 p-4 border-r overflow-y-auto custom-scrollbar">
                <div className="space-y-6">
                  <section>
                    <h3 className="text-xs font-bold uppercase tracking-wider mb-3 opacity-60">
                      Mission Context
                    </h3>
                    <div className="bg-surface-elevated p-3 rounded-lg border space-y-2">
                      <div className="flex justify-between text-xs">
                        <span className="opacity-60">Project Path</span>
                        <span className="font-mono">
                          {
                            mergedMissions.find(
                              (m) => m.id === selectedMissionId,
                            )?.projectDirectory
                          }
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="opacity-60">Created At</span>
                        <span>
                          {new Date(
                            mergedMissions.find(
                              (m) => m.id === selectedMissionId,
                            )?.createdAt || 0,
                          ).toLocaleString()}
                        </span>
                      </div>
                      <div className="flex justify-between text-xs">
                        <span className="opacity-60">Status</span>
                        <span className="capitalize">
                          {
                            mergedMissions.find(
                              (m) => m.id === selectedMissionId,
                            )?.status
                          }
                        </span>
                      </div>
                    </div>
                  </section>

                  <section>
                    <h3 className="text-xs font-bold uppercase tracking-wider mb-3 opacity-60">
                      Agent Swarm
                    </h3>
                    <div className="space-y-2">
                      {mergedMissions
                        .find((m) => m.id === selectedMissionId)
                        ?.tasks.map((task) => (
                          <div
                            key={task.id}
                            className="bg-surface-base p-3 rounded-lg border flex items-center justify-between transition-colors hover:bg-surface-elevated group/agent"
                          >
                            <div className="flex items-center gap-3">
                              <div
                                className={cn(
                                  "w-2 h-2 rounded-full",
                                  task.status === "completed"
                                    ? "bg-green-500"
                                    : task.status === "failed"
                                      ? "bg-red-500"
                                      : task.status === "active"
                                        ? "bg-blue-500 animate-pulse"
                                        : "bg-gray-500",
                                )}
                              />
                              <div>
                                <div className="text-sm font-medium">
                                  {task.role.toUpperCase()}
                                </div>
                                <div className="text-[10px] opacity-60 font-mono">
                                  {task.id}
                                </div>
                              </div>
                            </div>
                            <div className="text-right flex items-center gap-3">
                              <div>
                                <div className="text-xs font-mono">
                                  {task.providerId}
                                </div>
                                {task.costEstimate && (
                                  <div className="text-[10px] opacity-40">
                                    ${task.costEstimate}
                                  </div>
                                )}
                              </div>
                              <button
                                onClick={() => handleDeleteAgent(task.id)}
                                className="p-1.5 hover:bg-red-500/10 hover:text-red-500 rounded-md transition-colors opacity-0 group-hover/agent:opacity-60 hover:opacity-100"
                                title="Terminate Agent"
                              >
                                <RiDeleteBinLine size={14} />
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  </section>
                </div>
              </div>
              <div className="w-1/2 bg-surface-elevated/30">
                <ConvergenceMapView
                  missionId={selectedMissionId}
                  className="h-full border-0"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center h-full opacity-40">
            <RiFlashlightLine size={64} className="mb-4" />
            <h2 className="text-xl font-bold">Mission Control</h2>
            <p className="text-sm">
              Select a mission from the sidebar to view details
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

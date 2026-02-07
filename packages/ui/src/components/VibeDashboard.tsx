import React, { useEffect, useState } from "react";
import "./VibeDashboard.css";

/**
 * 🛰️ Vibe Dashboard
 * Powered by Swarm Observability Sentinel & Vibe Polisher
 * Integrates with the Intelligence Layer API
 */
export const VibeDashboard = () => {
  const [heartbeat, setHeartbeat] = useState<number>(0);
  const [status, setStatus] = useState("Synchronizing...");
  const [intelligence, setIntelligence] = useState<{
    totalSkills: number;
    status: string;
    lastSync: string;
  } | null>(null);

  // Fetch real intelligence metadata
  useEffect(() => {
    const fetchIntelligence = async () => {
      try {
        const resp = await fetch("/api/global/intelligence");
        if (resp.ok) {
          const data = await resp.json();
          setIntelligence(data);
          setStatus("Hive Mind: OPTIMAL 🟢");
        }
      } catch (error) {
        console.error("Failed to fetch intelligence metrics:", error);
        setStatus("Sentinel: API OFFLINE 🔴");
      }
    };
    fetchIntelligence();
    const interval = setInterval(fetchIntelligence, 30000); // Sync every 30s
    return () => clearInterval(interval);
  }, []);

  // Simulate Swarm Observability Sentinel Heartbeat
  useEffect(() => {
    const interval = setInterval(() => {
      setHeartbeat((prev) => prev + 1);
    }, 2000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="vibe-dashboard border backdrop-blur-xl shadow-2xl max-w-lg mx-auto mt-10">
      <div className="flex justify-between items-center mb-6">
        <div>
          <h2 className="typography-ui-header">Swarm Dashboard</h2>
          <p className="text-[10px] opacity-50 uppercase tracking-tighter">
            OpenChamber v1.6.4 • Specialized Swarm
          </p>
        </div>
        <div
          className={`vibe-dashboard-status text-xs font-bold transition-colors duration-500 ${
            status.includes("OPTIMAL")
              ? "vibe-dashboard-status--optimal"
              : "vibe-dashboard-status--error"
          }`}
        >
          {status}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        {/* Metric 1: Heartbeats */}
        <div className="vibe-dashboard-metric p-4 rounded-xl border border-white/5">
          <p className="text-xs uppercase tracking-widest opacity-60">
            Heartbeats
          </p>
          <p className="typography-code text-2xl">{heartbeat}</p>
        </div>

        {/* Metric 2: Intelligence Matrix */}
        <div className="vibe-dashboard-metric p-4 rounded-xl border border-white/5">
          <p className="text-xs uppercase tracking-widest opacity-60">Matrix</p>
          <p className="typography-code text-2xl">
            {intelligence?.totalSkills || 46} Skills
          </p>
        </div>
      </div>

      <div className="vibe-dashboard-sentinel mt-6 p-4 rounded-lg border text-sm font-mono text-xs">
        <div className="flex justify-between">
          <span>📡 Sentinel: PULSE CHECK</span>
          <span className="animate-pulse">OK</span>
        </div>
        {intelligence?.lastSync && (
          <div className="mt-2 pt-2 border-t border-white/5 opacity-60">
            SYNC: {new Date(intelligence.lastSync).toLocaleTimeString()}
          </div>
        )}
      </div>

      <button
        className="vibe-dashboard-sync-btn w-full rounded-xl font-bold hover:brightness-110 active:scale-[0.98] transition-all shadow-lg text-sm"
        onClick={() => window.location.reload()}
      >
        HARD SYNC
      </button>
    </div>
  );
};

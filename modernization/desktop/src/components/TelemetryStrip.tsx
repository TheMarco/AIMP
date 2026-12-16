import React from "react";
import { TelemetryStats, WorkerStatus } from "../protocol";

interface TelemetryStripProps {
  stats: TelemetryStats;
  worker: WorkerStatus | null;
}

export const TelemetryStrip: React.FC<TelemetryStripProps> = ({
  stats,
  worker,
}) => {
  return (
    <section className="telemetry-drawer" aria-label="Engine and tile telemetry">
      <div className="telemetry-grid tabular">
        <div className="telemetry-cell">
          <span className="t-label">Worker</span>
          <span className="t-val">
            {worker?.running
              ? `PID ${worker.pid} · GIMP ${worker.gimpVersion ?? "3.2.8"}`
              : worker?.crashed
              ? "EXITED"
              : "Idle"}
          </span>
        </div>
        <div className="telemetry-cell">
          <span className="t-label">Last cmd</span>
          <span className="t-val">
            {stats.lastCommand} ({stats.lastCommandWorkerMs.toFixed(2)} ms C /{" "}
            {stats.lastCommandHostMs.toFixed(2)} ms IPC)
          </span>
        </div>
        <div className="telemetry-cell">
          <span className="t-label">Tile read</span>
          <span className="t-val">
            {stats.lastTileWorkerMs.toFixed(2)} ms C ·{" "}
            {stats.lastTileHostMs.toFixed(2)} ms IPC ·{" "}
            {stats.lastTileUploadMs.toFixed(2)} ms GPU (
            {(stats.lastTileBytes / 1024).toFixed(0)} KiB)
          </span>
        </div>
        <div className="telemetry-cell">
          <span className="t-label">Damage / Cache</span>
          <span className="t-val">
            {stats.lastDirtyRects} rects → {stats.lastInvalidatedTiles} tiles ·{" "}
            {stats.cachedTiles} cached ({stats.totalTilesFetched} fetched,{" "}
            {Math.round(stats.activeScale * 100)}% tier)
          </span>
        </div>
        <div className="telemetry-cell">
          <span className="t-label">Frame dt</span>
          <span className="t-val">
            {stats.lastFrameIntervalMs > 0
              ? `${stats.lastFrameIntervalMs.toFixed(1)} ms`
              : "—"}
          </span>
        </div>
      </div>
    </section>
  );
};

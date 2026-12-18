import React, { useEffect, useRef } from "react";
import { ArrowCounterClockwise, ClockCounterClockwise, Sparkle } from "@phosphor-icons/react";
import { HistoryTimeline as HistoryTimelineData } from "../protocol";

interface HistoryTimelineProps {
  timeline: HistoryTimelineData;
  busy: boolean;
  onJump: (direction: "undo" | "redo", steps: number) => void;
}

export const HistoryTimeline: React.FC<HistoryTimelineProps> = ({
  timeline,
  busy,
  onJump,
}) => {
  // Undo stack comes newest-first (index 0 = current state = 1 undo step to revert)
  // Render chronological top-to-bottom: oldest at top -> current state -> dimmed redo states below
  const pastOrdered = [...timeline.undo].reverse();
  const currentRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: "nearest" });
  }, [timeline.undo.length, timeline.redo.length]);

  return (
    <div className="history-timeline" role="list" aria-label="Edit history timeline">
      {pastOrdered.length === 0 && timeline.redo.length === 0 ? (
        <p className="empty-hint">
          <ClockCounterClockwise size={14} style={{ verticalAlign: "-2px", marginRight: 5 }} />
          Make an edit to start tracking history steps.
        </p>
      ) : (
        <>
          <button
            ref={pastOrdered.length === 0 ? currentRef : undefined}
            type="button"
            className={`history-row is-origin ${pastOrdered.length === 0 ? "is-current" : ""}`}
            disabled={busy || pastOrdered.length === 0}
            onClick={() => onJump("undo", pastOrdered.length)}
            title="Jump back to document open state"
          >
            <span className="history-dot" aria-hidden="true" />
            <span className="history-label">Document Opened</span>
            {pastOrdered.length > 0 && (
              <span className="history-step-meta">
                <ArrowCounterClockwise size={11} aria-hidden="true" />
              </span>
            )}
          </button>

          {pastOrdered.map((entry, idx) => {
            const isCurrent = idx === pastOrdered.length - 1;
            const stepsBack = pastOrdered.length - 1 - idx;
            return (
              <button
                key={`u-${entry.steps}-${entry.label}`}
                ref={isCurrent ? currentRef : undefined}
                type="button"
                className={`history-row ${isCurrent ? "is-current" : ""}`}
                disabled={busy || isCurrent}
                onClick={() => onJump("undo", stepsBack)}
                title={isCurrent ? "Current state" : `Rewind ${stepsBack} step${stepsBack === 1 ? "" : "s"}`}
              >
                <span className="history-dot" aria-hidden="true" />
                <span className="history-label">{entry.label}</span>
                {isCurrent && (
                  <span className="history-now-pill">
                    <Sparkle size={10} weight="fill" aria-hidden="true" />
                    Now
                  </span>
                )}
              </button>
            );
          })}

          {timeline.redo.map((entry) => (
            <button
              key={`r-${entry.steps}-${entry.label}`}
              type="button"
              className="history-row is-future"
              disabled={busy}
              onClick={() => onJump("redo", entry.steps)}
              title={`Redo forward ${entry.steps} step${entry.steps === 1 ? "" : "s"}`}
            >
              <span className="history-dot" aria-hidden="true" />
              <span className="history-label">{entry.label}</span>
              <span className="history-step-meta tabular">+{entry.steps}</span>
            </button>
          ))}
        </>
      )}
    </div>
  );
};

import React from 'react';
import { ChevronLeft, ChevronRight, Play, Pause, X } from 'lucide-react';
import { PROCEDURE_WALKTHROUGH_STEPS } from '../engine/clinicalPresets';

interface ProcedureWalkthroughBarProps {
  activeStepIndex: number;
  autoPlay: boolean;
  onSelectStep: (idx: number) => void;
  onToggleAutoPlay: () => void;
  onClose: () => void;
}

export const ProcedureWalkthroughBar: React.FC<ProcedureWalkthroughBarProps> = ({
  activeStepIndex,
  autoPlay,
  onSelectStep,
  onToggleAutoPlay,
  onClose,
}) => {
  const step =
    PROCEDURE_WALKTHROUGH_STEPS[activeStepIndex] ?? PROCEDURE_WALKTHROUGH_STEPS[0];
  const total = PROCEDURE_WALKTHROUGH_STEPS.length;

  return (
    <div className="pointer-events-auto w-full mb-1.5 bg-[#0C121E]/96 border border-sky-500/40 rounded-md px-3.5 py-2 shadow-xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Step Buttons 1..5 */}
        <div className="flex items-center gap-1 overflow-x-auto">
          {PROCEDURE_WALKTHROUGH_STEPS.map((s) => (
            <button
              key={s.index}
              type="button"
              onClick={() => onSelectStep(s.index)}
              className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                s.index === activeStepIndex
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : s.index < activeStepIndex
                    ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                    : 'text-slate-400 hover:text-slate-100 border border-slate-800'
              }`}
            >
              {s.shortTitle}
            </button>
          ))}
        </div>

        {/* Navigation & Auto-Play Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={activeStepIndex <= 0}
            onClick={() => onSelectStep(Math.max(0, activeStepIndex - 1))}
            className="p-1 text-slate-300 hover:text-white disabled:opacity-35 border border-slate-700 rounded cursor-pointer"
            aria-label="Previous step"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onSelectStep((activeStepIndex + 1) % total)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded cursor-pointer whitespace-nowrap"
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleAutoPlay}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              autoPlay
                ? 'bg-amber-400 text-slate-950'
                : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
            }`}
          >
            {autoPlay ? (
              <>
                <Pause className="w-3 h-3" /> Pause Demo
              </>
            ) : (
              <>
                <Play className="w-3 h-3" /> Auto-Play
              </>
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-100 cursor-pointer"
            aria-label="Exit guided procedure mode"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Single-line clinical narration */}
      <div className="mt-1.5 flex items-baseline justify-between gap-4 text-xs">
        <span className="font-semibold text-sky-300 whitespace-nowrap shrink-0">
          {step.title}
        </span>
        <span className="text-slate-300 truncate">{step.narration}</span>
      </div>
    </div>
  );
};

import React from 'react';
import { Button } from '@heroui/react';
import { ChevronLeft, ChevronRight, Pause, Play, X } from 'lucide-react';
import { PROCEDURE_WALKTHROUGH_STEPS } from '../engine/clinicalPresets';

interface ProcedureWalkthroughBarProps {
  activeStepIndex: number;
  autoPlay: boolean;
  onSelectStep: (idx: number) => void;
  onToggleAutoPlay: () => void;
  onClose: () => void;
}

export const ProcedureWalkthroughBar: React.FC<
  ProcedureWalkthroughBarProps
> = ({
  activeStepIndex,
  autoPlay,
  onSelectStep,
  onToggleAutoPlay,
  onClose,
}) => {
  const step =
    PROCEDURE_WALKTHROUGH_STEPS[activeStepIndex] ??
    PROCEDURE_WALKTHROUGH_STEPS[0];
  const total = PROCEDURE_WALKTHROUGH_STEPS.length;

  return (
    <div className="pointer-events-auto w-full max-w-2xl bg-surface/95 backdrop-blur-md border border-border rounded-[10px] p-3 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Step Selector 1..5 */}
        <div className="flex items-center gap-1 p-0.5 rounded-[8px] bg-surface-secondary border border-border overflow-x-auto">
          {PROCEDURE_WALKTHROUGH_STEPS.map((s) => {
            const isActive = s.index === activeStepIndex;
            const isPast = s.index < activeStepIndex;
            return (
              <button
                key={s.index}
                type="button"
                onClick={() => onSelectStep(s.index)}
                className={`h-6 px-2 text-[11px] font-medium rounded-[5px] transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                  isActive
                    ? 'bg-surface text-foreground border-border shadow-xs font-semibold'
                    : isPast
                      ? 'bg-transparent text-accent border-transparent hover:bg-surface/60'
                      : 'bg-transparent text-muted border-transparent hover:text-foreground'
                }`}
              >
                {s.shortTitle}
              </button>
            );
          })}
        </div>

        {/* Navigation & Auto-Play */}
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            size="sm"
            variant="outline"
            isIconOnly
            className="h-7 w-7 min-w-0 rounded-[6px]"
            isDisabled={activeStepIndex <= 0}
            onPress={() => onSelectStep(Math.max(0, activeStepIndex - 1))}
            aria-label="Previous step"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-[11px] rounded-[6px]"
            onPress={() => onSelectStep((activeStepIndex + 1) % total)}
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant={autoPlay ? 'secondary' : 'primary'}
            className="h-7 px-2.5 text-[11px] rounded-[6px]"
            onPress={onToggleAutoPlay}
          >
            {autoPlay ? (
              <>
                <Pause className="w-3 h-3" /> Pause
              </>
            ) : (
              <>
                <Play className="w-3 h-3" /> Auto-Play
              </>
            )}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            isIconOnly
            className="h-7 w-7 min-w-0 rounded-[6px] text-muted hover:text-foreground"
            onPress={onClose}
            aria-label="Exit guided procedure mode"
          >
            <X className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {/* Clinical Narration */}
      <div className="mt-2.5 pt-2 border-t border-border flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 sm:gap-3 text-xs">
        <span className="font-semibold text-foreground whitespace-nowrap shrink-0">
          {step.title}
        </span>
        <span className="text-muted text-[11px] leading-snug">
          {step.narration}
        </span>
      </div>
    </div>
  );
};

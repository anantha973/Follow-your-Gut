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
    <div className="pointer-events-auto w-full max-w-2xl bg-surface border border-border rounded-md px-3.5 py-2.5 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Step Selector 1..5 */}
        <div className="flex items-center gap-1 overflow-x-auto">
          {PROCEDURE_WALKTHROUGH_STEPS.map((s) => {
            const isActive = s.index === activeStepIndex;
            const isPast = s.index < activeStepIndex;
            return (
              <button
                key={s.index}
                type="button"
                onClick={() => onSelectStep(s.index)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                  isActive
                    ? 'bg-accent text-accent-foreground border-accent font-semibold'
                    : isPast
                      ? 'bg-accent/10 text-accent border-accent/30'
                      : 'bg-surface-secondary text-muted border-border hover:text-foreground'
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
            className="h-7 w-7 min-w-0"
            isDisabled={activeStepIndex <= 0}
            onPress={() => onSelectStep(Math.max(0, activeStepIndex - 1))}
            aria-label="Previous step"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2.5 text-[11px]"
            onPress={() => onSelectStep((activeStepIndex + 1) % total)}
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
          <Button
            size="sm"
            variant={autoPlay ? 'secondary' : 'primary'}
            className="h-7 px-2.5 text-[11px]"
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
            className="h-7 w-7 min-w-0 text-muted hover:text-foreground"
            onPress={onClose}
            aria-label="Exit guided procedure mode"
          >
            <X className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {/* Clinical Narration */}
      <div className="mt-2 pt-1.5 border-t border-border flex flex-col sm:flex-row sm:items-baseline justify-between gap-1 sm:gap-3 text-xs">
        <span className="font-semibold text-accent whitespace-nowrap shrink-0">
          {step.title}
        </span>
        <span className="text-muted text-[11px] leading-snug">
          {step.narration}
        </span>
      </div>
    </div>
  );
};

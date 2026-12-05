import React from 'react';
import { Crosshair, Layers, Ruler, Tag, Thermometer } from 'lucide-react';

interface ViewportOverlayBarProps {
  showHeatmap: boolean;
  onToggleHeatmap: () => void;
  showCalipers: boolean;
  onToggleCalipers: () => void;
  showLabels: boolean;
  onToggleLabels: () => void;
  showIsotherms: boolean;
  onToggleIsotherms: () => void;
  showTargetGuide: boolean;
  onToggleTargetGuide: () => void;
}

export const ViewportOverlayBar: React.FC<ViewportOverlayBarProps> = ({
  showHeatmap,
  onToggleHeatmap,
  showCalipers,
  onToggleCalipers,
  showLabels,
  onToggleLabels,
  showIsotherms,
  onToggleIsotherms,
  showTargetGuide,
  onToggleTargetGuide,
}) => {
  const toggles = [
    {
      id: 'heatmap',
      label: 'Thermal',
      active: showHeatmap,
      onClick: onToggleHeatmap,
      icon: Thermometer,
      dotClass: 'bg-danger',
    },
    {
      id: 'calipers',
      label: 'Calipers',
      active: showCalipers,
      onClick: onToggleCalipers,
      icon: Ruler,
      dotClass: 'bg-accent',
    },
    {
      id: 'labels',
      label: 'Labels',
      active: showLabels,
      onClick: onToggleLabels,
      icon: Tag,
      dotClass: 'bg-foreground/75',
    },
    {
      id: 'isotherms',
      label: 'Isotherms',
      active: showIsotherms,
      onClick: onToggleIsotherms,
      icon: Layers,
      dotClass: 'bg-accent',
    },
    {
      id: 'targetGuide',
      label: '3.8×3.8 Guide',
      active: showTargetGuide,
      onClick: onToggleTargetGuide,
      icon: Crosshair,
      dotClass: 'bg-accent',
    },
  ];

  return (
    <div className="pointer-events-auto max-w-full flex flex-col 2xl:flex-row items-center justify-center gap-1.5 2xl:gap-2 p-1 rounded-[10px] bg-surface/95 backdrop-blur-md border border-border shadow-md">
      {/* 5 Quiet-Chrome Viewport Layer Toggles */}
      <div className="flex flex-wrap items-center justify-center gap-1">
        {toggles.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              aria-pressed={item.active}
              className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[6px] text-xs font-medium border transition-[background-color,color,border-color] duration-150 cursor-pointer whitespace-nowrap ${
                item.active
                  ? 'bg-surface-tertiary text-foreground border-border shadow-xs'
                  : 'bg-transparent text-muted border-transparent hover:text-foreground hover:bg-surface-secondary/70'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full transition-opacity ${
                  item.active ? item.dotClass : 'bg-muted/40'
                }`}
              />
              <Icon className="w-3.5 h-3.5 stroke-[1.75]" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Inline Continuous Physician Thermal Scale Colorbar */}
      {showHeatmap && (
        <>
          <div className="hidden 2xl:block h-5 w-px bg-border" />
          <div
            className="hidden sm:flex items-center gap-2.5 px-2 pb-0.5 2xl:pb-0"
            aria-label="3D tissue temperature scale from -45 degrees Celsius to +34.5 degrees Celsius"
          >
            <div className="flex flex-col gap-0.5 min-w-[216px]">
              <div
                className="h-2 w-full rounded-full border border-border/70"
                style={{
                  background:
                    'linear-gradient(to right, #DC2626 0%, #F59E0B 28%, #0EA5E9 52%, #2DD4BF 70%, #428FB8 86%, #94A3B8 100%)',
                }}
              />
              <div className="flex items-center justify-between text-[9.5px] font-mono tabular-nums text-muted leading-none">
                <span className="text-danger font-semibold">-45°C</span>
                <span className="text-warning font-medium">-20°C</span>
                <span className="text-accent font-medium">0°C</span>
                <span>+25°C</span>
                <span>34.5°C</span>
              </div>
            </div>
            <div className="hidden xl:flex items-center gap-2 text-[10px] text-muted whitespace-nowrap">
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-danger" />
                Kill ≤-20°C
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-accent" />
                Ice 0°C
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-slate-400" />
                Body
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

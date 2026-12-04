import React from 'react';
import { CircleDot, Flame, Layers, Ruler, Tag } from 'lucide-react';

interface ViewportOverlayBarProps {
  showHeatmap: boolean;
  onToggleHeatmap: () => void;
  showContactRing: boolean;
  onToggleContactRing: () => void;
  showCalipers: boolean;
  onToggleCalipers: () => void;
  showLabels: boolean;
  onToggleLabels: () => void;
  showIsotherms: boolean;
  onToggleIsotherms: () => void;
}

export const ViewportOverlayBar: React.FC<ViewportOverlayBarProps> = ({
  showHeatmap,
  onToggleHeatmap,
  showContactRing,
  onToggleContactRing,
  showCalipers,
  onToggleCalipers,
  showLabels,
  onToggleLabels,
  showIsotherms,
  onToggleIsotherms,
}) => {
  const toggles = [
    {
      id: 'heatmap',
      label: 'Heatmap',
      active: showHeatmap,
      onClick: onToggleHeatmap,
      icon: Flame,
      dotClass: 'bg-danger',
    },
    {
      id: 'contact-ring',
      label: 'Contact ring',
      active: showContactRing,
      onClick: onToggleContactRing,
      icon: CircleDot,
      dotClass: 'bg-accent',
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
  ];

  return (
    <div className="pointer-events-auto max-w-full flex flex-col 2xl:flex-row items-center justify-center gap-1.5 2xl:gap-2 p-1 rounded-[10px] bg-surface/95 backdrop-blur-md border border-border shadow-md">
      {/* 4 Quiet-Chrome Viewport Layer Toggles */}
      <div className="flex items-center gap-1">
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

      {/* Inline 3D Proximity Heatmap Scale Legend */}
      {showHeatmap && (
        <>
          <div className="hidden 2xl:block h-4 w-px bg-border" />
          <div
            className="hidden sm:flex items-center gap-3 px-2 pb-0.5 2xl:pb-0 text-[11px] font-mono tabular-nums text-muted"
            aria-label="3D surface proximity heatmap legend"
          >
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2 h-2 rounded-[2px]" style={{ backgroundColor: '#ed1f2e' }} />
              <span>Coldest −40°C</span>
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2 h-2 rounded-[2px]" style={{ backgroundColor: '#29c7ab' }} />
              <span>Cooling → 0°C</span>
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2 h-2 rounded-[2px] bg-neutral-400" />
              <span>Baseline 34°C</span>
            </span>
          </div>
        </>
      )}
    </div>
  );
};

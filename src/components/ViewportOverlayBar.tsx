import React from 'react';
import { Flame, Layers, Ruler, Tag } from 'lucide-react';

interface ViewportOverlayBarProps {
  showHeatmap: boolean;
  onToggleHeatmap: () => void;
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
    },
    {
      id: 'calipers',
      label: 'Calipers',
      active: showCalipers,
      onClick: onToggleCalipers,
      icon: Ruler,
    },
    {
      id: 'labels',
      label: 'Labels',
      active: showLabels,
      onClick: onToggleLabels,
      icon: Tag,
    },
    {
      id: 'isotherms',
      label: 'Isotherms',
      active: showIsotherms,
      onClick: onToggleIsotherms,
      icon: Layers,
    },
  ];

  return (
    <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 px-2.5 py-1.5 rounded-md bg-surface border border-border shadow-md">
      {/* 4 Viewport Layer Toggles */}
      <div className="flex items-center gap-1">
        {toggles.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              aria-pressed={item.active}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                item.active
                  ? 'bg-accent text-accent-foreground'
                  : 'text-muted hover:text-foreground hover:bg-surface-secondary'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Inline 3D Proximity Heatmap Scale Legend */}
      {showHeatmap && (
        <>
          <div className="hidden sm:block h-4 w-px bg-border" />
          <div
            className="hidden sm:flex items-center gap-3 px-1 text-[11px] text-muted"
            aria-label="3D surface proximity heatmap legend"
          >
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2 h-2 rounded-xs bg-[#DC2626]" />
              <span>Danger ≤ 3 mm / 0°C</span>
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2 h-2 rounded-xs bg-[#D97706]" />
              <span>Caution ≤ 12 mm</span>
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2 h-2 rounded-xs bg-[#0284C7]" />
              <span>Target ≤ -20°C</span>
            </span>
          </div>
        </>
      )}
    </div>
  );
};

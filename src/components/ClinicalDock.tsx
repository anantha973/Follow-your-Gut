import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Play,
  Pause,
  RotateCcw,
  Move,
  RotateCw,
  Eye,
  EyeOff,
  Copy,
  Download,
  Check,
  ListChecks,
} from 'lucide-react';
import type {
  CatheterState,
  ClinicalPreset,
  CohortId,
  DockTab,
  GizmoMode,
  IsothermRadiiMm,
  LoadedAssetInfo,
  LumenContainmentInfo,
  OrganControlState,
  OrganId,
  PatientCohortProfile,
  ProximityReading,
  SliceAxis,
  TelemetrySnapshot,
  VagalCoverageInfo,
} from '../types/clinical';
import { CLINICAL_PRESETS, COHORT_LIST } from '../engine/clinicalPresets';
import { CryoCurveChart } from './CryoCurveChart';
import { ProcedureWalkthroughBar } from './ProcedureWalkthroughBar';

interface ClinicalDockProps {
  activeTab: DockTab;
  onTabChange: (tab: DockTab) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  walkthroughOpen: boolean;
  walkthroughStep: number;
  walkthroughAutoPlay: boolean;
  onToggleWalkthrough: () => void;
  onSelectWalkthroughStep: (idx: number) => void;
  onToggleWalkthroughAutoPlay: () => void;
  catheter: CatheterState;
  onUpdateCatheter: (patch: Partial<CatheterState>) => void;
  onPathProgressChange: (progress: number) => void;
  onApplyPreset: (preset: ClinicalPreset) => void;
  organControls: Record<OrganId, OrganControlState>;
  onUpdateOrgan: (id: OrganId, patch: Partial<OrganControlState>) => void;
  assetInfo: LoadedAssetInfo;
  onSelectAnatomyModel: (modelId: string) => void;
  activeCohort: PatientCohortProfile;
  onSelectCohort: (cohortId: CohortId) => void;
  liverEnlargement: number;
  onLiverEnlargementChange: (val: number) => void;
  sliceAxis: SliceAxis;
  onSliceAxisChange: (axis: SliceAxis) => void;
  slicePositionMm: number;
  onSlicePositionChange: (mm: number) => void;
  showIsotherms: boolean;
  onToggleIsotherms: () => void;
  showHeatmap: boolean;
  onToggleHeatmap: () => void;
  showCalipers: boolean;
  onToggleCalipers: () => void;
  showLabels: boolean;
  onToggleLabels: () => void;
  readings: ProximityReading[];
  vagalCoverage: VagalCoverageInfo;
  containment: LumenContainmentInfo;
  isotherms: IsothermRadiiMm;
  selectedOrganId: OrganId | null;
  onSelectOrgan: (id: OrganId | null) => void;
  telemetry: TelemetrySnapshot;
}

function zoneDisplay(zone: ProximityReading['zone']): {
  glyph: string;
  label: string;
  textClass: string;
} {
  switch (zone) {
    case 'target_ablated':
      return { glyph: '◆', label: 'Ablated', textClass: 'text-sky-400' };
    case 'target_cooling':
      return { glyph: '◆', label: 'In Zone', textClass: 'text-sky-300' };
    case 'target_missed':
      return { glyph: '▲', label: 'Off Target', textClass: 'text-amber-400' };
    case 'danger':
      return { glyph: '✖', label: 'Danger', textClass: 'text-rose-400' };
    case 'caution':
      return { glyph: '▲', label: 'Caution', textClass: 'text-amber-400' };
    default:
      return { glyph: '●', label: 'Safe', textClass: 'text-emerald-400' };
  }
}

export const ClinicalDock: React.FC<ClinicalDockProps> = ({
  activeTab,
  onTabChange,
  collapsed,
  onToggleCollapse,
  walkthroughOpen,
  walkthroughStep,
  walkthroughAutoPlay,
  onToggleWalkthrough,
  onSelectWalkthroughStep,
  onToggleWalkthroughAutoPlay,
  catheter,
  onUpdateCatheter,
  onPathProgressChange,
  onApplyPreset,
  organControls,
  onUpdateOrgan,
  assetInfo,
  onSelectAnatomyModel,
  activeCohort,
  onSelectCohort,
  liverEnlargement,
  onLiverEnlargementChange,
  sliceAxis,
  onSliceAxisChange,
  slicePositionMm,
  onSlicePositionChange,
  showIsotherms,
  onToggleIsotherms,
  showHeatmap,
  onToggleHeatmap,
  showCalipers,
  onToggleCalipers,
  showLabels,
  onToggleLabels,
  readings,
  vagalCoverage,
  containment,
  isotherms,
  selectedOrganId,
  onSelectOrgan,
  telemetry,
}) => {
  const [copied, setCopied] = useState(false);

  const selectedReading =
    readings.find((r) => r.id === selectedOrganId) ??
    readings.find((r) => r.zone === 'danger') ??
    readings[0] ??
    null;

  const dangerCount = readings.filter(
    (r) => r.category !== 'target_nerve' && r.zone === 'danger',
  ).length;
  const cautionCount = readings.filter(
    (r) => r.category !== 'target_nerve' && r.zone === 'caution',
  ).length;

  const statusSummaryText =
    containment.status === 'outside_lumen'
      ? '✖ Outside Lumen'
      : dangerCount > 0
        ? `✖ ${dangerCount} Off-Target Danger`
        : cautionCount > 0
          ? `▲ ${cautionCount} Caution`
          : '● Off-Target Safe';

  const statusSummaryClass =
    containment.status === 'outside_lumen' || dangerCount > 0
      ? 'text-rose-400'
      : cautionCount > 0
        ? 'text-amber-400'
        : 'text-emerald-400';

  const containmentBadge =
    containment.status === 'outside_lumen'
      ? { text: '✖ Outside Lumen', cls: 'text-rose-400' }
      : containment.status === 'wall_margin'
        ? { text: '▲ Wall Margin', cls: 'text-amber-400' }
        : { text: '● Inside Lumen', cls: 'text-emerald-400' };

  const balloonDiaMm = (9 + (catheter.inflationPct / 100) * 31).toFixed(0);
  const balloonLenMm = (36 + (catheter.inflationPct / 100) * 4).toFixed(0);

  const sliceRange =
    sliceAxis === 'axial'
      ? { min: 40, max: 185, label: 'Superior-Inferior (Y)' }
      : sliceAxis === 'coronal'
        ? { min: 15, max: 165, label: 'Anterior-Posterior (Z)' }
        : { min: -40, max: 185, label: 'Right-Left (X)' };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(telemetry, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(telemetry, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `blizzard-${activeCohort.id}-${Math.round(catheter.freezeTimeSec)}s.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const organOrder: OrganId[] = [
    'vagus_anterior',
    'vagus_posterior',
    'diaphragm',
    'phrenic_l',
    'spleen',
    'pancreas',
    'esophagus',
    'kidney_l',
    'liver',
    'celiac_plexus',
    'stomach',
    'vessels',
    'gallbladder',
    'kidney_r',
    'heart',
  ];

  return (
    <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-30 w-[min(1140px,96vw)] flex flex-col items-center pointer-events-none">
      {/* Compact 5-Step Guided Procedure Walkthrough Bar (above bottom dock) */}
      {walkthroughOpen && !collapsed && (
        <ProcedureWalkthroughBar
          activeStepIndex={walkthroughStep}
          autoPlay={walkthroughAutoPlay}
          onSelectStep={onSelectWalkthroughStep}
          onToggleAutoPlay={onToggleWalkthroughAutoPlay}
          onClose={onToggleWalkthrough}
        />
      )}

      {/* Top collapse/expand handle + quiet inline clinical telemetry summary */}
      <div className="pointer-events-auto flex items-center gap-3.5 px-3.5 py-1 bg-[#0C121E]/96 border border-b-0 border-slate-800 rounded-t-md text-xs">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="inline-flex items-center gap-1.5 text-slate-300 hover:text-sky-300 font-medium transition-colors cursor-pointer whitespace-nowrap"
        >
          {collapsed ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
          {collapsed ? 'Show Controls (H)' : 'Hide Controls (H)'}
        </button>

        <span className="text-slate-700" aria-hidden="true">
          |
        </span>

        <button
          type="button"
          onClick={onToggleWalkthrough}
          className={`inline-flex items-center gap-1 font-medium transition-colors cursor-pointer whitespace-nowrap ${
            walkthroughOpen
              ? 'text-sky-300'
              : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          <ListChecks className="w-3.5 h-3.5" />
          5-Step Demo
        </button>

        <span className="hidden sm:inline text-slate-700" aria-hidden="true">
          |
        </span>

        <div className="hidden sm:flex items-center gap-3 font-mono text-[11px] tabular-nums">
          <span className={statusSummaryClass}>{statusSummaryText}</span>
          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className="text-sky-300">
            ◆ Vagal Band {vagalCoverage.coveragePct}%
          </span>
          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className={containmentBadge.cls}>{containmentBadge.text}</span>
          <span className="text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className="text-slate-300">
            {balloonDiaMm}×{balloonLenMm} mm · {Math.round(catheter.freezeTimeSec)}s
          </span>
        </div>
      </div>

      {/* Collapsible Unified Clinical Dock */}
      {!collapsed && (
        <div className="pointer-events-auto w-full bg-[#0C121E]/96 border border-slate-800 rounded-md shadow-2xl overflow-hidden">
          {/* Tab Strip */}
          <div className="flex items-center justify-between gap-4 px-4 py-2 border-b border-slate-800 bg-[#090E18]">
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'catheter', label: 'Catheter & Cryo' },
                  { id: 'anatomy', label: 'Anatomy & Slices' },
                  { id: 'distances', label: 'Distances & Curve' },
                  { id: 'report', label: 'Cohort & Report' },
                ] as Array<{ id: DockTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTabChange(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    activeTab === tab.id
                      ? 'bg-sky-500/15 text-sky-300 border border-sky-500/40'
                      : 'text-slate-400 hover:text-slate-100 border border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Viewport overlay toggles */}
            <div className="hidden md:flex items-center gap-4 text-xs text-slate-400">
              <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-slate-200 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showHeatmap}
                  onChange={onToggleHeatmap}
                  className="accent-sky-400"
                />
                Heatmap
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-slate-200 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showIsotherms}
                  onChange={onToggleIsotherms}
                  className="accent-sky-400"
                />
                Isotherms
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-slate-200 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showCalipers}
                  onChange={onToggleCalipers}
                  className="accent-sky-400"
                />
                Calipers
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-slate-200 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showLabels}
                  onChange={onToggleLabels}
                  className="accent-sky-400"
                />
                Labels
              </label>
            </div>
          </div>

          {/* Tab Body */}
          <div className="p-4">
            {/* TAB 1: CATHETER & CRYO */}
            {activeTab === 'catheter' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Column 1: Placement & Gizmo */}
                <div className="lg:col-span-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">
                      Balloon Placement & 3D Gizmo
                    </span>
                    <div className="flex items-center gap-1 bg-[#070B12] p-0.5 border border-slate-800 rounded">
                      {(
                        [
                          { id: 'off', label: 'Orbit', icon: null },
                          { id: 'translate', label: 'Move', icon: Move },
                          { id: 'rotate', label: 'Rotate', icon: RotateCw },
                        ] as Array<{
                          id: GizmoMode;
                          label: string;
                          icon: React.ComponentType<{ className?: string }> | null;
                        }>
                      ).map((m) => {
                        const Icon = m.icon;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => onUpdateCatheter({ gizmoMode: m.id })}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                              catheter.gizmoMode === m.id
                                ? 'bg-sky-500 text-slate-950'
                                : 'text-slate-400 hover:text-slate-100'
                            }`}
                          >
                            {Icon && <Icon className="w-3 h-3" />}
                            {m.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Cardia-Fundus Path */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-400">Cardia–Fundus Spline</span>
                      <span className="font-mono tabular-nums text-sky-300">
                        {Math.round(catheter.pathProgress * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={catheter.pathProgress}
                      onChange={(e) => onPathProgressChange(parseFloat(e.target.value))}
                      className="w-full clinical-slider"
                    />
                  </div>

                  {/* Balloon Inflation */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-400">Balloon Inflation</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {Math.round(catheter.inflationPct)}% · {balloonDiaMm}×{balloonLenMm} mm
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={catheter.inflationPct}
                      onChange={(e) =>
                        onUpdateCatheter({ inflationPct: parseFloat(e.target.value) })
                      }
                      className="w-full clinical-slider"
                    />
                  </div>

                  {/* Fine X / Y / Z mm coordinates */}
                  <div className="grid grid-cols-3 gap-2.5 pt-0.5">
                    {(
                      [
                        { idx: 0, label: 'Med-Lat (X)', min: 35, max: 145 },
                        { idx: 1, label: 'Inf-Sup (Y)', min: 85, max: 168 },
                        { idx: 2, label: 'Post-Ant (Z)', min: 55, max: 135 },
                      ] as const
                    ).map((axis) => (
                      <div key={axis.label} className="space-y-1">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-slate-400">{axis.label}</span>
                          <span className="font-mono tabular-nums text-slate-300">
                            {catheter.positionMm[axis.idx].toFixed(0)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={axis.min}
                          max={axis.max}
                          step={0.5}
                          value={catheter.positionMm[axis.idx]}
                          onChange={(e) => {
                            const nextPos: [number, number, number] = [...catheter.positionMm];
                            nextPos[axis.idx] = parseFloat(e.target.value);
                            onUpdateCatheter({ positionMm: nextPos });
                          }}
                          className="w-full clinical-slider"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                {/* Column 2: Cryo-Freezing Timer 0-360s */}
                <div className="lg:col-span-4 space-y-3 lg:border-l lg:border-slate-800 lg:pl-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">
                      Cryo-Freezing Cycle (0–360 s)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateCatheter({ isFreezing: !catheter.isFreezing })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-sky-500 hover:bg-sky-400 text-slate-950 rounded transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {catheter.isFreezing ? (
                          <>
                            <Pause className="w-3 h-3" /> Pause
                          </>
                        ) : (
                          <>
                            <Play className="w-3 h-3" /> Freeze
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateCatheter({ freezeTimeSec: 0, isFreezing: false })
                        }
                        className="p-1 text-slate-400 hover:text-slate-100 border border-slate-700 rounded cursor-pointer"
                        title="Reset freeze timer to 0 s"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-baseline justify-between">
                      <div className="font-mono tabular-nums">
                        <span className="text-xl font-semibold text-sky-300">
                          {Math.round(catheter.freezeTimeSec)}
                        </span>
                        <span className="text-xs text-slate-400 ml-1">s / 360 s</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] font-mono">
                        {[0, 180, 360].map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() =>
                              onUpdateCatheter({ freezeTimeSec: t, isFreezing: false })
                            }
                            className={`px-1.5 py-0.5 rounded border cursor-pointer transition-colors ${
                              Math.round(catheter.freezeTimeSec) === t
                                ? 'border-sky-500 text-sky-300 bg-sky-500/10'
                                : 'border-slate-800 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {t}s
                          </button>
                        ))}
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={360}
                      step={1}
                      value={catheter.freezeTimeSec}
                      onChange={(e) =>
                        onUpdateCatheter({
                          freezeTimeSec: parseFloat(e.target.value),
                          isFreezing: false,
                        })
                      }
                      className="w-full clinical-slider"
                    />
                  </div>

                  {/* Live radial isotherm depth + vagal coverage readout */}
                  <div className="grid grid-cols-4 gap-1.5 text-center bg-[#070B12] border border-slate-800 rounded p-2">
                    <div>
                      <div className="text-[10px] text-slate-400">-40 °C</div>
                      <div className="font-mono tabular-nums text-xs font-semibold text-sky-400 mt-0.5">
                        {isotherms.rNeg40C.toFixed(1)}mm
                      </div>
                    </div>
                    <div className="border-l border-slate-800">
                      <div className="text-[10px] text-slate-400">-20 °C</div>
                      <div className="font-mono tabular-nums text-xs font-semibold text-sky-300 mt-0.5">
                        {isotherms.rNeg20C.toFixed(1)}mm
                      </div>
                    </div>
                    <div className="border-l border-slate-800">
                      <div className="text-[10px] text-slate-400">0 °C</div>
                      <div className="font-mono tabular-nums text-xs font-semibold text-slate-200 mt-0.5">
                        {isotherms.r0C.toFixed(1)}mm
                      </div>
                    </div>
                    <div className="border-l border-slate-800">
                      <div className="text-[10px] text-slate-400">Coverage</div>
                      <div className="font-mono tabular-nums text-xs font-semibold text-sky-300 mt-0.5">
                        {vagalCoverage.coveragePct}%
                      </div>
                    </div>
                  </div>
                </div>

                {/* Column 3: Clinical Scenarios */}
                <div className="lg:col-span-3 space-y-2 lg:border-l lg:border-slate-800 lg:pl-5">
                  <span className="text-xs font-semibold text-slate-200 block">
                    Clinical Scenarios
                  </span>
                  <div className="grid grid-cols-2 lg:grid-cols-1 gap-1.5">
                    {CLINICAL_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => onApplyPreset(preset)}
                        className="text-left px-2.5 py-1.5 bg-[#070B12] hover:bg-slate-800/80 border border-slate-800 hover:border-sky-500/50 rounded transition-colors cursor-pointer"
                        title={preset.description}
                      >
                        <div className="text-xs font-medium text-slate-200 truncate">
                          {preset.label}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: ANATOMY, MODEL SELECTOR & CT SLICES */}
            {activeTab === 'anatomy' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left: Model Selector + Liver Variability + CT Slicer */}
                <div className="lg:col-span-4 space-y-3">
                  {/* Active 3D Anatomy Model Selector */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-200">
                        Anatomy Model Source
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {assetInfo.models.length} loaded
                      </span>
                    </div>
                    <select
                      value={assetInfo.activeModelId}
                      onChange={(e) => onSelectAnatomyModel(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-[#070B12] border border-slate-800 focus:border-sky-500 rounded text-slate-200 outline-none cursor-pointer"
                    >
                      {assetInfo.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Left Liver Lobe Variability (Works on both Procedural & Real Loaded Liver) */}
                  <div className="space-y-1 pt-2 border-t border-slate-800">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-200">
                        Left Liver Lobe Morph
                      </span>
                      <span className="font-mono tabular-nums text-sky-300">
                        {liverEnlargement < 0.35
                          ? 'Normal (>5 cm)'
                          : liverEnlargement < 0.75
                            ? 'Moderate'
                            : 'Enlarged (≤5 cm)'}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={liverEnlargement}
                      onChange={(e) =>
                        onLiverEnlargementChange(parseFloat(e.target.value))
                      }
                      className="w-full clinical-slider"
                    />
                  </div>

                  {/* CT Cross-Section Slicer (3D Solid Caps + 2D CT Inset) */}
                  <div className="space-y-1.5 pt-2 border-t border-slate-800">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-200">
                        CT Slice Plane (3D + 2D)
                      </span>
                      <div className="flex items-center gap-1 bg-[#070B12] p-0.5 border border-slate-800 rounded">
                        {(['none', 'axial', 'coronal', 'sagittal'] as SliceAxis[]).map(
                          (axis) => (
                            <button
                              key={axis}
                              type="button"
                              onClick={() => onSliceAxisChange(axis)}
                              className={`px-2 py-0.5 text-[11px] font-medium capitalize rounded transition-colors cursor-pointer ${
                                sliceAxis === axis
                                  ? 'bg-sky-500 text-slate-950'
                                  : 'text-slate-400 hover:text-slate-100'
                              }`}
                            >
                              {axis === 'none' ? 'Off' : axis}
                            </button>
                          ),
                        )}
                      </div>
                    </div>

                    {sliceAxis !== 'none' && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-slate-400">{sliceRange.label}</span>
                          <span className="font-mono tabular-nums text-sky-300">
                            {slicePositionMm.toFixed(0)} mm
                          </span>
                        </div>
                        <input
                          type="range"
                          min={sliceRange.min}
                          max={sliceRange.max}
                          step={1}
                          value={slicePositionMm}
                          onChange={(e) =>
                            onSlicePositionChange(parseFloat(e.target.value))
                          }
                          className="w-full clinical-slider"
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Right: Organ Visibility & Opacity Matrix */}
                <div className="lg:col-span-8 lg:border-l lg:border-slate-800 lg:pl-5">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-slate-200">
                      Upper Abdominal Organs & Nerves
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Toggle visibility or fade individual structures
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 max-h-[168px] overflow-y-auto clinical-scroll pr-1">
                    {organOrder.map((id) => {
                      const o = organControls[id];
                      return (
                        <div
                          key={id}
                          className="flex items-center gap-2 py-1 border-b border-slate-800/60"
                        >
                          <button
                            type="button"
                            onClick={() => onUpdateOrgan(id, { visible: !o.visible })}
                            className={`p-1 rounded transition-colors cursor-pointer shrink-0 ${
                              o.visible
                                ? 'text-slate-200 hover:text-sky-300'
                                : 'text-slate-600 hover:text-slate-400'
                            }`}
                            aria-label={`Toggle ${o.label}`}
                          >
                            {o.visible ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <span
                            className="w-2 h-2 rounded-xs shrink-0"
                            style={{ backgroundColor: o.colorHex }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1">
                              <span
                                className={`text-[11px] truncate ${
                                  o.visible ? 'text-slate-200' : 'text-slate-500'
                                }`}
                              >
                                {o.shortLabel}
                              </span>
                              <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                                {Math.round(o.opacity * 100)}%
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0.1}
                              max={1}
                              step={0.05}
                              disabled={!o.visible}
                              value={o.opacity}
                              onChange={(e) =>
                                onUpdateOrgan(id, {
                                  opacity: parseFloat(e.target.value),
                                })
                              }
                              className="w-full clinical-slider opacity-80 disabled:opacity-30"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: DISTANCES, VAGAL COVERAGE & EMPIRICAL CRYO CURVE */}
            {activeTab === 'distances' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-6 space-y-2">
                  {/* Target Vagal Coverage % & Stomach Containment Bar */}
                  <div className="flex items-center justify-between gap-3 px-2.5 py-1.5 bg-[#070B12] border border-slate-800 rounded text-xs">
                    <div className="flex items-center gap-2 font-mono tabular-nums">
                      <span className="text-slate-400">Vagal Band ≤-20°C:</span>
                      <span className="font-semibold text-sky-300">
                        {vagalCoverage.coveragePct}%
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className="text-slate-400">
                        Mean {vagalCoverage.meanBandTempC.toFixed(1)}°C
                      </span>
                    </div>
                    <span className={`font-mono text-[11px] ${containmentBadge.cls}`}>
                      {containmentBadge.text}
                    </span>
                  </div>

                  {/* Surface-to-Surface Clearance Table */}
                  <div className="max-h-[162px] overflow-y-auto clinical-scroll border border-slate-800 rounded bg-[#070B12]">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-[#0F1623] text-[11px] text-slate-400 border-b border-slate-800">
                        <tr>
                          <th className="py-1.5 px-2.5 font-medium">Structure</th>
                          <th className="py-1.5 px-2 font-medium text-right">Distance</th>
                          <th className="py-1.5 px-2 font-medium text-right">Est. Temp</th>
                          <th className="py-1.5 px-2.5 font-medium text-right">Zone</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {readings.map((r) => {
                          const z = zoneDisplay(r.zone);
                          const isSelected = r.id === selectedOrganId;
                          return (
                            <tr
                              key={r.id}
                              onClick={() => onSelectOrgan(isSelected ? null : r.id)}
                              className={`cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-sky-500/15'
                                  : 'hover:bg-slate-800/50'
                              }`}
                            >
                              <td className="py-1.5 px-2.5 text-slate-200 font-medium">
                                <span>{r.label}</span>
                                {r.category !== 'target_nerve' && r.within5Cm && (
                                  <span className="text-[10px] text-slate-500 ml-1.5">
                                    ≤5 cm
                                  </span>
                                )}
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono tabular-nums text-slate-200">
                                {r.distanceMm.toFixed(1)} mm
                              </td>
                              <td className="py-1.5 px-2 text-right font-mono tabular-nums text-slate-300">
                                {r.estimatedTempC >= 0 ? '+' : ''}
                                {r.estimatedTempC.toFixed(1)} °C
                              </td>
                              <td
                                className={`py-1.5 px-2.5 text-right font-mono text-[11px] whitespace-nowrap ${z.textClass}`}
                              >
                                {z.glyph} {z.label}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Empirical Cryo-Freezing Curve SVG */}
                <div className="lg:col-span-6 lg:border-l lg:border-slate-800 lg:pl-5">
                  <CryoCurveChart
                    freezeTimeSec={catheter.freezeTimeSec}
                    inflationPct={catheter.inflationPct}
                    selectedReading={selectedReading}
                    onScrubTime={(t) =>
                      onUpdateCatheter({ freezeTimeSec: t, isFreezing: false })
                    }
                  />
                </div>
              </div>
            )}

            {/* TAB 4: SYNTHETIC PATIENT COHORT & ADAPTION LABS BRIEFING */}
            {activeTab === 'report' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left: 5-Case Synthetic Patient Cohort Switcher + Deterministic Briefing */}
                <div className="lg:col-span-6 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">
                      Synthetic Patient Cohort Stress Cases
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {activeCohort.bmiLabel}
                    </span>
                  </div>

                  <div className="grid grid-cols-5 gap-1.5">
                    {COHORT_LIST.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => onSelectCohort(c.id)}
                        className={`px-2 py-1.5 text-[11px] font-medium rounded border text-center transition-colors cursor-pointer truncate ${
                          activeCohort.id === c.id
                            ? 'bg-sky-500/15 border-sky-400 text-sky-300'
                            : 'bg-[#070B12] border-slate-800 text-slate-400 hover:text-slate-100'
                        }`}
                        title={c.clinicalSummary}
                      >
                        {c.shortLabel}
                      </button>
                    ))}
                  </div>

                  {/* Deterministic Clinical Assessment Bullets */}
                  <div className="space-y-1.5 text-xs text-slate-300 leading-relaxed max-h-[120px] overflow-y-auto clinical-scroll pr-1 pt-1">
                    {telemetry.summaryBullets.map((b, i) => (
                      <p key={i} className="text-slate-300">
                        {i + 1}. {b}
                      </p>
                    ))}
                  </div>
                </div>

                {/* Right: Adaption Labs Structured Briefing & Browser Telemetry API */}
                <div className="lg:col-span-6 lg:border-l lg:border-slate-800 lg:pl-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-200">
                      Adaption Labs Clinical Briefing & API
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleCopyJson}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-sky-500 hover:bg-sky-400 text-slate-950 rounded transition-colors cursor-pointer"
                      >
                        {copied ? (
                          <>
                            <Check className="w-3 h-3" /> Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" /> Copy JSON
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadJson}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded transition-colors cursor-pointer"
                      >
                        <Download className="w-3 h-3" /> Export
                      </button>
                    </div>
                  </div>

                  {/* Compact Live KPI Summary for Sponsor Track */}
                  <div className="grid grid-cols-3 gap-2 text-center bg-[#070B12] border border-slate-800 rounded p-2">
                    <div>
                      <div className="text-[10px] text-slate-400">Vagal Coverage</div>
                      <div className="font-mono tabular-nums text-xs font-semibold text-sky-300 mt-0.5">
                        {vagalCoverage.coveragePct}%
                      </div>
                    </div>
                    <div className="border-x border-slate-800">
                      <div className="text-[10px] text-slate-400">Containment</div>
                      <div className={`font-mono text-xs font-semibold mt-0.5 ${containmentBadge.cls}`}>
                        {containment.status === 'contained'
                          ? 'Inside'
                          : containment.status === 'wall_margin'
                            ? 'Margin'
                            : 'Outside'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">Risk Verdict</div>
                      <div className={`font-mono text-xs font-semibold mt-0.5 capitalize ${statusSummaryClass}`}>
                        {telemetry.overallStatus}
                      </div>
                    </div>
                  </div>

                  {/* Live Structured JSON Schema Preview + JS Event Hook */}
                  <pre className="h-[88px] overflow-auto clinical-scroll p-2 bg-[#070B12] border border-slate-800 rounded text-[10px] font-mono text-slate-400 leading-snug select-text">
                    {JSON.stringify(
                      {
                        activeAnatomyModel: telemetry.activeAnatomyModel,
                        cohort: telemetry.cohort.id,
                        overallStatus: telemetry.overallStatus,
                        targetMetrics: telemetry.targetMetrics,
                        isothermsMm: telemetry.isothermsMm,
                        closestStructures: telemetry.structures.slice(0, 4).map((s) => ({
                          id: s.id,
                          mm: s.distanceMm,
                          tempC: s.estimatedTempC,
                          zone: s.zone,
                        })),
                      },
                      null,
                      2,
                    )}
                  </pre>

                  <div className="text-[10px] font-mono text-slate-500 flex items-center justify-between">
                    <span>window.__BLIZZARD_TELEMETRY__</span>
                    <span>Event: blizzard:telemetry</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

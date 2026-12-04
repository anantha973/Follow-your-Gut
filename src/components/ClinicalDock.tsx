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
  Send,
  Check,
} from 'lucide-react';
import type {
  CatheterState,
  ClinicalPreset,
  DockTab,
  GizmoMode,
  IsothermRadiiMm,
  OrganControlState,
  OrganId,
  ProximityReading,
  SliceAxis,
  TelemetrySnapshot,
} from '../types/clinical';
import { CLINICAL_PRESETS } from '../engine/clinicalPresets';
import { CryoCurveChart } from './CryoCurveChart';

interface ClinicalDockProps {
  activeTab: DockTab;
  onTabChange: (tab: DockTab) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  catheter: CatheterState;
  onUpdateCatheter: (patch: Partial<CatheterState>) => void;
  onPathProgressChange: (progress: number) => void;
  onApplyPreset: (preset: ClinicalPreset) => void;
  organControls: Record<OrganId, OrganControlState>;
  onUpdateOrgan: (id: OrganId, patch: Partial<OrganControlState>) => void;
  liverEnlargement: number;
  onLiverEnlargementChange: (val: number) => void;
  sliceAxis: SliceAxis;
  onSliceAxisChange: (axis: SliceAxis) => void;
  slicePositionMm: number;
  onSlicePositionChange: (mm: number) => void;
  showIsotherms: boolean;
  onToggleIsotherms: () => void;
  showCalipers: boolean;
  onToggleCalipers: () => void;
  showLabels: boolean;
  onToggleLabels: () => void;
  readings: ProximityReading[];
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
  catheter,
  onUpdateCatheter,
  onPathProgressChange,
  onApplyPreset,
  organControls,
  onUpdateOrgan,
  liverEnlargement,
  onLiverEnlargementChange,
  sliceAxis,
  onSliceAxisChange,
  slicePositionMm,
  onSlicePositionChange,
  showIsotherms,
  onToggleIsotherms,
  showCalipers,
  onToggleCalipers,
  showLabels,
  onToggleLabels,
  readings,
  isotherms,
  selectedOrganId,
  onSelectOrgan,
  telemetry,
}) => {
  const [copied, setCopied] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookStatus, setWebhookStatus] = useState<{
    kind: 'idle' | 'sending' | 'ok' | 'err';
    msg: string;
  }>({ kind: 'idle', msg: '' });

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
  const ablatedVagalCount = readings.filter(
    (r) => r.category === 'target_nerve' && r.zone === 'target_ablated',
  ).length;

  const statusSummaryText =
    dangerCount > 0
      ? `✖ ${dangerCount} Off-Target Danger`
      : cautionCount > 0
        ? `▲ ${cautionCount} Proximity Caution`
        : '● All Off-Target Safe';

  const statusSummaryClass =
    dangerCount > 0
      ? 'text-rose-400'
      : cautionCount > 0
        ? 'text-amber-400'
        : 'text-emerald-400';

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
    a.download = `blizzard-cryo-telemetry-${Math.round(catheter.freezeTimeSec)}s.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSendWebhook = async () => {
    const trimmed = webhookUrl.trim();
    if (!trimmed) {
      setWebhookStatus({ kind: 'err', msg: 'Enter an HTTPS endpoint URL first.' });
      return;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        setWebhookStatus({ kind: 'err', msg: 'URL must begin with http:// or https://.' });
        return;
      }
    } catch {
      setWebhookStatus({ kind: 'err', msg: 'Invalid endpoint URL format.' });
      return;
    }

    setWebhookStatus({ kind: 'sending', msg: 'Dispatching telemetry snapshot...' });
    try {
      const res = await fetch(trimmed, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(telemetry),
      });
      if (!res.ok) {
        setWebhookStatus({
          kind: 'err',
          msg: `Endpoint returned HTTP ${res.status}.`,
        });
      } else {
        setWebhookStatus({
          kind: 'ok',
          msg: `Dispatched successfully (HTTP ${res.status}).`,
        });
      }
    } catch (err) {
      setWebhookStatus({
        kind: 'err',
        msg: `Network/CORS blocked (${err instanceof Error ? err.message : 'request failed'}). Use Copy JSON or window.__BLIZZARD_TELEMETRY__.`,
      });
    }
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
    <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-30 w-[min(1120px,96vw)] flex flex-col items-center pointer-events-none">
      {/* Top collapse/expand handle + quiet inline clinical summary */}
      <div className="pointer-events-auto flex items-center gap-4 px-3.5 py-1 bg-[#0C121E]/95 border border-b-0 border-slate-800 rounded-t-md text-xs">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="inline-flex items-center gap-1.5 text-slate-300 hover:text-sky-300 font-medium transition-colors cursor-pointer whitespace-nowrap"
        >
          {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          {collapsed ? 'Show Controls (H)' : 'Hide Controls (H)'}
        </button>

        <span className="text-slate-700" aria-hidden="true">|</span>

        <div className="hidden sm:flex items-center gap-3 font-mono text-[11px] tabular-nums">
          <span className={statusSummaryClass}>{statusSummaryText}</span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="text-sky-300">
            ◆ Vagus {ablatedVagalCount}/2
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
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
                  { id: 'report', label: 'Clinical Report' },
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

            {/* Quick viewport overlay toggles */}
            <div className="hidden md:flex items-center gap-4 text-xs text-slate-400">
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
                3D Calipers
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
                {/* Column 1: Placement & Gizmo (5 cols) */}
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
                        ] as Array<{ id: GizmoMode; label: string; icon: React.ComponentType<{ className?: string }> | null }>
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

                  {/* Balloon Inflation 0..100% (4 cm x 4 cm) */}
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
                        { idx: 1, label: 'Inf-Sup (Y)', min: 85, max: 165 },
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

                {/* Column 2: Cryo-Freezing Timer 0-360s (4 cols) */}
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

                  {/* Live radial isotherm depth readout */}
                  <div className="grid grid-cols-3 gap-2 pt-1 text-center bg-[#070B12] border border-slate-800 rounded p-2">
                    <div>
                      <div className="text-[10px] text-slate-400">-40 °C Core</div>
                      <div className="font-mono tabular-nums text-xs font-semibold text-sky-400 mt-0.5">
                        {isotherms.rNeg40C.toFixed(1)} mm
                      </div>
                    </div>
                    <div className="border-x border-slate-800">
                      <div className="text-[10px] text-slate-400">-20 °C Ablate</div>
                      <div className="font-mono tabular-nums text-xs font-semibold text-sky-300 mt-0.5">
                        {isotherms.rNeg20C.toFixed(1)} mm
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">0 °C Iceball</div>
                      <div className="font-mono tabular-nums text-xs font-semibold text-slate-200 mt-0.5">
                        {isotherms.r0C.toFixed(1)} mm
                      </div>
                    </div>
                  </div>
                </div>

                {/* Column 3: Clinical Demo Scenarios (3 cols) */}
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

            {/* TAB 2: ANATOMY & SLICES */}
            {activeTab === 'anatomy' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left: Variability + CT Cross-Section Slicer (4 cols) */}
                <div className="lg:col-span-4 space-y-4">
                  {/* Anatomical Variability: Normal vs Enlarged Left Liver Lobe */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-200">
                        Left Liver Lobe Variability
                      </span>
                      <span className="font-mono tabular-nums text-sky-300">
                        {liverEnlargement < 0.35
                          ? 'Normal (>5 cm)'
                          : liverEnlargement < 0.75
                            ? 'Mild Enlargement'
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
                    <div className="flex justify-between text-[11px] text-slate-400">
                      <button
                        type="button"
                        onClick={() => onLiverEnlargementChange(0)}
                        className="hover:text-slate-200 cursor-pointer"
                      >
                        Normal Anatomy
                      </button>
                      <button
                        type="button"
                        onClick={() => onLiverEnlargementChange(1)}
                        className="hover:text-amber-300 cursor-pointer"
                      >
                        Enlarged Left Lobe
                      </button>
                    </div>
                  </div>

                  {/* Hardware CT Cross-Section Slicer */}
                  <div className="space-y-2 pt-3 border-t border-slate-800">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-200">
                        CT Cross-Section Plane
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

                {/* Right: Organ Visibility & Opacity Matrix (8 cols) */}
                <div className="lg:col-span-8 lg:border-l lg:border-slate-800 lg:pl-5">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-slate-200">
                      Upper Abdominal Organs & Nerves
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Toggle visibility or fade individual structures
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 max-h-[155px] overflow-y-auto clinical-scroll pr-1">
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

            {/* TAB 3: DISTANCES & EMPIRICAL CRYO CURVE */}
            {activeTab === 'distances' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Surface-to-Surface Proximity Table (6 cols) */}
                <div className="lg:col-span-6">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-semibold text-slate-200">
                      Surface-to-Surface Clearance (Balloon Outer Wall)
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Click row to probe on curve
                    </span>
                  </div>
                  <div className="max-h-[192px] overflow-y-auto clinical-scroll border border-slate-800 rounded bg-[#070B12]">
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

                {/* Empirical Cryo-Freezing Curve SVG (6 cols) */}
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

            {/* TAB 4: CLINICAL REPORT & ADAPTION LABS TELEMETRY HOOK */}
            {activeTab === 'report' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Deterministic Clinical Summary (6 cols) */}
                <div className="lg:col-span-6 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-200">
                      Deterministic Procedural Risk Briefing
                    </span>
                    <span className={`font-mono text-xs font-semibold ${statusSummaryClass}`}>
                      {statusSummaryText}
                    </span>
                  </div>

                  <div className="space-y-2 text-xs text-slate-300 leading-relaxed max-h-[145px] overflow-y-auto clinical-scroll pr-1">
                    {telemetry.summaryBullets.map((b, i) => (
                      <p key={i} className="text-slate-300">
                        {i + 1}. {b}
                      </p>
                    ))}
                  </div>

                  <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400 pt-1 border-t border-slate-800">
                    <span>API Hook: window.__BLIZZARD_TELEMETRY__</span>
                    <span aria-hidden="true">·</span>
                    <span>Source: {telemetry.anatomySource}</span>
                  </div>
                </div>

                {/* Adaption Labs JSON Export & Webhook Hook (6 cols) */}
                <div className="lg:col-span-6 lg:border-l lg:border-slate-800 lg:pl-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-200">
                      Adaption Labs Telemetry Payload & Webhook
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleCopyJson}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded transition-colors cursor-pointer"
                      >
                        {copied ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" /> Copied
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

                  {/* Optional Webhook Dispatcher */}
                  <div className="flex items-center gap-2">
                    <input
                      type="url"
                      value={webhookUrl}
                      onChange={(e) => setWebhookUrl(e.target.value)}
                      placeholder="https://api.adaption.ai/v1/telemetry (optional webhook)"
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-[#070B12] border border-slate-800 focus:border-sky-500 rounded text-slate-200 placeholder:text-slate-600 outline-none"
                    />
                    <button
                      type="button"
                      disabled={webhookStatus.kind === 'sending'}
                      onClick={handleSendWebhook}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 rounded transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Send className="w-3 h-3" />
                      Send
                    </button>
                  </div>

                  {webhookStatus.kind !== 'idle' && (
                    <p
                      className={`text-[11px] font-mono ${
                        webhookStatus.kind === 'ok'
                          ? 'text-emerald-400'
                          : webhookStatus.kind === 'err'
                            ? 'text-rose-400'
                            : 'text-sky-300'
                      }`}
                    >
                      {webhookStatus.msg}
                    </p>
                  )}

                  {/* Compact Live JSON Preview */}
                  <pre className="h-[88px] overflow-auto clinical-scroll p-2 bg-[#070B12] border border-slate-800 rounded text-[10px] font-mono text-slate-400 leading-snug select-text">
                    {JSON.stringify(
                      {
                        overallStatus: telemetry.overallStatus,
                        liverVariant: telemetry.liverVariant,
                        catheter: telemetry.catheter,
                        isothermsMm: telemetry.isothermsMm,
                        closestStructures: telemetry.structures.slice(0, 5).map((s) => ({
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
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

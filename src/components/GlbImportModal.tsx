import React, { useRef, useState } from 'react';
import { Upload, RotateCcw, X, FileBox, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { CustomAssetCalibration, LoadedAssetInfo } from '../types/clinical';
import { DEFAULT_CALIBRATION } from '../engine/clinicalPresets';

interface GlbImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  assetInfo: LoadedAssetInfo;
  assetError: string | null;
  stomachCalibration: CustomAssetCalibration;
  catheterCalibration: CustomAssetCalibration;
  onStomachCalibrationChange: (cal: CustomAssetCalibration) => void;
  onCatheterCalibrationChange: (cal: CustomAssetCalibration) => void;
  onSelectModel: (modelId: string) => void;
  onLoadAbdomen: (file: File) => Promise<void>;
  onLoadStomach: (file: File) => Promise<void>;
  onLoadCatheter: (file: File) => Promise<void>;
  onResetProcedural: () => void;
}

const ACCEPT_CAD = '.glb,.gltf,.stl,.obj';

const CalibrationSliders: React.FC<{
  calibration: CustomAssetCalibration;
  onChange: (cal: CustomAssetCalibration) => void;
}> = ({ calibration, onChange }) => (
  <div className="mt-2.5 pt-2.5 border-t border-slate-800/80 space-y-2">
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-slate-400 font-medium">Alignment & Scale Calibration</span>
      <button
        type="button"
        onClick={() => onChange({ ...DEFAULT_CALIBRATION })}
        className="text-sky-400 hover:text-sky-300 cursor-pointer"
      >
        Reset
      </button>
    </div>
    <div className="grid grid-cols-4 gap-2">
      {(['X', 'Y', 'Z'] as const).map((label, idx) => (
        <div key={label} className="space-y-0.5">
          <div className="flex justify-between text-[10px] font-mono text-slate-400">
            <span>{label}</span>
            <span>{calibration.offsetMm[idx].toFixed(0)}mm</span>
          </div>
          <input
            type="range"
            min={-60}
            max={60}
            step={1}
            value={calibration.offsetMm[idx]}
            onChange={(e) => {
              const next: [number, number, number] = [...calibration.offsetMm];
              next[idx] = parseFloat(e.target.value);
              onChange({ ...calibration, offsetMm: next });
            }}
            className="w-full clinical-slider"
          />
        </div>
      ))}
      <div className="space-y-0.5">
        <div className="flex justify-between text-[10px] font-mono text-slate-400">
          <span>Scale</span>
          <span>{calibration.scale.toFixed(2)}×</span>
        </div>
        <input
          type="range"
          min={0.3}
          max={2.5}
          step={0.05}
          value={calibration.scale}
          onChange={(e) =>
            onChange({ ...calibration, scale: parseFloat(e.target.value) })
          }
          className="w-full clinical-slider"
        />
      </div>
    </div>
  </div>
);

export const GlbImportModal: React.FC<GlbImportModalProps> = ({
  isOpen,
  onClose,
  assetInfo,
  assetError,
  stomachCalibration,
  catheterCalibration,
  onStomachCalibrationChange,
  onCatheterCalibrationChange,
  onSelectModel,
  onLoadAbdomen,
  onLoadStomach,
  onLoadCatheter,
  onResetProcedural,
}) => {
  const abdomenInputRef = useRef<HTMLInputElement | null>(null);
  const stomachInputRef = useRef<HTMLInputElement | null>(null);
  const catheterInputRef = useRef<HTMLInputElement | null>(null);
  const [busySlot, setBusySlot] = useState<'abdomen' | 'stomach' | 'catheter' | null>(null);

  if (!isOpen) return null;

  const handleFile = async (
    slot: 'abdomen' | 'stomach' | 'catheter',
    file: File | undefined,
    handler: (f: File) => Promise<void>,
  ) => {
    if (!file) return;
    setBusySlot(slot);
    try {
      await handler(file);
    } finally {
      setBusySlot(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#070B12]/85 p-4">
      <div className="w-full max-w-2xl bg-[#0F1623] border border-slate-700 rounded-md text-slate-100 shadow-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              3D Anatomy & CAD Asset Manager (.glb / .gltf / .stl / .obj)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Auto-loads /models/abdomen_anatomy.glb when present, or hot-swap STL/OBJ/GLB anatomy and Sedivention CAD prototypes.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800 rounded transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto clinical-scroll">
          {assetError && (
            <div className="flex items-start gap-2.5 p-3 bg-rose-950/50 border border-rose-800/80 rounded text-xs text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{assetError}</span>
            </div>
          )}

          {/* Active Anatomy Model Selector */}
          <div className="p-3.5 bg-[#0A101B] border border-slate-800 rounded space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                Active Upper Abdomen Anatomy Model
              </span>
              <span className="text-[11px] font-mono text-slate-400">
                {assetInfo.autoFetchState === 'loaded'
                  ? 'Default GLB loaded'
                  : assetInfo.autoFetchState === 'loading'
                    ? 'Checking /models/abdomen_anatomy.glb...'
                    : 'Procedural fallback active'}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {assetInfo.models.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectModel(m.id)}
                  className={`px-2.5 py-1.5 text-xs rounded border transition-colors cursor-pointer ${
                    assetInfo.activeModelId === m.id
                      ? 'bg-sky-500/15 border-sky-400 text-sky-300 font-medium'
                      : 'bg-[#070B12] border-slate-800 text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Slot 1: Full Abdomen Asset */}
          <div className="flex items-center justify-between gap-4 p-3.5 bg-[#0A101B] border border-slate-800 rounded">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <FileBox className="w-4 h-4 text-sky-400 shrink-0" />
                <span className="text-xs font-semibold text-slate-100">
                  Add Upper Abdomen Model (.glb / .stl / .obj)
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Isolates Object_63 / frame_0 at 1 mm scale, patches localized PBR thermal heatmap shaders, and keeps procedural diaphragm & nerves.
              </p>
              {assetInfo.mappedNodes.length > 0 && (
                <div className="flex items-center gap-1.5 text-[11px] font-mono text-emerald-400 mt-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    Active mapped organ nodes: {assetInfo.mappedNodes.length}
                  </span>
                </div>
              )}
            </div>
            <div className="shrink-0">
              <input
                ref={abdomenInputRef}
                type="file"
                accept={ACCEPT_CAD}
                className="hidden"
                onChange={(e) =>
                  handleFile('abdomen', e.target.files?.[0], onLoadAbdomen)
                }
              />
              <button
                type="button"
                disabled={busySlot !== null}
                onClick={() => abdomenInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 rounded transition-colors cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                {busySlot === 'abdomen' ? 'Parsing...' : 'Add Model'}
              </button>
            </div>
          </div>

          {/* Slot 2: Sedivention Dedicated Stomach CAD */}
          <div className="p-3.5 bg-[#0A101B] border border-slate-800 rounded">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <span className="text-xs font-semibold text-slate-100">
                  Dedicated Stomach CAD (.glb / .stl / .obj)
                </span>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Replaces procedural stomach, auto-refreshes distance & containment engine, and enables alignment calibration below.
                </p>
                {assetInfo.stomachAssetName && (
                  <p className="text-[11px] font-mono text-emerald-400 mt-1 truncate">
                    Active: {assetInfo.stomachAssetName}
                  </p>
                )}
              </div>
              <div className="shrink-0">
                <input
                  ref={stomachInputRef}
                  type="file"
                  accept={ACCEPT_CAD}
                  className="hidden"
                  onChange={(e) =>
                    handleFile('stomach', e.target.files?.[0], onLoadStomach)
                  }
                />
                <button
                  type="button"
                  disabled={busySlot !== null}
                  onClick={() => stomachInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 border border-slate-700 rounded transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {busySlot === 'stomach' ? 'Parsing...' : 'Load CAD'}
                </button>
              </div>
            </div>
            {assetInfo.stomachAssetName && (
              <CalibrationSliders
                calibration={stomachCalibration}
                onChange={onStomachCalibrationChange}
              />
            )}
          </div>

          {/* Slot 3: Sedivention Cryocatheter CAD */}
          <div className="p-3.5 bg-[#0A101B] border border-slate-800 rounded">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <span className="text-xs font-semibold text-slate-100">
                  Sedivention Cryocatheter Prototype (.glb / .stl / .obj)
                </span>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Mounts custom CAD cryocatheter onto the 3D gizmo and dynamic thermal isotherm shells.
                </p>
                {assetInfo.catheterAssetName && (
                  <p className="text-[11px] font-mono text-emerald-400 mt-1 truncate">
                    Active: {assetInfo.catheterAssetName}
                  </p>
                )}
              </div>
              <div className="shrink-0">
                <input
                  ref={catheterInputRef}
                  type="file"
                  accept={ACCEPT_CAD}
                  className="hidden"
                  onChange={(e) =>
                    handleFile('catheter', e.target.files?.[0], onLoadCatheter)
                  }
                />
                <button
                  type="button"
                  disabled={busySlot !== null}
                  onClick={() => catheterInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-100 border border-slate-700 rounded transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {busySlot === 'catheter' ? 'Parsing...' : 'Load CAD'}
                </button>
              </div>
            </div>
            {assetInfo.catheterAssetName && (
              <CalibrationSliders
                calibration={catheterCalibration}
                onChange={onCatheterCalibrationChange}
              />
            )}
          </div>
        </div>

        <div className="flex items-center justify-between px-5 py-3 border-t border-slate-800 bg-[#0A101B]/60">
          <button
            type="button"
            onClick={onResetProcedural}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset to Procedural Baseline
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

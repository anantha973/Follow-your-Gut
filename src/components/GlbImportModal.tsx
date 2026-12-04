import React, { useRef, useState } from 'react';
import { Upload, RotateCcw, X, FileBox, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { LoadedAssetInfo } from '../types/clinical';

interface GlbImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  assetInfo: LoadedAssetInfo;
  assetError: string | null;
  onLoadAbdomen: (file: File) => Promise<void>;
  onLoadStomach: (file: File) => Promise<void>;
  onLoadCatheter: (file: File) => Promise<void>;
  onResetProcedural: () => void;
}

export const GlbImportModal: React.FC<GlbImportModalProps> = ({
  isOpen,
  onClose,
  assetInfo,
  assetError,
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
      <div className="w-full max-w-xl bg-[#0F1623] border border-slate-700 rounded-md text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              3D Anatomy & CAD Asset Loader (.glb)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Drop or select UMCG abdomen_anatomy.glb or standalone Sedivention stomach & catheter models.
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

        <div className="p-5 space-y-3.5">
          {assetError && (
            <div className="flex items-start gap-2.5 p-3 bg-rose-950/50 border border-rose-800/80 rounded text-xs text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{assetError}</span>
            </div>
          )}

          {/* Slot 1: Full UMCG Abdomen GLB */}
          <div className="flex items-center justify-between gap-4 p-3.5 bg-[#0A101B] border border-slate-800 rounded">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <FileBox className="w-4 h-4 text-sky-400 shrink-0" />
                <span className="text-xs font-semibold text-slate-100">
                  UMCG Upper Abdomen (abdomen_anatomy.glb)
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Isolates Object_63 / frame_0 at 1 mm scale, hides frame_1 & Labels, keeps procedural diaphragm and vagal/phrenic nerves.
              </p>
              {assetInfo.abdomenGlbName && (
                <div className="flex items-center gap-1.5 text-[11px] font-mono text-emerald-400 mt-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    Loaded: {assetInfo.abdomenGlbName} ({assetInfo.mappedNodes.length} organ nodes)
                  </span>
                </div>
              )}
            </div>
            <div className="shrink-0">
              <input
                ref={abdomenInputRef}
                type="file"
                accept=".glb,.gltf"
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
                {busySlot === 'abdomen' ? 'Parsing...' : 'Load GLB'}
              </button>
            </div>
          </div>

          {/* Slot 2: Sedivention Separate Stomach GLB */}
          <div className="flex items-center justify-between gap-4 p-3.5 bg-[#0A101B] border border-slate-800 rounded">
            <div className="min-w-0">
              <span className="text-xs font-semibold text-slate-100">
                Dedicated Stomach Mesh (Optional Override)
              </span>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Replaces procedural translucent stomach while keeping cardia–fundus ablation alignment.
              </p>
              {assetInfo.stomachGlbName && (
                <p className="text-[11px] font-mono text-emerald-400 mt-1 truncate">
                  Active: {assetInfo.stomachGlbName}
                </p>
              )}
            </div>
            <div className="shrink-0">
              <input
                ref={stomachInputRef}
                type="file"
                accept=".glb,.gltf"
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
                {busySlot === 'stomach' ? 'Parsing...' : 'Select File'}
              </button>
            </div>
          </div>

          {/* Slot 3: Sedivention Cryocatheter CAD GLB */}
          <div className="flex items-center justify-between gap-4 p-3.5 bg-[#0A101B] border border-slate-800 rounded">
            <div className="min-w-0">
              <span className="text-xs font-semibold text-slate-100">
                Sedivention Cryocatheter Prototype (.glb)
              </span>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Mounts custom CAD cryocatheter onto the 3D gizmo and dynamic thermal isotherm shells.
              </p>
              {assetInfo.catheterGlbName && (
                <p className="text-[11px] font-mono text-emerald-400 mt-1 truncate">
                  Active: {assetInfo.catheterGlbName}
                </p>
              )}
            </div>
            <div className="shrink-0">
              <input
                ref={catheterInputRef}
                type="file"
                accept=".glb,.gltf"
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
                {busySlot === 'catheter' ? 'Parsing...' : 'Select File'}
              </button>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between px-5 py-3 border-t border-slate-800 bg-[#0A101B]/60">
          <button
            type="button"
            onClick={onResetProcedural}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-100 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Restore Built-in Millimeter Anatomy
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

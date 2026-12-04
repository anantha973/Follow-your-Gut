import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import type {
  CameraPreset,
  CatheterState,
  ClinicalPreset,
  DockTab,
  LoadedAssetInfo,
  OrganControlState,
  OrganId,
  ProximityReading,
  SliceAxis,
} from './types/clinical';
import {
  INITIAL_CATHETER_STATE,
  INITIAL_ORGAN_CONTROLS,
  sampleCatheterPoseOnPath,
} from './engine/clinicalPresets';
import { computeIsothermRadiiMm } from './engine/cryoPhysics';
import { buildTelemetrySnapshot } from './engine/telemetryBuilder';
import {
  AnatomyViewport,
  type ViewportAssetLoaderRef,
} from './components/AnatomyViewport';
import { ClinicalDock } from './components/ClinicalDock';
import { GlbImportModal } from './components/GlbImportModal';

export default function App() {
  const [catheter, setCatheter] = useState<CatheterState>(INITIAL_CATHETER_STATE);
  const [organControls, setOrganControls] =
    useState<Record<OrganId, OrganControlState>>(INITIAL_ORGAN_CONTROLS);
  const [liverEnlargement, setLiverEnlargement] = useState(0);

  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('surgical');
  const [cameraTriggerId, setCameraTriggerId] = useState(0);
  const [sliceAxis, setSliceAxis] = useState<SliceAxis>('none');
  const [slicePositionMm, setSlicePositionMm] = useState(134);

  const [showIsotherms, setShowIsotherms] = useState(true);
  const [showCalipers, setShowCalipers] = useState(true);
  const [showLabels, setShowLabels] = useState(true);

  const [activeTab, setActiveTab] = useState<DockTab>('catheter');
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [selectedOrganId, setSelectedOrganId] = useState<OrganId | null>(null);
  const [readings, setReadings] = useState<ProximityReading[]>([]);

  const [glbModalOpen, setGlbModalOpen] = useState(false);
  const [assetError, setAssetError] = useState<string | null>(null);
  const [assetInfo, setAssetInfo] = useState<LoadedAssetInfo>({
    abdomenGlbName: null,
    stomachGlbName: null,
    catheterGlbName: null,
    mappedNodes: [],
  });

  const loaderRef = useRef<ViewportAssetLoaderRef | null>(null);

  // Cryo-freezing playback timer (10x clinical speed so 360 s completes smoothly in ~36 s demo)
  useEffect(() => {
    if (!catheter.isFreezing) return;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dtSec = Math.min((now - lastTs) / 1000, 0.1);
      lastTs = now;
      setCatheter((prev) => {
        if (!prev.isFreezing) return prev;
        const nextTime = prev.freezeTimeSec + dtSec * 15; // 15 simulated s per real second
        if (nextTime >= 360) {
          return { ...prev, freezeTimeSec: 360, isFreezing: false };
        }
        return { ...prev, freezeTimeSec: nextTime };
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [catheter.isFreezing]);

  // Keyboard shortcuts: H toggles Zen/Cinema HUD collapse; G/R toggle gizmo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((c) => !c);
      } else if (e.key === 'g' || e.key === 'G') {
        setCatheter((prev) => ({
          ...prev,
          gizmoMode: prev.gizmoMode === 'translate' ? 'off' : 'translate',
        }));
      } else if (e.key === 'r' || e.key === 'R') {
        setCatheter((prev) => ({
          ...prev,
          gizmoMode: prev.gizmoMode === 'rotate' ? 'off' : 'rotate',
        }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleUpdateCatheter = useCallback((patch: Partial<CatheterState>) => {
    setCatheter((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleCatheterTransform = useCallback(
    (posMm: [number, number, number], rotDeg: [number, number, number]) => {
      setCatheter((prev) => ({
        ...prev,
        positionMm: posMm,
        rotationDeg: rotDeg,
      }));
    },
    [],
  );

  const handlePathProgressChange = useCallback((progress: number) => {
    const pose = sampleCatheterPoseOnPath(progress);
    setCatheter((prev) => ({
      ...prev,
      pathProgress: progress,
      positionMm: pose.positionMm,
      rotationDeg: pose.rotationDeg,
    }));
  }, []);

  const handleUpdateOrgan = useCallback(
    (id: OrganId, patch: Partial<OrganControlState>) => {
      setOrganControls((prev) => ({
        ...prev,
        [id]: { ...prev[id], ...patch },
      }));
    },
    [],
  );

  const handleSelectCameraPreset = useCallback((preset: CameraPreset) => {
    setCameraPreset(preset);
    setCameraTriggerId((n) => n + 1);
    if (preset === 'axial') {
      setSliceAxis('axial');
      setSlicePositionMm(144);
    } else if (preset === 'coronal') {
      setSliceAxis('coronal');
      setSlicePositionMm(106);
    } else if (preset === 'surgical') {
      setSliceAxis('none');
    } else if (preset === 'endoluminal') {
      setSliceAxis('none');
      setOrganControls((prev) => ({
        ...prev,
        stomach: { ...prev.stomach, visible: true, opacity: 0.24 },
      }));
    }
  }, []);

  const handleSliceAxisChange = useCallback((axis: SliceAxis) => {
    setSliceAxis(axis);
    if (axis === 'axial') setSlicePositionMm(144);
    else if (axis === 'coronal') setSlicePositionMm(106);
    else if (axis === 'sagittal') setSlicePositionMm(100);
  }, []);

  const handleApplyPreset = useCallback((preset: ClinicalPreset) => {
    setCatheter((prev) => ({
      ...prev,
      ...preset.catheter,
    }));
    setLiverEnlargement(preset.liverEnlargement);
    if (preset.cameraPreset) {
      setCameraPreset(preset.cameraPreset);
      setCameraTriggerId((n) => n + 1);
      if (preset.cameraPreset === 'axial') {
        setSliceAxis('axial');
        setSlicePositionMm(146);
      } else if (preset.cameraPreset === 'coronal') {
        setSliceAxis('coronal');
        setSlicePositionMm(108);
      } else {
        setSliceAxis('none');
      }
    }
  }, []);

  const isotherms = useMemo(
    () => computeIsothermRadiiMm(catheter.freezeTimeSec, catheter.inflationPct),
    [catheter.freezeTimeSec, catheter.inflationPct],
  );

  const telemetry = useMemo(
    () =>
      buildTelemetrySnapshot({
        catheter,
        isotherms,
        readings,
        liverEnlargement,
        hasUmcgGlb: Boolean(assetInfo.abdomenGlbName),
      }),
    [catheter, isotherms, readings, liverEnlargement, assetInfo.abdomenGlbName],
  );

  const cameraButtons: Array<{ id: CameraPreset; label: string }> = [
    { id: 'surgical', label: '3D Surgical' },
    { id: 'axial', label: 'Axial CT' },
    { id: 'coronal', label: 'Coronal CT' },
    { id: 'endoluminal', label: 'Endoluminal' },
  ];

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#070B12] text-slate-100">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="fixed top-0 inset-x-0 z-30 h-12 flex items-center justify-between gap-8 px-5 bg-[#090E18]/94 border-b border-slate-800/90">
        {/* Zone 1: Single-line Brand Wordmark */}
        <span className="text-sm font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          Sedivention Blizzard
        </span>

        {/* Zone 2: 4 Single-line Clinical Camera View Links */}
        <nav className="flex items-center gap-6 text-xs font-medium">
          {cameraButtons.map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => handleSelectCameraPreset(btn.id)}
              className={`py-1 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                cameraPreset === btn.id
                  ? 'border-sky-400 text-sky-300'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setGlbModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-sky-500 hover:bg-sky-400 text-slate-950 rounded transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Import GLB
          </button>
        </div>
      </header>

      {/* Full-Bleed Unobstructed 3D Clinical Stage */}
      <main className="w-full h-full">
        <AnatomyViewport
          catheter={catheter}
          onCatheterTransform={handleCatheterTransform}
          organControls={organControls}
          liverEnlargement={liverEnlargement}
          cameraPreset={cameraPreset}
          cameraTriggerId={cameraTriggerId}
          sliceAxis={sliceAxis}
          slicePositionMm={slicePositionMm}
          showIsotherms={showIsotherms}
          showCalipers={showCalipers}
          showLabels={showLabels}
          selectedOrganId={selectedOrganId}
          onSelectOrgan={setSelectedOrganId}
          onReadingsUpdate={setReadings}
          onAssetsChange={setAssetInfo}
          onAssetError={setAssetError}
          loaderRef={loaderRef}
        />
      </main>

      {/* Unified Collapsible Bottom Clinical Console Dock */}
      <ClinicalDock
        activeTab={activeTab}
        onTabChange={setActiveTab}
        collapsed={dockCollapsed}
        onToggleCollapse={() => setDockCollapsed((c) => !c)}
        catheter={catheter}
        onUpdateCatheter={handleUpdateCatheter}
        onPathProgressChange={handlePathProgressChange}
        onApplyPreset={handleApplyPreset}
        organControls={organControls}
        onUpdateOrgan={handleUpdateOrgan}
        liverEnlargement={liverEnlargement}
        onLiverEnlargementChange={setLiverEnlargement}
        sliceAxis={sliceAxis}
        onSliceAxisChange={handleSliceAxisChange}
        slicePositionMm={slicePositionMm}
        onSlicePositionChange={setSlicePositionMm}
        showIsotherms={showIsotherms}
        onToggleIsotherms={() => setShowIsotherms((v) => !v)}
        showCalipers={showCalipers}
        onToggleCalipers={() => setShowCalipers((v) => !v)}
        showLabels={showLabels}
        onToggleLabels={() => setShowLabels((v) => !v)}
        readings={readings}
        isotherms={isotherms}
        selectedOrganId={selectedOrganId}
        onSelectOrgan={setSelectedOrganId}
        telemetry={telemetry}
      />

      {/* GLB Asset Loader Modal */}
      <GlbImportModal
        isOpen={glbModalOpen}
        onClose={() => setGlbModalOpen(false)}
        assetInfo={assetInfo}
        assetError={assetError}
        onLoadAbdomen={(f) => loaderRef.current?.loadAbdomenGlb(f) ?? Promise.resolve()}
        onLoadStomach={(f) => loaderRef.current?.loadStomachGlb(f) ?? Promise.resolve()}
        onLoadCatheter={(f) => loaderRef.current?.loadCatheterGlb(f) ?? Promise.resolve()}
        onResetProcedural={() => loaderRef.current?.resetToProcedural()}
      />
    </div>
  );
}

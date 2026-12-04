import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import type {
  CameraPreset,
  CatheterState,
  ClinicalPreset,
  CohortId,
  CtSliceFrame,
  CustomAssetCalibration,
  DockTab,
  LoadedAssetInfo,
  LumenContainmentInfo,
  OrganControlState,
  OrganId,
  ProximityReading,
  SliceAxis,
  VagalCoverageInfo,
} from './types/clinical';
import {
  DEFAULT_CALIBRATION,
  INITIAL_CATHETER_STATE,
  INITIAL_ORGAN_CONTROLS,
  PATIENT_COHORTS,
  PROCEDURE_WALKTHROUGH_STEPS,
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
import { CtSliceInset } from './components/CtSliceInset';

export default function App() {
  const [catheter, setCatheter] = useState<CatheterState>(INITIAL_CATHETER_STATE);
  const [organControls, setOrganControls] =
    useState<Record<OrganId, OrganControlState>>(INITIAL_ORGAN_CONTROLS);

  const [activeCohortId, setActiveCohortId] = useState<CohortId>('standard');
  const [liverEnlargement, setLiverEnlargement] = useState(0);

  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('surgical');
  const [cameraTriggerId, setCameraTriggerId] = useState(0);
  const [sliceAxis, setSliceAxis] = useState<SliceAxis>('none');
  const [slicePositionMm, setSlicePositionMm] = useState(142);

  const [showIsotherms, setShowIsotherms] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showCalipers, setShowCalipers] = useState(true);
  const [showLabels, setShowLabels] = useState(true);

  const [activeTab, setActiveTab] = useState<DockTab>('catheter');
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [selectedOrganId, setSelectedOrganId] = useState<OrganId | null>(null);

  const [readings, setReadings] = useState<ProximityReading[]>([]);
  const [vagalCoverage, setVagalCoverage] = useState<VagalCoverageInfo>({
    coveragePct: 0,
    ablatedSamples: 0,
    totalSamples: 64,
    meanBandTempC: 34.5,
  });
  const [containment, setContainment] = useState<LumenContainmentInfo>({
    status: 'contained',
    marginMm: 10,
    message: 'Balloon safely contained inside proximal stomach lumen.',
  });

  const [ctSliceFrame, setCtSliceFrame] = useState<CtSliceFrame | null>(null);
  const [ctInsetCollapsed, setCtInsetCollapsed] = useState(false);

  // 5-Step Guided Procedure Walkthrough state
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);
  const [walkthroughStep, setWalkthroughStep] = useState(0);
  const [walkthroughAutoPlay, setWalkthroughAutoPlay] = useState(false);

  // CAD Asset Manager + Alignment Calibration state
  const [glbModalOpen, setGlbModalOpen] = useState(false);
  const [assetError, setAssetError] = useState<string | null>(null);
  const [stomachCalibration, setStomachCalibration] = useState<CustomAssetCalibration>({
    ...DEFAULT_CALIBRATION,
  });
  const [catheterCalibration, setCatheterCalibration] = useState<CustomAssetCalibration>({
    ...DEFAULT_CALIBRATION,
  });
  const [assetInfo, setAssetInfo] = useState<LoadedAssetInfo>({
    models: [
      {
        id: 'procedural',
        label: 'Procedural Millimeter Baseline',
        kind: 'procedural',
        fileName: null,
        mappedNodeCount: 15,
      },
    ],
    activeModelId: 'procedural',
    autoFetchState: 'loading',
    stomachAssetName: null,
    catheterAssetName: null,
    mappedNodes: [],
  });

  const loaderRef = useRef<ViewportAssetLoaderRef | null>(null);
  const activeCohort = PATIENT_COHORTS[activeCohortId];

  // Apply a 5-step guided procedure walkthrough step cleanly
  const applyWalkthroughStep = useCallback((idx: number) => {
    const step = PROCEDURE_WALKTHROUGH_STEPS[idx] ?? PROCEDURE_WALKTHROUGH_STEPS[0];
    const cohort = PATIENT_COHORTS[step.cohortId];
    setWalkthroughStep(step.index);
    setActiveCohortId(step.cohortId);
    setLiverEnlargement(cohort.liverEnlargement);
    setCatheter((prev) => ({
      ...prev,
      ...step.catheter,
    }));
    setCameraPreset(step.cameraPreset);
    setCameraTriggerId((n) => n + 1);
    setSliceAxis(step.sliceAxis);
    setSlicePositionMm(step.slicePositionMm);
    if (step.cameraPreset === 'endoluminal') {
      setOrganControls((prev) => ({
        ...prev,
        stomach: { ...prev.stomach, visible: true, opacity: 0.24 },
      }));
    }
  }, []);

  // Auto-Play timer for 5-step clinician demo (advances smoothly every 5.5 s)
  useEffect(() => {
    if (!walkthroughOpen || !walkthroughAutoPlay) return;
    const id = window.setInterval(() => {
      setWalkthroughStep((curr) => {
        const next = (curr + 1) % PROCEDURE_WALKTHROUGH_STEPS.length;
        applyWalkthroughStep(next);
        return next;
      });
    }, 5500);
    return () => window.clearInterval(id);
  }, [walkthroughOpen, walkthroughAutoPlay, applyWalkthroughStep]);

  // Cryo-freezing playback timer
  useEffect(() => {
    if (!catheter.isFreezing) return;
    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dtSec = Math.min((now - lastTs) / 1000, 0.1);
      lastTs = now;
      setCatheter((prev) => {
        if (!prev.isFreezing) return prev;
        const nextTime = prev.freezeTimeSec + dtSec * 15;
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

  // Keyboard shortcuts: H toggles dock collapse; G/R toggle gizmo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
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

  const handleSelectCohort = useCallback((cohortId: CohortId) => {
    const cohort = PATIENT_COHORTS[cohortId];
    setActiveCohortId(cohortId);
    setLiverEnlargement(cohort.liverEnlargement);
  }, []);

  const handleReadingsUpdate = useCallback(
    (
      nextReadings: ProximityReading[],
      nextCoverage: VagalCoverageInfo,
      nextContainment: LumenContainmentInfo,
    ) => {
      setReadings(nextReadings);
      setVagalCoverage(nextCoverage);
      setContainment(nextContainment);
    },
    [],
  );

  const handleSelectCameraPreset = useCallback((preset: CameraPreset) => {
    setCameraPreset(preset);
    setCameraTriggerId((n) => n + 1);
    if (preset === 'axial') {
      setSliceAxis('axial');
      setSlicePositionMm(142);
      setCtInsetCollapsed(false);
    } else if (preset === 'coronal') {
      setSliceAxis('coronal');
      setSlicePositionMm(102);
      setCtInsetCollapsed(false);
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
    if (axis === 'axial') setSlicePositionMm(142);
    else if (axis === 'coronal') setSlicePositionMm(102);
    else if (axis === 'sagittal') setSlicePositionMm(100);
    if (axis !== 'none') setCtInsetCollapsed(false);
  }, []);

  const handleApplyPreset = useCallback((preset: ClinicalPreset) => {
    setWalkthroughAutoPlay(false);
    setCatheter((prev) => ({
      ...prev,
      ...preset.catheter,
    }));
    if (preset.cohortId) {
      setActiveCohortId(preset.cohortId);
    }
    setLiverEnlargement(preset.liverEnlargement);
    if (preset.cameraPreset) {
      setCameraPreset(preset.cameraPreset);
      setCameraTriggerId((n) => n + 1);
      if (preset.cameraPreset === 'axial') {
        setSliceAxis('axial');
        setSlicePositionMm(142);
        setCtInsetCollapsed(false);
      } else if (preset.cameraPreset === 'coronal') {
        setSliceAxis('coronal');
        setSlicePositionMm(102);
        setCtInsetCollapsed(false);
      } else {
        setSliceAxis('none');
      }
    }
  }, []);

  const handleToggleWalkthrough = useCallback(() => {
    setWalkthroughOpen((wasOpen) => {
      if (!wasOpen) {
        setDockCollapsed(false);
        applyWalkthroughStep(0);
        return true;
      }
      setWalkthroughAutoPlay(false);
      return false;
    });
  }, [applyWalkthroughStep]);

  const isotherms = useMemo(
    () => computeIsothermRadiiMm(catheter.freezeTimeSec, catheter.inflationPct),
    [catheter.freezeTimeSec, catheter.inflationPct],
  );

  const activeModelEntry =
    assetInfo.models.find((m) => m.id === assetInfo.activeModelId) ??
    assetInfo.models[0];

  const telemetry = useMemo(
    () =>
      buildTelemetrySnapshot({
        catheter,
        isotherms,
        readings,
        cohort: activeCohort,
        liverEnlargement,
        activeModelLabel: activeModelEntry?.label ?? 'Procedural Millimeter Baseline',
        hasUmcgGlb: assetInfo.activeModelId !== 'procedural',
        vagalCoverage,
        containment,
      }),
    [
      catheter,
      isotherms,
      readings,
      activeCohort,
      liverEnlargement,
      activeModelEntry?.label,
      assetInfo.activeModelId,
      vagalCoverage,
      containment,
    ],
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
      <header className="fixed top-0 inset-x-0 z-30 h-12 flex items-center justify-between gap-8 px-5 bg-[#090E18]/95 border-b border-slate-800/90">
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
            Models & CAD
          </button>
        </div>
      </header>

      {/* Full-Bleed Unobstructed 3D Clinical Stage */}
      <main className="w-full h-full">
        <AnatomyViewport
          catheter={catheter}
          onCatheterTransform={handleCatheterTransform}
          organControls={organControls}
          cohort={activeCohort}
          liverEnlargement={liverEnlargement}
          cameraPreset={cameraPreset}
          cameraTriggerId={cameraTriggerId}
          sliceAxis={sliceAxis}
          slicePositionMm={slicePositionMm}
          showIsotherms={showIsotherms}
          showHeatmap={showHeatmap}
          showCalipers={showCalipers}
          showLabels={showLabels}
          selectedOrganId={selectedOrganId}
          stomachCalibration={stomachCalibration}
          catheterCalibration={catheterCalibration}
          onSelectOrgan={setSelectedOrganId}
          onReadingsUpdate={handleReadingsUpdate}
          onCtSliceUpdate={setCtSliceFrame}
          onAssetsChange={setAssetInfo}
          onAssetError={setAssetError}
          loaderRef={loaderRef}
        />
      </main>

      {/* Synchronized 2D CT Cross-Section Inset (shown only when CT slice plane is active) */}
      <CtSliceInset
        frame={ctSliceFrame}
        collapsed={ctInsetCollapsed}
        onToggleCollapse={() => setCtInsetCollapsed((c) => !c)}
      />

      {/* Unified Collapsible Bottom Clinical Console Dock + 5-Step Guided Bar */}
      <ClinicalDock
        activeTab={activeTab}
        onTabChange={setActiveTab}
        collapsed={dockCollapsed}
        onToggleCollapse={() => setDockCollapsed((c) => !c)}
        walkthroughOpen={walkthroughOpen}
        walkthroughStep={walkthroughStep}
        walkthroughAutoPlay={walkthroughAutoPlay}
        onToggleWalkthrough={handleToggleWalkthrough}
        onSelectWalkthroughStep={(idx) => {
          setWalkthroughAutoPlay(false);
          applyWalkthroughStep(idx);
        }}
        onToggleWalkthroughAutoPlay={() => setWalkthroughAutoPlay((v) => !v)}
        catheter={catheter}
        onUpdateCatheter={handleUpdateCatheter}
        onPathProgressChange={handlePathProgressChange}
        onApplyPreset={handleApplyPreset}
        organControls={organControls}
        onUpdateOrgan={handleUpdateOrgan}
        assetInfo={assetInfo}
        onSelectAnatomyModel={(id) => loaderRef.current?.selectAnatomyModel(id)}
        activeCohort={activeCohort}
        onSelectCohort={handleSelectCohort}
        liverEnlargement={liverEnlargement}
        onLiverEnlargementChange={setLiverEnlargement}
        sliceAxis={sliceAxis}
        onSliceAxisChange={handleSliceAxisChange}
        slicePositionMm={slicePositionMm}
        onSlicePositionChange={setSlicePositionMm}
        showIsotherms={showIsotherms}
        onToggleIsotherms={() => setShowIsotherms((v) => !v)}
        showHeatmap={showHeatmap}
        onToggleHeatmap={() => setShowHeatmap((v) => !v)}
        showCalipers={showCalipers}
        onToggleCalipers={() => setShowCalipers((v) => !v)}
        showLabels={showLabels}
        onToggleLabels={() => setShowLabels((v) => !v)}
        readings={readings}
        vagalCoverage={vagalCoverage}
        containment={containment}
        isotherms={isotherms}
        selectedOrganId={selectedOrganId}
        onSelectOrgan={setSelectedOrganId}
        telemetry={telemetry}
      />

      {/* Multi-Format CAD & Model Selector Modal */}
      <GlbImportModal
        isOpen={glbModalOpen}
        onClose={() => setGlbModalOpen(false)}
        assetInfo={assetInfo}
        assetError={assetError}
        stomachCalibration={stomachCalibration}
        catheterCalibration={catheterCalibration}
        onStomachCalibrationChange={setStomachCalibration}
        onCatheterCalibrationChange={setCatheterCalibration}
        onSelectModel={(id) => loaderRef.current?.selectAnatomyModel(id)}
        onLoadAbdomen={(f) =>
          loaderRef.current?.loadAbdomenAsset(f) ?? Promise.resolve()
        }
        onLoadStomach={(f) =>
          loaderRef.current?.loadStomachAsset(f) ?? Promise.resolve()
        }
        onLoadCatheter={(f) =>
          loaderRef.current?.loadCatheterAsset(f) ?? Promise.resolve()
        }
        onResetProcedural={() => {
          setStomachCalibration({ ...DEFAULT_CALIBRATION });
          setCatheterCalibration({ ...DEFAULT_CALIBRATION });
          loaderRef.current?.resetToProcedural();
        }}
      />
    </div>
  );
}

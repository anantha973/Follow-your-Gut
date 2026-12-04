import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Drawer, Tabs } from '@heroui/react';
import {
  Moon,
  PanelLeft,
  PanelRight,
  Sun,
  Upload,
} from 'lucide-react';
import type {
  CameraPreset,
  CatheterState,
  ClinicalPreset,
  CohortId,
  CtSliceFrame,
  CustomAssetCalibration,
  LoadedAssetInfo,
  LumenContainmentInfo,
  OrganControlState,
  OrganId,
  ProximityReading,
  SliceAxis,
  ThemeMode,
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
import { LeftControlRail } from './components/LeftControlRail';
import { RightInsightsRail } from './components/RightInsightsRail';
import { ViewportOverlayBar } from './components/ViewportOverlayBar';
import { ProcedureWalkthroughBar } from './components/ProcedureWalkthroughBar';
import { CtSliceInset } from './components/CtSliceInset';
import { GlbImportModal } from './components/GlbImportModal';
import { ClinicalReportModal } from './components/ClinicalReportModal';

function getInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem('blizzard_theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage access errors in sandboxed iframes
  }
  return 'light';
}

export default function App() {
  // Theme state (Light clinical mode by default, synced across UI and 3D viewport)
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);

  // Desktop collapsible rails + mobile responsive drawers
  const [leftRailOpen, setLeftRailOpen] = useState(true);
  const [rightRailOpen, setRightRailOpen] = useState(true);
  const [mobileLeftOpen, setMobileLeftOpen] = useState(false);
  const [mobileRightOpen, setMobileRightOpen] = useState(false);

  // Clinical simulation state
  const [catheter, setCatheter] = useState<CatheterState>(
    INITIAL_CATHETER_STATE,
  );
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

  // Modals: CAD Asset Manager + Clinical Report & JSON Export
  const [glbModalOpen, setGlbModalOpen] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);

  const [assetError, setAssetError] = useState<string | null>(null);
  const [stomachCalibration, setStomachCalibration] =
    useState<CustomAssetCalibration>({
      ...DEFAULT_CALIBRATION,
    });
  const [catheterCalibration, setCatheterCalibration] =
    useState<CustomAssetCalibration>({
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

  // Synchronize HeroUI v3 theme classes & attribute on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(theme);
    root.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem('blizzard_theme', theme);
    } catch {
      // Ignore storage access errors
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === 'light' ? 'dark' : 'light'));
  }, []);

  // Apply a 5-step guided procedure walkthrough step cleanly
  const applyWalkthroughStep = useCallback((idx: number) => {
    const step =
      PROCEDURE_WALKTHROUGH_STEPS[idx] ?? PROCEDURE_WALKTHROUGH_STEPS[0];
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

  // Auto-Play timer for 5-step clinician demo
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

  // Keyboard shortcuts: H toggles side rails; G/R toggle gizmo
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
        setLeftRailOpen((left) => {
          const next = !left;
          setRightRailOpen(next);
          return next;
        });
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
        setMobileLeftOpen(false);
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
        activeModelLabel:
          activeModelEntry?.label ?? 'Procedural Millimeter Baseline',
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

  const leftRailContent = (
    <LeftControlRail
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
      isotherms={isotherms}
      walkthroughOpen={walkthroughOpen}
      onToggleWalkthrough={handleToggleWalkthrough}
    />
  );

  const rightRailContent = (
    <RightInsightsRail
      readings={readings}
      organControls={organControls}
      containment={containment}
      vagalCoverage={vagalCoverage}
      selectedOrganId={selectedOrganId}
      onSelectOrgan={setSelectedOrganId}
      freezeTimeSec={catheter.freezeTimeSec}
      inflationPct={catheter.inflationPct}
      theme={theme}
      onScrubTime={(t) =>
        handleUpdateCatheter({ freezeTimeSec: t, isFreezing: false })
      }
      onOpenReportModal={() => {
        setMobileRightOpen(false);
        setReportModalOpen(true);
      }}
    />
  );

  return (
    <div className="flex flex-col w-screen h-screen overflow-hidden bg-background text-foreground">
      {/* Compact Clinical Workstation Top Bar */}
      <header className="h-12 shrink-0 flex items-center justify-between gap-3 px-3.5 bg-surface border-b border-border z-30">
        {/* Left: Rail Toggle + Primary Brand Wordmark */}
        <div className="flex items-center gap-2 shrink-0">
          <Button
            size="sm"
            variant="ghost"
            isIconOnly
            className="hidden lg:inline-flex h-8 w-8 min-w-0 text-muted hover:text-foreground"
            onPress={() => setLeftRailOpen((v) => !v)}
            aria-label={leftRailOpen ? 'Hide controls panel' : 'Show controls panel'}
          >
            <PanelLeft className="w-4 h-4" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            isIconOnly
            className="inline-flex lg:hidden h-8 w-8 min-w-0 text-muted hover:text-foreground"
            onPress={() => setMobileLeftOpen(true)}
            aria-label="Open controls panel"
          >
            <PanelLeft className="w-4 h-4" />
          </Button>
          <span className="text-sm font-semibold tracking-tight text-foreground whitespace-nowrap">
            Sedivention Blizzard
          </span>
        </div>

        {/* Center: 4 Clinical Camera View Presets */}
        <div className="hidden md:flex items-center justify-center min-w-0">
          <Tabs
            selectedKey={cameraPreset}
            onSelectionChange={(key) =>
              handleSelectCameraPreset(String(key) as CameraPreset)
            }
          >
            <Tabs.ListContainer>
              <Tabs.List
                aria-label="3D clinical camera viewpoints"
                className="bg-surface-secondary p-0.5 rounded-md border border-border"
              >
                <Tabs.Tab id="surgical" className="text-xs font-medium px-3 py-1">
                  3D Surgical
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="axial" className="text-xs font-medium px-3 py-1">
                  Axial CT
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="coronal" className="text-xs font-medium px-3 py-1">
                  Coronal CT
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab
                  id="endoluminal"
                  className="text-xs font-medium px-3 py-1"
                >
                  Endoluminal
                  <Tabs.Indicator />
                </Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>
        </div>

        {/* Right: Light/Dark Theme Toggle, Models & CAD, Right Rail Toggle */}
        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            size="sm"
            variant="ghost"
            isIconOnly
            className="h-8 w-8 min-w-0 text-muted hover:text-foreground"
            onPress={toggleTheme}
            aria-label={
              theme === 'light'
                ? 'Switch to dark clinical mode'
                : 'Switch to light clinical mode'
            }
          >
            {theme === 'light' ? (
              <Moon className="w-4 h-4" />
            ) : (
              <Sun className="w-4 h-4" />
            )}
          </Button>

          <Button
            size="sm"
            variant="outline"
            className="h-8 px-2.5 text-xs font-medium whitespace-nowrap"
            onPress={() => setGlbModalOpen(true)}
          >
            <Upload className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Models &amp; CAD</span>
          </Button>

          <Button
            size="sm"
            variant="ghost"
            isIconOnly
            className="hidden lg:inline-flex h-8 w-8 min-w-0 text-muted hover:text-foreground"
            onPress={() => setRightRailOpen((v) => !v)}
            aria-label={
              rightRailOpen
                ? 'Hide clinical insights panel'
                : 'Show clinical insights panel'
            }
          >
            <PanelRight className="w-4 h-4" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            isIconOnly
            className="inline-flex lg:hidden h-8 w-8 min-w-0 text-muted hover:text-foreground"
            onPress={() => setMobileRightOpen(true)}
            aria-label="Open clinical insights panel"
          >
            <PanelRight className="w-4 h-4" />
          </Button>
        </div>
      </header>

      {/* Three-Column Clinical Workstation Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {/* Desktop Left Control Rail */}
        <aside
          aria-label="Procedure and anatomy controls"
          className={`hidden lg:flex shrink-0 flex-col bg-surface border-r border-border transition-[width] duration-200 overflow-hidden ${
            leftRailOpen ? 'w-[296px]' : 'w-0 border-r-0'
          }`}
        >
          <div className="w-[296px] h-full">{leftRailContent}</div>
        </aside>

        {/* Center Unobstructed 3D Anatomical Stage */}
        <main className="relative flex-1 min-w-0 h-full overflow-hidden">
          <AnatomyViewport
            theme={theme}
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

          {/* Synchronized 2D CT Cross-Section Inset */}
          <CtSliceInset
            frame={ctSliceFrame}
            collapsed={ctInsetCollapsed}
            onToggleCollapse={() => setCtInsetCollapsed((c) => !c)}
          />

          {/* Bottom-Center Viewport Overlay Stack (Walkthrough + Layer/Heatmap Bar) */}
          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex flex-col items-center gap-2">
            {walkthroughOpen && (
              <ProcedureWalkthroughBar
                activeStepIndex={walkthroughStep}
                autoPlay={walkthroughAutoPlay}
                onSelectStep={(idx) => {
                  setWalkthroughAutoPlay(false);
                  applyWalkthroughStep(idx);
                }}
                onToggleAutoPlay={() => setWalkthroughAutoPlay((v) => !v)}
                onClose={() => {
                  setWalkthroughAutoPlay(false);
                  setWalkthroughOpen(false);
                }}
              />
            )}

            <ViewportOverlayBar
              showHeatmap={showHeatmap}
              onToggleHeatmap={() => setShowHeatmap((v) => !v)}
              showCalipers={showCalipers}
              onToggleCalipers={() => setShowCalipers((v) => !v)}
              showLabels={showLabels}
              onToggleLabels={() => setShowLabels((v) => !v)}
              showIsotherms={showIsotherms}
              onToggleIsotherms={() => setShowIsotherms((v) => !v)}
            />
          </div>
        </main>

        {/* Desktop Right Clinical Insights Rail */}
        <aside
          aria-label="Clinical proximity measurements and insights"
          className={`hidden lg:flex shrink-0 flex-col bg-surface border-l border-border transition-[width] duration-200 overflow-hidden ${
            rightRailOpen ? 'w-[336px]' : 'w-0 border-l-0'
          }`}
        >
          <div className="w-[336px] h-full">{rightRailContent}</div>
        </aside>
      </div>

      {/* Responsive Mobile/Tablet Drawers (< 1024px) */}
      <Drawer.Backdrop
        isOpen={mobileLeftOpen}
        onOpenChange={setMobileLeftOpen}
      >
        <Drawer.Content placement="left" className="max-w-[310px] w-full p-0">
          <Drawer.Dialog className="h-full flex flex-col bg-surface text-foreground p-0">
            <Drawer.CloseTrigger />
            <Drawer.Header className="px-3.5 py-2.5 border-b border-border">
              <Drawer.Heading className="text-xs font-semibold uppercase tracking-wider text-muted">
                Procedure Controls
              </Drawer.Heading>
            </Drawer.Header>
            <Drawer.Body className="flex-1 min-h-0 p-0 overflow-hidden">
              {leftRailContent}
            </Drawer.Body>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>

      <Drawer.Backdrop
        isOpen={mobileRightOpen}
        onOpenChange={setMobileRightOpen}
      >
        <Drawer.Content placement="right" className="max-w-[348px] w-full p-0">
          <Drawer.Dialog className="h-full flex flex-col bg-surface text-foreground p-0">
            <Drawer.CloseTrigger />
            <Drawer.Header className="px-3.5 py-2.5 border-b border-border">
              <Drawer.Heading className="text-xs font-semibold uppercase tracking-wider text-muted">
                Clinical Measurements
              </Drawer.Heading>
            </Drawer.Header>
            <Drawer.Body className="flex-1 min-h-0 p-0 overflow-hidden">
              {rightRailContent}
            </Drawer.Body>
          </Drawer.Dialog>
        </Drawer.Content>
      </Drawer.Backdrop>

      {/* Multi-Format CAD & Model Manager Modal */}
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

      {/* Clinical Report & Live JSON Telemetry Modal */}
      <ClinicalReportModal
        isOpen={reportModalOpen}
        onOpenChange={setReportModalOpen}
        telemetry={telemetry}
      />
    </div>
  );
}

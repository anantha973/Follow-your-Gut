import React, { useState } from 'react';
import {
  Accordion,
  Button,
  Disclosure,
  Label,
  ListBox,
  Select,
  Separator,
  Slider,
  Tabs,
} from '@heroui/react';
import {
  ArrowUpFromLine,
  ChevronDown,
  Compass,
  Eye,
  EyeOff,
  ListOrdered,
  Move,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Snowflake,
  Square,
} from 'lucide-react';
import type {
  CatheterPhysicsFeedback,
  CatheterState,
  ClinicalPreset,
  CohortId,
  GizmoMode,
  IsothermRadiiMm,
  LoadedAssetInfo,
  OrganControlState,
  OrganId,
  PatientCohortProfile,
  ProcedurePlayConfig,
  ProcedurePlayPhase,
  ProcedurePlayStatus,
  SliceAxis,
} from '../types/clinical';
import {
  CLINICAL_PRESETS,
  COHORT_LIST,
  INITIAL_CATHETER_STATE,
} from '../engine/clinicalPresets';
import {
  getAnchorSemiAxesMm,
  getCryoSemiAxesMm,
} from '../engine/endoscopicPhysics';

interface LeftControlRailProps {
  catheter: CatheterState;
  physicsFeedback: CatheterPhysicsFeedback;
  playConfig: ProcedurePlayConfig;
  playStatus: ProcedurePlayStatus;
  playPhase: ProcedurePlayPhase;
  onUpdatePlayConfig: (patch: Partial<ProcedurePlayConfig>) => void;
  onPlayProcedure: () => void;
  onPauseProcedure: () => void;
  onRetractCatheter: () => void;
  onStopProcedure: () => void;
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
  onSlicePositionChange: (posMm: number) => void;
  isotherms: IsothermRadiiMm;
  walkthroughOpen: boolean;
  onToggleWalkthrough: () => void;
}

const ORGAN_DISPLAY_ORDER: OrganId[] = [
  'stomach',
  'vagus_anterior',
  'vagus_posterior',
  'esophagus',
  'pancreas',
  'vessels',
  'liver',
  'diaphragm',
  'spleen',
  'celiac_plexus',
  'phrenic_l',
  'kidney_l',
  'gallbladder',
  'kidney_r',
  'heart',
];

function sliderNum(v: number | number[]): number {
  return Array.isArray(v) ? v[0] : v;
}

const PLAY_PHASE_LABELS: Record<ProcedurePlayPhase, string> = {
  idle: 'Ready',
  enter: '1/5 Entering stomach (deflated)',
  inflate_anchor: '2/5 Inflating anchor balloon',
  pullback_lock: '3/5 Pulling back & locking at GEJ',
  inflate_cryo: '4/5 Inflating cryo-balloon',
  freeze: '5/5 Freezing & spreading frost',
  retract: 'Retracting catheter',
};

export const LeftControlRail: React.FC<LeftControlRailProps> = ({
  catheter,
  physicsFeedback,
  playConfig,
  playStatus,
  playPhase,
  onUpdatePlayConfig,
  onPlayProcedure,
  onPauseProcedure,
  onRetractCatheter,
  onStopProcedure,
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
  isotherms,
  walkthroughOpen,
  onToggleWalkthrough,
}) => {
  const [finePositionOpen, setFinePositionOpen] = useState(false);
  const [playTargetsOpen, setPlayTargetsOpen] = useState(false);
  const [structuresOpen, setStructuresOpen] = useState(true);

  const cryoAxes = getCryoSemiAxesMm(physicsFeedback.cryoEffectiveInflationPct);
  const anchorAxes = getAnchorSemiAxesMm(
    physicsFeedback.anchorEffectiveInflationPct,
  );
  const cryoDiamMm = (cryoAxes.x * 2).toFixed(1);
  const cryoLenMm = (cryoAxes.y * 2).toFixed(1);
  const anchorDiamMm = (anchorAxes.x * 2).toFixed(1);
  const anchorLenMm = (anchorAxes.y * 2).toFixed(1);

  const anchorStatusMeta =
    physicsFeedback.anchorStatus === 'anchored_at_cardia'
      ? {
          label: physicsFeedback.anchorSeatedAtBoundary
            ? 'Anchored · GEJ locked'
            : 'Anchored · Cardia',
          cls: 'text-accent font-medium',
        }
      : physicsFeedback.anchorStatus === 'in_esophagus'
        ? { label: 'Esophageal lumen', cls: 'text-muted' }
        : { label: 'Gastric lumen (unseated)', cls: 'text-warning' };

  const isDeployPlaying =
    playStatus === 'playing' && playPhase !== 'retract';
  const isDeployPaused =
    playStatus === 'paused' && playPhase !== 'idle' && playPhase !== 'retract';
  const isRetracting =
    playStatus === 'playing' && playPhase === 'retract';

  const selectedModel = assetInfo.models.find(
    (m) => m.id === assetInfo.activeModelId,
  );
  const selectedModelDisplay = selectedModel
    ? selectedModel.kind === 'abdomen_glb'
      ? 'UMCG Abdomen (GLB)'
      : selectedModel.label
    : 'Select anatomy model';

  const sliceRange =
    sliceAxis === 'axial'
      ? { min: 45, max: 205, axisLabel: 'Y' }
      : sliceAxis === 'coronal'
        ? { min: 25, max: 165, axisLabel: 'Z' }
        : { min: -20, max: 175, axisLabel: 'X' };

  return (
    <div className="clinical-rail flex flex-col h-full bg-surface text-foreground">
      {/* Scrollable Rail Body */}
      <div className="flex-1 overflow-y-auto clinical-scroll px-4 py-3.5 space-y-4">
        {/* SECTION 1: Endoscopic catheter & dual balloons */}
        <section className="space-y-3" aria-label="Catheter and dual balloons">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-foreground">
              Catheter &amp; dual balloons
            </h2>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px] text-muted hover:text-foreground min-w-0 rounded-[6px]"
              onPress={() => {
                onStopProcedure();
                onUpdateCatheter(INITIAL_CATHETER_STATE);
              }}
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </Button>
          </div>

          {/* 3D Interaction Mode */}
          <Tabs
            className="clinical-tabs clinical-tabs--grid clinical-tabs--cols-3"
            selectedKey={catheter.gizmoMode}
            onSelectionChange={(key) =>
              onUpdateCatheter({ gizmoMode: String(key) as GizmoMode })
            }
          >
            <Tabs.ListContainer>
              <Tabs.List aria-label="3D catheter interaction mode">
                <Tabs.Tab id="off" className="gap-1.5">
                  <Compass className="w-3.5 h-3.5" />
                  Orbit
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="translate" className="gap-1.5">
                  <Move className="w-3.5 h-3.5" />
                  Move
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="rotate" className="gap-1.5">
                  <RotateCw className="w-3.5 h-3.5" />
                  Rotate
                  <Tabs.Indicator />
                </Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>

          {/* Play / Pause / Retract Endoscopic Procedure Sequence */}
          <div className="space-y-2 rounded-[8px] border border-border bg-surface-secondary/60 p-2.5">
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant={isDeployPlaying ? 'secondary' : 'primary'}
                className="flex-1 h-7 px-2.5 text-[11px] font-medium rounded-[6px]"
                onPress={() =>
                  isDeployPlaying ? onPauseProcedure() : onPlayProcedure()
                }
              >
                {isDeployPlaying ? (
                  <>
                    <Pause className="w-3.5 h-3.5" />
                    Pause
                  </>
                ) : isDeployPaused ? (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    Resume
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5" />
                    Play procedure
                  </>
                )}
              </Button>
              {(isDeployPlaying || isDeployPaused) && (
                <Button
                  size="sm"
                  variant="outline"
                  isIconOnly
                  className="h-7 w-7 min-w-0 rounded-[6px]"
                  onPress={onStopProcedure}
                  aria-label="Stop playback"
                >
                  <Square className="w-3 h-3" />
                </Button>
              )}
              <Button
                size="sm"
                variant={isRetracting ? 'secondary' : 'outline'}
                className="h-7 px-2.5 text-[11px] font-medium rounded-[6px]"
                onPress={() =>
                  isRetracting ? onStopProcedure() : onRetractCatheter()
                }
              >
                {isRetracting ? (
                  <>
                    <Square className="w-3 h-3" />
                    Stop
                  </>
                ) : (
                  <>
                    <ArrowUpFromLine className="w-3.5 h-3.5" />
                    Retract
                  </>
                )}
              </Button>
            </div>

            {playPhase !== 'idle' && (
              <div className="text-[11px] font-medium text-accent truncate">
                {PLAY_PHASE_LABELS[playPhase]}
              </div>
            )}

            <Disclosure
              isExpanded={playTargetsOpen}
              onExpandedChange={setPlayTargetsOpen}
            >
              <Disclosure.Heading>
                <Disclosure.Trigger className="w-full flex items-center justify-between py-0.5 text-[11px] text-muted hover:text-foreground transition-colors cursor-pointer">
                  <span className="inline-flex items-center gap-1.5">
                    <SlidersHorizontal className="w-3 h-3" />
                    Play targets
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-[10px]">
                    {playTargetsOpen &&
                      `${playConfig.targetInsertionPct}% · ${playConfig.targetAnchorPct}% · ${playConfig.targetCryoPct}%`}
                    <ChevronDown
                      className={`w-3 h-3 transition-transform ${
                        playTargetsOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </span>
                </Disclosure.Trigger>
              </Disclosure.Heading>
              <Disclosure.Content>
                <Disclosure.Body className="pt-2 space-y-2.5">
                  <Slider
                    value={playConfig.targetInsertionPct}
                    minValue={55}
                    maxValue={100}
                    step={1}
                    onChange={(v) =>
                      onUpdatePlayConfig({ targetInsertionPct: sliderNum(v) })
                    }
                  >
                    <Label className="text-[11px] font-medium text-muted">
                      Target insertion depth
                    </Label>
                    <Slider.Output className="font-mono text-[11px] tabular-nums text-foreground">
                      {() => `${playConfig.targetInsertionPct}%`}
                    </Slider.Output>
                    <Slider.Track>
                      <Slider.Fill />
                      <Slider.Thumb />
                    </Slider.Track>
                  </Slider>

                  <Slider
                    value={playConfig.targetAnchorPct}
                    minValue={0}
                    maxValue={100}
                    step={1}
                    onChange={(v) =>
                      onUpdatePlayConfig({ targetAnchorPct: sliderNum(v) })
                    }
                  >
                    <Label className="text-[11px] font-medium text-muted">
                      Target anchor size
                    </Label>
                    <Slider.Output className="font-mono text-[11px] tabular-nums text-foreground">
                      {() => `${playConfig.targetAnchorPct}%`}
                    </Slider.Output>
                    <Slider.Track>
                      <Slider.Fill />
                      <Slider.Thumb />
                    </Slider.Track>
                  </Slider>

                  <Slider
                    value={playConfig.targetCryoPct}
                    minValue={20}
                    maxValue={100}
                    step={1}
                    onChange={(v) =>
                      onUpdatePlayConfig({ targetCryoPct: sliderNum(v) })
                    }
                  >
                    <Label className="text-[11px] font-medium text-muted">
                      Target cryo-balloon size
                    </Label>
                    <Slider.Output className="font-mono text-[11px] tabular-nums text-foreground">
                      {() => `${playConfig.targetCryoPct}%`}
                    </Slider.Output>
                    <Slider.Track>
                      <Slider.Fill />
                      <Slider.Thumb />
                    </Slider.Track>
                  </Slider>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-muted">
                      Freeze duration
                    </span>
                    <div className="flex items-center gap-1">
                      {([180, 360] as const).map((sec) => (
                        <Button
                          key={sec}
                          size="sm"
                          variant={
                            playConfig.targetFreezeSec === sec
                              ? 'primary'
                              : 'outline'
                          }
                          className="h-6 px-2 text-[10px] font-mono rounded-[5px] min-w-0"
                          onPress={() =>
                            onUpdatePlayConfig({ targetFreezeSec: sec })
                          }
                        >
                          {sec}s
                        </Button>
                      ))}
                    </div>
                  </div>
                </Disclosure.Body>
              </Disclosure.Content>
            </Disclosure>
          </div>

          {/* Esophagus-to-Stomach Insertion Depth */}
          <Slider
            value={Math.round(catheter.pathProgress * 100)}
            minValue={0}
            maxValue={100}
            step={1}
            onChange={(v) => onPathProgressChange(sliderNum(v) / 100)}
          >
            <Label className="text-xs font-medium text-foreground">
              Insertion depth
            </Label>
            <Slider.Output className="font-mono text-[11px] tabular-nums text-muted">
              {() =>
                `${Math.round(catheter.pathProgress * 100)}% · ${physicsFeedback.insertionDepthMm.toFixed(0)} mm`
              }
            </Slider.Output>
            <Slider.Track>
              <Slider.Fill />
              <Slider.Thumb />
            </Slider.Track>
          </Slider>

          {/* Proximal Anchoring Balloon (GEJ Seat) */}
          <div className="space-y-1">
            <Slider
              value={Math.round(catheter.anchorInflationPct)}
              minValue={0}
              maxValue={100}
              step={1}
              onChange={(v) =>
                onUpdateCatheter({ anchorInflationPct: sliderNum(v) })
              }
            >
              <Label className="text-xs font-medium text-foreground">
                Anchor balloon (GEJ)
              </Label>
              <Slider.Output className="font-mono text-[11px] tabular-nums text-foreground">
                {() =>
                  `${Math.round(physicsFeedback.anchorEffectiveInflationPct)}% · ${anchorDiamMm}×${anchorLenMm} mm`
                }
              </Slider.Output>
              <Slider.Track>
                <Slider.Fill />
                <Slider.Thumb />
              </Slider.Track>
            </Slider>
            {physicsFeedback.anchorEsophagusCapped && (
              <p className="text-[10px] text-warning leading-tight">
                Inflation capped by inner esophageal lumen wall
              </p>
            )}
            {physicsFeedback.anchorPullbackBlocked && (
              <p className="text-[10px] text-accent leading-tight">
                Stopper engaged at GEJ entrance — deflate anchor to withdraw
              </p>
            )}
          </div>

          {/* Distal Oblate Cryo-Balloon */}
          <div className="space-y-1">
            <Slider
              value={Math.round(catheter.inflationPct)}
              minValue={0}
              maxValue={100}
              step={1}
              onChange={(v) => onUpdateCatheter({ inflationPct: sliderNum(v) })}
            >
              <Label className="text-xs font-medium text-foreground">
                Cryo-balloon (oblate)
              </Label>
              <Slider.Output className="font-mono text-[11px] tabular-nums text-foreground">
                {() =>
                  `${Math.round(physicsFeedback.cryoEffectiveInflationPct)}% · ${cryoDiamMm}×${cryoLenMm} mm`
                }
              </Slider.Output>
              <Slider.Track>
                <Slider.Fill />
                <Slider.Thumb />
              </Slider.Track>
            </Slider>
            {physicsFeedback.cryoEsophagusCapped && (
              <p className="text-[10px] text-warning leading-tight">
                Advance past cardia (GEJ) for full 54×26 mm inflation
              </p>
            )}
          </div>

          {/* Unboxed Anchor & 3.8x3.8 Alignment Readout */}
          <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
            <span className={`truncate ${anchorStatusMeta.cls}`}>
              {anchorStatusMeta.label}
            </span>
            <span className="font-mono tabular-nums text-muted shrink-0">
              3.8×3.8 align {physicsFeedback.ablationLineAlignmentPct}%
            </span>
          </div>

          {/* Compact Fine X / Y / Z Coordinates Disclosure */}
          <Disclosure
            isExpanded={finePositionOpen}
            onExpandedChange={setFinePositionOpen}
          >
            <Disclosure.Heading>
              <Disclosure.Trigger className="w-full flex items-center justify-between py-1 text-xs text-muted hover:text-foreground transition-colors cursor-pointer">
                <span>Fine coordinates (mm)</span>
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[11px]">
                  {catheter.positionMm[0].toFixed(0)},{' '}
                  {catheter.positionMm[1].toFixed(0)},{' '}
                  {catheter.positionMm[2].toFixed(0)}
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      finePositionOpen ? 'rotate-180' : ''
                    }`}
                  />
                </span>
              </Disclosure.Trigger>
            </Disclosure.Heading>
            <Disclosure.Content>
              <Disclosure.Body className="pt-2 pb-1 space-y-3">
                {(
                  [
                    { label: 'L / R (X)', idx: 0, min: 65, max: 175 },
                    { label: 'Sup / Inf (Y)', idx: 1, min: 75, max: 210 },
                    { label: 'Ant / Post (Z)', idx: 2, min: 35, max: 135 },
                  ] as const
                ).map((axis) => (
                  <Slider
                    key={axis.label}
                    value={Math.round(catheter.positionMm[axis.idx])}
                    minValue={axis.min}
                    maxValue={axis.max}
                    step={1}
                    onChange={(v) => {
                      const next: [number, number, number] = [
                        ...catheter.positionMm,
                      ];
                      next[axis.idx] = sliderNum(v);
                      onUpdateCatheter({ positionMm: next });
                    }}
                  >
                    <Label className="text-[11px] font-medium text-muted">
                      {axis.label}
                    </Label>
                    <Slider.Output className="font-mono text-[11px] tabular-nums text-foreground">
                      {() => `${catheter.positionMm[axis.idx].toFixed(1)} mm`}
                    </Slider.Output>
                    <Slider.Track>
                      <Slider.Fill />
                      <Slider.Thumb />
                    </Slider.Track>
                  </Slider>
                ))}
              </Disclosure.Body>
            </Disclosure.Content>
          </Disclosure>
        </section>

        <Separator />

        {/* SECTION 2: Cryotherapy Simulation (immediately after movement controls) */}
        <section className="space-y-3" aria-label="Cryotherapy simulation">
          <div className="flex items-center justify-between">
            <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Snowflake className="w-3.5 h-3.5 text-muted" />
              Cryotherapy simulation
            </h2>
            <span className="font-mono text-[11px] text-muted tabular-nums">
              {Math.round(catheter.freezeTimeSec)} s
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant={catheter.isFreezing ? 'secondary' : 'primary'}
              className="flex-1 h-7 text-xs rounded-[6px]"
              onPress={() =>
                onUpdateCatheter({
                  isFreezing: !catheter.isFreezing,
                  freezeTimeSec:
                    !catheter.isFreezing && catheter.freezeTimeSec >= 359
                      ? 0
                      : catheter.freezeTimeSec,
                })
              }
            >
              {catheter.isFreezing ? (
                <>
                  <Pause className="w-3.5 h-3.5" /> Pause
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" /> Run freeze
                </>
              )}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs rounded-[6px]"
              onPress={() =>
                onUpdateCatheter({ freezeTimeSec: 0, isFreezing: false })
              }
            >
              0s
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs rounded-[6px]"
              onPress={() =>
                onUpdateCatheter({
                  freezeTimeSec: 180,
                  isFreezing: false,
                })
              }
            >
              180s
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2.5 text-xs rounded-[6px]"
              onPress={() =>
                onUpdateCatheter({
                  freezeTimeSec: 360,
                  isFreezing: false,
                })
              }
            >
              360s
            </Button>
          </div>

          <Slider
            value={Math.round(catheter.freezeTimeSec)}
            minValue={0}
            maxValue={360}
            step={1}
            onChange={(v) =>
              onUpdateCatheter({
                freezeTimeSec: sliderNum(v),
                isFreezing: false,
              })
            }
          >
            <Label className="text-[11px] font-medium text-muted">
              Freeze duration
            </Label>
            <Slider.Output className="font-mono text-[11px] tabular-nums text-foreground">
              {() => `${Math.round(catheter.freezeTimeSec)} / 360 s`}
            </Slider.Output>
            <Slider.Track>
              <Slider.Fill />
              <Slider.Thumb />
            </Slider.Track>
          </Slider>

          {/* Radial Isotherm Summary */}
          <div className="grid grid-cols-3 gap-1.5 text-center border border-border rounded-[8px] bg-surface-secondary py-2 px-1">
            <div>
              <div className="text-[10px] text-muted">-40°C core</div>
              <div className="font-mono text-xs font-semibold tabular-nums text-accent">
                {isotherms.rNeg40C.toFixed(1)} mm
              </div>
            </div>
            <div className="border-x border-border">
              <div className="text-[10px] text-muted">-20°C kill</div>
              <div className="font-mono text-xs font-semibold tabular-nums text-foreground">
                {isotherms.rNeg20C.toFixed(1)} mm
              </div>
            </div>
            <div>
              <div className="text-[10px] text-muted">0°C iceball</div>
              <div className="font-mono text-xs font-semibold tabular-nums text-foreground">
                {isotherms.r0C.toFixed(1)} mm
              </div>
            </div>
          </div>
        </section>

        <Separator />

        {/* SECTION 3: Anatomical Structures & Opacity */}
        <section className="space-y-2" aria-label="Anatomical structures and opacity">
          <Disclosure
            isExpanded={structuresOpen}
            onExpandedChange={setStructuresOpen}
          >
            <Disclosure.Heading>
              <Disclosure.Trigger className="w-full flex items-center justify-between py-0.5 text-xs font-semibold text-foreground hover:text-foreground/80 transition-colors cursor-pointer">
                <span>Anatomical structures ({ORGAN_DISPLAY_ORDER.length})</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-muted transition-transform ${
                    structuresOpen ? 'rotate-180' : ''
                  }`}
                />
              </Disclosure.Trigger>
            </Disclosure.Heading>
            <Disclosure.Content>
              <Disclosure.Body className="pt-2 space-y-1">
                {ORGAN_DISPLAY_ORDER.map((id) => {
                  const org = organControls[id];
                  if (!org) return null;
                  return (
                    <div
                      key={id}
                      className="flex items-center gap-2 h-7 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateOrgan(id, { visible: !org.visible })
                        }
                        className={`p-1 rounded-[4px] transition-colors cursor-pointer shrink-0 ${
                          org.visible
                            ? 'text-foreground hover:bg-surface-secondary'
                            : 'text-muted opacity-55 hover:opacity-100'
                        }`}
                        aria-label={`${org.visible ? 'Hide' : 'Show'} ${org.label}`}
                      >
                        {org.visible ? (
                          <Eye className="w-3.5 h-3.5" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5" />
                        )}
                      </button>

                      <span
                        className="w-2 h-2 rounded-full shrink-0 border border-black/15"
                        style={{ backgroundColor: org.colorHex }}
                      />

                      <span
                        className={`flex-1 truncate text-[11px] ${
                          org.visible
                            ? 'text-foreground font-medium'
                            : 'text-muted line-through'
                        }`}
                        title={org.label}
                      >
                        {org.shortLabel}
                      </span>

                      <input
                        type="range"
                        min={10}
                        max={100}
                        step={5}
                        disabled={!org.visible}
                        value={Math.round(org.opacity * 100)}
                        onChange={(e) =>
                          onUpdateOrgan(id, {
                            opacity: parseInt(e.target.value, 10) / 100,
                          })
                        }
                        aria-label={`${org.shortLabel} opacity`}
                        className="w-16 accent-[var(--accent)] h-1 cursor-pointer disabled:opacity-30"
                      />
                    </div>
                  );
                })}
              </Disclosure.Body>
            </Disclosure.Content>
          </Disclosure>
        </section>

        <Separator />

        {/* SECTION 4: Bottom Collapsible Drawers (Mesh, Anatomy Profiles, CT Slice, Clinical Scenarios) */}
        <Accordion
          allowsMultipleExpanded
          defaultExpandedKeys={[]}
          className="w-full"
        >
          {/* Anatomy, Mesh & Cross-Section */}
          <Accordion.Item id="anatomy-mesh">
            <Accordion.Heading>
              <Accordion.Trigger className="py-2 px-0 text-xs font-semibold text-foreground">
                <span>Anatomy, mesh &amp; CT slice</span>
                <Accordion.Indicator />
              </Accordion.Trigger>
            </Accordion.Heading>
            <Accordion.Panel>
              <Accordion.Body className="px-0 pt-1.5 pb-2.5 space-y-3">
                {/* Anatomy Model Select */}
                <Select
                  fullWidth
                  variant="secondary"
                  value={assetInfo.activeModelId}
                  onChange={(key) => {
                    if (key !== null) onSelectAnatomyModel(String(key));
                  }}
                >
                  <Label className="text-xs font-medium text-muted">
                    Anatomy model
                  </Label>
                  <Select.Trigger className="min-h-9 h-auto py-1.5 px-3 text-xs rounded-[8px]">
                    <Select.Value>
                      {() => (
                        <span className="truncate block text-left font-medium text-foreground">
                          {selectedModelDisplay}
                        </span>
                      )}
                    </Select.Value>
                    <Select.Indicator />
                  </Select.Trigger>
                  <Select.Popover>
                    <ListBox>
                      {assetInfo.models.map((m) => (
                        <ListBox.Item key={m.id} id={m.id} textValue={m.label}>
                          <div className="flex flex-col min-w-0">
                            <span className="text-xs font-medium truncate">
                              {m.label}
                            </span>
                            {m.fileName && (
                              <span className="text-[10px] font-mono text-muted truncate">
                                {m.fileName}
                              </span>
                            )}
                          </div>
                          <ListBox.ItemIndicator />
                        </ListBox.Item>
                      ))}
                    </ListBox>
                  </Select.Popover>
                </Select>

                {/* Patient Cohort Select */}
                <div className="space-y-1.5">
                  <Select
                    fullWidth
                    variant="secondary"
                    value={activeCohort.id}
                    onChange={(key) => {
                      if (key !== null) onSelectCohort(String(key) as CohortId);
                    }}
                  >
                    <Label className="text-xs font-medium text-muted">
                      Patient profile
                    </Label>
                    <Select.Trigger className="min-h-9 h-auto py-1.5 px-3 text-xs rounded-[8px]">
                      <Select.Value>
                        {() => (
                          <span className="truncate block text-left font-medium text-foreground">
                            {activeCohort.name}
                          </span>
                        )}
                      </Select.Value>
                      <Select.Indicator />
                    </Select.Trigger>
                    <Select.Popover>
                      <ListBox>
                        {COHORT_LIST.map((cohort) => (
                          <ListBox.Item
                            key={cohort.id}
                            id={cohort.id}
                            textValue={cohort.name}
                          >
                            <div className="flex flex-col">
                              <span className="text-xs font-medium">
                                {cohort.name}
                              </span>
                              <span className="text-[10px] text-muted">
                                {cohort.bmiLabel}
                              </span>
                            </div>
                            <ListBox.ItemIndicator />
                          </ListBox.Item>
                        ))}
                      </ListBox>
                    </Select.Popover>
                  </Select>
                  <div className="pt-0.5 space-y-0.5">
                    <div className="text-[11px] font-mono text-foreground/80">
                      {activeCohort.bmiLabel}
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted">
                      {activeCohort.clinicalSummary}
                    </p>
                  </div>
                </div>

                {/* Left Liver Lobe Morph */}
                <Slider
                  value={Math.round(liverEnlargement * 100)}
                  minValue={0}
                  maxValue={100}
                  step={1}
                  onChange={(v) => onLiverEnlargementChange(sliderNum(v) / 100)}
                >
                  <Label className="text-xs font-medium text-foreground">
                    Left liver lobe morph
                  </Label>
                  <Slider.Output className="font-mono text-[11px] tabular-nums text-muted">
                    {() => `${Math.round(liverEnlargement * 100)}%`}
                  </Slider.Output>
                  <Slider.Track>
                    <Slider.Fill />
                    <Slider.Thumb />
                  </Slider.Track>
                </Slider>

                {/* CT Cross-Section Plane */}
                <div className="space-y-2 pt-0.5">
                  <span className="block text-xs font-medium text-foreground">
                    CT cross-section plane
                  </span>
                  <Tabs
                    className="clinical-tabs clinical-tabs--grid clinical-tabs--cols-4"
                    selectedKey={sliceAxis}
                    onSelectionChange={(key) =>
                      onSliceAxisChange(String(key) as SliceAxis)
                    }
                  >
                    <Tabs.ListContainer>
                      <Tabs.List aria-label="CT cross-section plane">
                        {(
                          [
                            { id: 'none', label: 'Off' },
                            { id: 'axial', label: 'Axial' },
                            { id: 'coronal', label: 'Coronal' },
                            { id: 'sagittal', label: 'Sagittal' },
                          ] as const
                        ).map((item) => (
                          <Tabs.Tab key={item.id} id={item.id}>
                            {item.label}
                            <Tabs.Indicator />
                          </Tabs.Tab>
                        ))}
                      </Tabs.List>
                    </Tabs.ListContainer>
                  </Tabs>

                  {sliceAxis !== 'none' && (
                    <Slider
                      value={Math.round(slicePositionMm)}
                      minValue={sliceRange.min}
                      maxValue={sliceRange.max}
                      step={1}
                      onChange={(v) => onSlicePositionChange(sliderNum(v))}
                      className="pt-1"
                    >
                      <Label className="text-[11px] font-medium text-muted">
                        Slice plane ({sliceRange.axisLabel})
                      </Label>
                      <Slider.Output className="font-mono text-[11px] tabular-nums text-foreground">
                        {() => `${slicePositionMm.toFixed(0)} mm`}
                      </Slider.Output>
                      <Slider.Track>
                        <Slider.Fill />
                        <Slider.Thumb />
                      </Slider.Track>
                    </Slider>
                  )}
                </div>
              </Accordion.Body>
            </Accordion.Panel>
          </Accordion.Item>

          {/* Clinical Scenarios */}
          <Accordion.Item id="scenarios">
            <Accordion.Heading>
              <Accordion.Trigger className="py-2 px-0 text-xs font-semibold text-foreground">
                <span>Clinical scenarios</span>
                <Accordion.Indicator />
              </Accordion.Trigger>
            </Accordion.Heading>
            <Accordion.Panel>
              <Accordion.Body className="px-0 pt-1 pb-2 space-y-2">
                {CLINICAL_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onApplyPreset(preset)}
                    className="w-full text-left px-3 py-2 rounded-[8px] border border-border bg-surface-secondary/60 hover:bg-surface-secondary transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-medium text-foreground">
                      {preset.label}
                    </div>
                    <div className="text-[11px] text-muted leading-snug mt-0.5">
                      {preset.description}
                    </div>
                  </button>
                ))}
              </Accordion.Body>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      </div>

      {/* Rail Footer: Guided Demo Launch */}
      <div className="shrink-0 px-4 py-3 border-t border-border bg-surface">
        <Button
          size="sm"
          variant={walkthroughOpen ? 'primary' : 'outline'}
          fullWidth
          className="h-8 text-xs font-medium rounded-[8px]"
          onPress={onToggleWalkthrough}
        >
          <ListOrdered className="w-3.5 h-3.5" />
          {walkthroughOpen ? 'Exit 5-step guided demo' : '5-step guided demo'}
        </Button>
      </div>
    </div>
  );
};

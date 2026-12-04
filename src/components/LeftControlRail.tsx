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
  ChevronDown,
  Compass,
  Eye,
  EyeOff,
  Move,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Snowflake,
  Sparkles,
} from 'lucide-react';
import type {
  CatheterState,
  ClinicalPreset,
  CohortId,
  GizmoMode,
  IsothermRadiiMm,
  LoadedAssetInfo,
  OrganControlState,
  OrganId,
  PatientCohortProfile,
  SliceAxis,
} from '../types/clinical';
import {
  CLINICAL_PRESETS,
  COHORT_LIST,
  INITIAL_CATHETER_STATE,
} from '../engine/clinicalPresets';

interface LeftControlRailProps {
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
  onSlicePositionChange: (posMm: number) => void;
  isotherms: IsothermRadiiMm;
  walkthroughOpen: boolean;
  onToggleWalkthrough: () => void;
}

const ORGAN_DISPLAY_ORDER: OrganId[] = [
  'vagus_anterior',
  'vagus_posterior',
  'diaphragm',
  'spleen',
  'pancreas',
  'liver',
  'vessels',
  'esophagus',
  'kidney_l',
  'phrenic_l',
  'celiac_plexus',
  'stomach',
  'gallbladder',
  'kidney_r',
  'heart',
];

function sliderNum(v: number | number[]): number {
  return Array.isArray(v) ? v[0] : v;
}

export const LeftControlRail: React.FC<LeftControlRailProps> = ({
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
  isotherms,
  walkthroughOpen,
  onToggleWalkthrough,
}) => {
  const [finePositionOpen, setFinePositionOpen] = useState(false);

  const diameterMm = (9 + (catheter.inflationPct / 100) * 31).toFixed(1);
  const lengthMm = (36 + (catheter.inflationPct / 100) * 4).toFixed(1);

  const sliceRange =
    sliceAxis === 'axial'
      ? { min: 45, max: 205, axisLabel: 'Y' }
      : sliceAxis === 'coronal'
        ? { min: 25, max: 165, axisLabel: 'Z' }
        : { min: -20, max: 175, axisLabel: 'X' };

  return (
    <div className="clinical-rail flex flex-col h-full bg-surface text-foreground">
      {/* Scrollable Rail Body */}
      <div className="flex-1 overflow-y-auto clinical-scroll px-3.5 py-3 space-y-4">
        {/* SECTION 1: Balloon Positioning (Primary, open by default) */}
        <section className="space-y-3" aria-label="Balloon positioning">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Balloon Positioning
            </h2>
            <Button
              size="sm"
              variant="ghost"
              className="h-6 px-1.5 text-[11px] text-muted hover:text-foreground min-w-0"
              onPress={() => onUpdateCatheter(INITIAL_CATHETER_STATE)}
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </Button>
          </div>

          {/* 3D Interaction Mode */}
          <Tabs
            selectedKey={catheter.gizmoMode}
            onSelectionChange={(key) =>
              onUpdateCatheter({ gizmoMode: String(key) as GizmoMode })
            }
          >
            <Tabs.ListContainer>
              <Tabs.List
                aria-label="3D catheter interaction mode"
                className="w-full grid grid-cols-3 bg-surface-secondary p-0.5 rounded-md border border-border"
              >
                <Tabs.Tab
                  id="off"
                  className="text-[11px] font-medium py-1 gap-1"
                >
                  <Compass className="w-3 h-3" />
                  Orbit
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab
                  id="translate"
                  className="text-[11px] font-medium py-1 gap-1"
                >
                  <Move className="w-3 h-3" />
                  Move
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab
                  id="rotate"
                  className="text-[11px] font-medium py-1 gap-1"
                >
                  <RotateCw className="w-3 h-3" />
                  Rotate
                  <Tabs.Indicator />
                </Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>

          {/* Cardia-Fundus Spline Position */}
          <Slider
            value={Math.round(catheter.pathProgress * 100)}
            minValue={0}
            maxValue={100}
            step={1}
            onChange={(v) => onPathProgressChange(sliderNum(v) / 100)}
            className="w-full space-y-1.5"
          >
            <div className="flex items-center justify-between text-xs">
              <Label className="text-xs font-medium text-foreground">
                Cardia–Fundus Spline
              </Label>
              <span className="font-mono text-[11px] tabular-nums text-muted">
                {Math.round(catheter.pathProgress * 100)}%
              </span>
            </div>
            <Slider.Track>
              <Slider.Fill />
              <Slider.Thumb />
            </Slider.Track>
          </Slider>

          {/* Balloon Inflation */}
          <Slider
            value={Math.round(catheter.inflationPct)}
            minValue={0}
            maxValue={100}
            step={1}
            onChange={(v) => onUpdateCatheter({ inflationPct: sliderNum(v) })}
            className="w-full space-y-1.5"
          >
            <div className="flex items-center justify-between text-xs">
              <Label className="text-xs font-medium text-foreground">
                Balloon Inflation
              </Label>
              <span className="font-mono text-[11px] tabular-nums text-foreground">
                {Math.round(catheter.inflationPct)}% · {diameterMm}×{lengthMm} mm
              </span>
            </div>
            <Slider.Track>
              <Slider.Fill />
              <Slider.Thumb />
            </Slider.Track>
          </Slider>

          {/* Compact Fine X / Y / Z Coordinates Disclosure */}
          <Disclosure
            isExpanded={finePositionOpen}
            onExpandedChange={setFinePositionOpen}
          >
            <Disclosure.Heading>
              <Disclosure.Trigger className="w-full flex items-center justify-between py-1 text-[11px] text-muted hover:text-foreground transition-colors cursor-pointer">
                <span>Fine Coordinates (mm)</span>
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[10px]">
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
              <Disclosure.Body className="pt-2 pb-1 space-y-2.5">
                {(
                  [
                    { label: 'L / R (X)', idx: 0, min: 45, max: 145 },
                    { label: 'Sup / Inf (Y)', idx: 1, min: 80, max: 180 },
                    { label: 'Ant / Post (Z)', idx: 2, min: 55, max: 135 },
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
                    className="w-full space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <Label className="text-[11px] text-muted">
                        {axis.label}
                      </Label>
                      <span className="font-mono tabular-nums text-foreground">
                        {catheter.positionMm[axis.idx].toFixed(1)} mm
                      </span>
                    </div>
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

        {/* SECTION 2: Anatomy & Cross-Section (Primary, open by default) */}
        <section className="space-y-3" aria-label="Anatomy and cross section">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Anatomy &amp; Cross-Section
          </h2>

          {/* Anatomy Model Select */}
          <Select
            fullWidth
            variant="secondary"
            value={assetInfo.activeModelId}
            onChange={(key) => {
              if (key !== null) onSelectAnatomyModel(String(key));
            }}
          >
            <Label className="text-xs font-medium text-foreground">
              Anatomy Model
            </Label>
            <Select.Trigger className="h-8 text-xs">
              <Select.Value />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {assetInfo.models.map((m) => (
                  <ListBox.Item key={m.id} id={m.id} textValue={m.label}>
                    <span className="text-xs">{m.label}</span>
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
              <Label className="text-xs font-medium text-foreground">
                Patient Profile
              </Label>
              <Select.Trigger className="h-8 text-xs">
                <Select.Value />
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
            <p className="text-[11px] leading-snug text-muted">
              {activeCohort.bmiLabel} · {activeCohort.clinicalSummary}
            </p>
          </div>

          {/* Left Liver Lobe Morph */}
          <Slider
            value={Math.round(liverEnlargement * 100)}
            minValue={0}
            maxValue={100}
            step={1}
            onChange={(v) => onLiverEnlargementChange(sliderNum(v) / 100)}
            className="w-full space-y-1.5"
          >
            <div className="flex items-center justify-between text-xs">
              <Label className="text-xs font-medium text-foreground">
                Left Liver Lobe Morph
              </Label>
              <span className="font-mono text-[11px] tabular-nums text-muted">
                {Math.round(liverEnlargement * 100)}%
              </span>
            </div>
            <Slider.Track>
              <Slider.Fill />
              <Slider.Thumb />
            </Slider.Track>
          </Slider>

          {/* CT Cross-Section Plane */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-foreground">
              CT Cross-Section Plane
            </span>
            <Tabs
              selectedKey={sliceAxis}
              onSelectionChange={(key) =>
                onSliceAxisChange(String(key) as SliceAxis)
              }
            >
              <Tabs.ListContainer>
                <Tabs.List
                  aria-label="CT cross-section plane"
                  className="w-full grid grid-cols-4 bg-surface-secondary p-0.5 rounded-md border border-border"
                >
                  {(
                    [
                      { id: 'none', label: 'Off' },
                      { id: 'axial', label: 'Axial' },
                      { id: 'coronal', label: 'Coronal' },
                      { id: 'sagittal', label: 'Sagittal' },
                    ] as const
                  ).map((item) => (
                    <Tabs.Tab
                      key={item.id}
                      id={item.id}
                      className="text-[11px] font-medium py-1"
                    >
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
                className="w-full space-y-1 pt-0.5"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <Label className="text-[11px] text-muted">
                    Slice Plane ({sliceRange.axisLabel})
                  </Label>
                  <span className="font-mono tabular-nums text-foreground">
                    {slicePositionMm.toFixed(0)} mm
                  </span>
                </div>
                <Slider.Track>
                  <Slider.Fill />
                  <Slider.Thumb />
                </Slider.Track>
              </Slider>
            )}
          </div>
        </section>

        <Separator />

        {/* SECTION 3: Secondary Collapsible Accordions (Collapsed by Default) */}
        <Accordion
          allowsMultipleExpanded
          defaultExpandedKeys={[]}
          className="w-full"
        >
          {/* Structure Visibility & Opacity */}
          <Accordion.Item id="structures">
            <Accordion.Heading>
              <Accordion.Trigger className="py-2 px-0 text-xs font-semibold text-foreground">
                <span>Anatomical Layers ({ORGAN_DISPLAY_ORDER.length})</span>
                <Accordion.Indicator />
              </Accordion.Trigger>
            </Accordion.Heading>
            <Accordion.Panel>
              <Accordion.Body className="px-0 pt-1 pb-2 space-y-1.5">
                {ORGAN_DISPLAY_ORDER.map((id) => {
                  const org = organControls[id];
                  if (!org) return null;
                  return (
                    <div
                      key={id}
                      className="flex items-center gap-2 py-0.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateOrgan(id, { visible: !org.visible })
                        }
                        className={`p-1 rounded transition-colors cursor-pointer shrink-0 ${
                          org.visible
                            ? 'text-foreground hover:bg-surface-secondary'
                            : 'text-muted opacity-60 hover:opacity-100'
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
              </Accordion.Body>
            </Accordion.Panel>
          </Accordion.Item>

          {/* Cryotherapy Simulation (Secondary, collapsed by default) */}
          <Accordion.Item id="cryo">
            <Accordion.Heading>
              <Accordion.Trigger className="py-2 px-0 text-xs font-semibold text-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Snowflake className="w-3.5 h-3.5 text-accent" />
                  Cryotherapy Simulation
                  <span className="font-mono text-[11px] font-normal text-muted tabular-nums">
                    · {Math.round(catheter.freezeTimeSec)}s
                  </span>
                </span>
                <Accordion.Indicator />
              </Accordion.Trigger>
            </Accordion.Heading>
            <Accordion.Panel>
              <Accordion.Body className="px-0 pt-1.5 pb-2.5 space-y-3">
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant={catheter.isFreezing ? 'secondary' : 'primary'}
                    className="flex-1 h-7 text-xs"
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
                        <Play className="w-3.5 h-3.5" /> Run Freeze
                      </>
                    )}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
                    onPress={() =>
                      onUpdateCatheter({ freezeTimeSec: 0, isFreezing: false })
                    }
                  >
                    0s
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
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
                    className="h-7 px-2.5 text-xs"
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
                  className="w-full space-y-1.5"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <Label className="text-[11px] text-muted">
                      Freeze Duration
                    </Label>
                    <span className="font-mono tabular-nums text-foreground">
                      {Math.round(catheter.freezeTimeSec)} / 360 s
                    </span>
                  </div>
                  <Slider.Track>
                    <Slider.Fill />
                    <Slider.Thumb />
                  </Slider.Track>
                </Slider>

                {/* Radial Isotherm Summary */}
                <div className="grid grid-cols-3 gap-1.5 pt-0.5 text-center border border-border rounded-md bg-surface-secondary py-1.5 px-1">
                  <div>
                    <div className="text-[10px] text-muted">-40°C Core</div>
                    <div className="font-mono text-xs font-semibold tabular-nums text-accent">
                      {isotherms.rNeg40C.toFixed(1)} mm
                    </div>
                  </div>
                  <div className="border-x border-border">
                    <div className="text-[10px] text-muted">-20°C Kill</div>
                    <div className="font-mono text-xs font-semibold tabular-nums text-foreground">
                      {isotherms.rNeg20C.toFixed(1)} mm
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-muted">0°C Iceball</div>
                    <div className="font-mono text-xs font-semibold tabular-nums text-foreground">
                      {isotherms.r0C.toFixed(1)} mm
                    </div>
                  </div>
                </div>
              </Accordion.Body>
            </Accordion.Panel>
          </Accordion.Item>

          {/* Clinical Scenarios (Secondary, collapsed by default) */}
          <Accordion.Item id="scenarios">
            <Accordion.Heading>
              <Accordion.Trigger className="py-2 px-0 text-xs font-semibold text-foreground">
                <span>Clinical Scenarios</span>
                <Accordion.Indicator />
              </Accordion.Trigger>
            </Accordion.Heading>
            <Accordion.Panel>
              <Accordion.Body className="px-0 pt-1 pb-2 space-y-1.5">
                {CLINICAL_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => onApplyPreset(preset)}
                    className="w-full text-left px-2.5 py-2 rounded-md border border-border bg-surface-secondary/60 hover:bg-surface-secondary hover:border-accent/50 transition-colors cursor-pointer"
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
      <div className="shrink-0 px-3.5 py-2.5 border-t border-border bg-surface">
        <Button
          size="sm"
          variant={walkthroughOpen ? 'primary' : 'outline'}
          fullWidth
          className="h-8 text-xs font-medium"
          onPress={onToggleWalkthrough}
        >
          <Sparkles className="w-3.5 h-3.5" />
          {walkthroughOpen ? 'Exit 5-Step Guided Demo' : '5-Step Guided Demo'}
        </Button>
      </div>
    </div>
  );
};

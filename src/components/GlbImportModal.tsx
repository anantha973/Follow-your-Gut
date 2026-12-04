import React, { useRef, useState } from 'react';
import { Button, Label, Modal, Separator, Slider } from '@heroui/react';
import {
  AlertTriangle,
  CheckCircle2,
  FileBox,
  RotateCcw,
  Upload,
} from 'lucide-react';
import type {
  CustomAssetCalibration,
  LoadedAssetInfo,
} from '../types/clinical';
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

function sliderNum(v: number | number[]): number {
  return Array.isArray(v) ? v[0] : v;
}

const CalibrationSliders: React.FC<{
  calibration: CustomAssetCalibration;
  onChange: (cal: CustomAssetCalibration) => void;
}> = ({ calibration, onChange }) => (
  <div className="mt-3 pt-3 border-t border-border space-y-2.5 clinical-rail">
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-muted font-medium">
        Alignment &amp; Scale Calibration
      </span>
      <Button
        size="sm"
        variant="ghost"
        className="h-6 px-1.5 text-[11px] text-accent min-w-0"
        onPress={() => onChange({ ...DEFAULT_CALIBRATION })}
      >
        Reset
      </Button>
    </div>
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
      {(['X', 'Y', 'Z'] as const).map((label, idx) => (
        <Slider
          key={label}
          minValue={-60}
          maxValue={60}
          step={1}
          value={Math.round(calibration.offsetMm[idx])}
          onChange={(v) => {
            const next: [number, number, number] = [...calibration.offsetMm];
            next[idx] = sliderNum(v);
            onChange({ ...calibration, offsetMm: next });
          }}
          className="space-y-1"
        >
          <div className="flex justify-between text-[10px] font-mono text-muted">
            <Label className="text-[10px] text-muted">{label}</Label>
            <span className="tabular-nums text-foreground">
              {calibration.offsetMm[idx].toFixed(0)} mm
            </span>
          </div>
          <Slider.Track>
            <Slider.Fill />
            <Slider.Thumb />
          </Slider.Track>
        </Slider>
      ))}
      <Slider
        minValue={0.3}
        maxValue={2.5}
        step={0.05}
        value={calibration.scale}
        onChange={(v) => onChange({ ...calibration, scale: sliderNum(v) })}
        className="space-y-1"
      >
        <div className="flex justify-between text-[10px] font-mono text-muted">
          <Label className="text-[10px] text-muted">Scale</Label>
          <span className="tabular-nums text-foreground">
            {calibration.scale.toFixed(2)}×
          </span>
        </div>
        <Slider.Track>
          <Slider.Fill />
          <Slider.Thumb />
        </Slider.Track>
      </Slider>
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
  const [busySlot, setBusySlot] = useState<
    'abdomen' | 'stomach' | 'catheter' | null
  >(null);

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
    <Modal.Backdrop
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Container size="lg" placement="center">
        <Modal.Dialog className="bg-surface text-foreground border border-border max-h-[88vh] flex flex-col">
          <Modal.CloseTrigger />
          <Modal.Header className="pb-3 border-b border-border">
            <Modal.Heading className="text-sm font-semibold text-foreground">
              3D Anatomy &amp; CAD Asset Manager (.glb / .gltf / .stl / .obj)
            </Modal.Heading>
            <p className="text-xs text-muted mt-1">
              Auto-loads /models/abdomen_anatomy.glb when present, or hot-swap
              STL/OBJ/GLB anatomy and Sedivention CAD prototypes.
            </p>
          </Modal.Header>

          <Modal.Body className="py-4 space-y-3.5 overflow-y-auto clinical-scroll">
            {assetError && (
              <div className="flex items-start gap-2.5 p-3 bg-danger/10 border border-danger/40 rounded-md text-xs text-danger">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{assetError}</span>
              </div>
            )}

            {/* Active Anatomy Model Selector */}
            <div className="p-3.5 bg-surface-secondary border border-border rounded-md space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-foreground">
                  Active Upper Abdomen Anatomy Model
                </span>
                <span className="text-[11px] font-mono text-muted">
                  {assetInfo.autoFetchState === 'loaded'
                    ? 'Default GLB loaded'
                    : assetInfo.autoFetchState === 'loading'
                      ? 'Checking /models/abdomen_anatomy.glb...'
                      : 'Procedural fallback active'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {assetInfo.models.map((m) => (
                  <Button
                    key={m.id}
                    size="sm"
                    variant={
                      assetInfo.activeModelId === m.id ? 'primary' : 'outline'
                    }
                    className="h-7 text-xs"
                    onPress={() => onSelectModel(m.id)}
                  >
                    {m.label}
                  </Button>
                ))}
              </div>
            </div>

            <Separator />

            {/* Slot 1: Full Abdomen Asset */}
            <div className="flex items-center justify-between gap-4 p-3.5 bg-surface-secondary/70 border border-border rounded-md">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <FileBox className="w-4 h-4 text-accent shrink-0" />
                  <span className="text-xs font-semibold text-foreground">
                    Add Upper Abdomen Model (.glb / .stl / .obj)
                  </span>
                </div>
                <p className="text-[11px] text-muted mt-1 leading-relaxed">
                  Isolates Object_63 / frame_0 at 1 mm scale, patches localized
                  PBR proximity heatmap shaders, and retains procedural
                  diaphragm &amp; nerves.
                </p>
                {assetInfo.mappedNodes.length > 0 && (
                  <div className="flex items-center gap-1.5 text-[11px] font-mono text-success mt-1.5">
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
                <Button
                  size="sm"
                  variant="primary"
                  isDisabled={busySlot !== null}
                  onPress={() => abdomenInputRef.current?.click()}
                >
                  <Upload className="w-3.5 h-3.5" />
                  {busySlot === 'abdomen' ? 'Parsing...' : 'Add Model'}
                </Button>
              </div>
            </div>

            {/* Slot 2: Dedicated Stomach CAD */}
            <div className="p-3.5 bg-surface-secondary/70 border border-border rounded-md">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <span className="text-xs font-semibold text-foreground">
                    Dedicated Stomach CAD (.glb / .stl / .obj)
                  </span>
                  <p className="text-[11px] text-muted mt-0.5 leading-relaxed">
                    Replaces procedural stomach, refreshes distance &amp;
                    containment engine, and enables alignment calibration below.
                  </p>
                  {assetInfo.stomachAssetName && (
                    <p className="text-[11px] font-mono text-success mt-1 truncate">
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
                  <Button
                    size="sm"
                    variant="outline"
                    isDisabled={busySlot !== null}
                    onPress={() => stomachInputRef.current?.click()}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {busySlot === 'stomach' ? 'Parsing...' : 'Load CAD'}
                  </Button>
                </div>
              </div>
              {assetInfo.stomachAssetName && (
                <CalibrationSliders
                  calibration={stomachCalibration}
                  onChange={onStomachCalibrationChange}
                />
              )}
            </div>

            {/* Slot 3: Cryocatheter CAD */}
            <div className="p-3.5 bg-surface-secondary/70 border border-border rounded-md">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <span className="text-xs font-semibold text-foreground">
                    Sedivention Cryocatheter Prototype (.glb / .stl / .obj)
                  </span>
                  <p className="text-[11px] text-muted mt-0.5 leading-relaxed">
                    Mounts custom CAD cryocatheter onto the 3D gizmo and dynamic
                    thermal isotherm shells.
                  </p>
                  {assetInfo.catheterAssetName && (
                    <p className="text-[11px] font-mono text-success mt-1 truncate">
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
                      handleFile(
                        'catheter',
                        e.target.files?.[0],
                        onLoadCatheter,
                      )
                    }
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    isDisabled={busySlot !== null}
                    onPress={() => catheterInputRef.current?.click()}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {busySlot === 'catheter' ? 'Parsing...' : 'Load CAD'}
                  </Button>
                </div>
              </div>
              {assetInfo.catheterAssetName && (
                <CalibrationSliders
                  calibration={catheterCalibration}
                  onChange={onCatheterCalibrationChange}
                />
              )}
            </div>
          </Modal.Body>

          <Modal.Footer className="pt-3 border-t border-border flex items-center justify-between gap-2">
            <Button size="sm" variant="ghost" onPress={onResetProcedural}>
              <RotateCcw className="w-3.5 h-3.5" />
              Reset to Procedural Baseline
            </Button>
            <Button size="sm" variant="secondary" onPress={onClose}>
              Done
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};

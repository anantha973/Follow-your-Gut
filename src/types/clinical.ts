export type OrganId =
  | 'stomach'
  | 'diaphragm'
  | 'spleen'
  | 'pancreas'
  | 'esophagus'
  | 'kidney_l'
  | 'liver'
  | 'vagus_anterior'
  | 'vagus_posterior'
  | 'phrenic_l'
  | 'celiac_plexus'
  | 'heart'
  | 'kidney_r'
  | 'gallbladder'
  | 'vessels';

export type OrganCategory = 'target_nerve' | 'risk_organ' | 'risk_nerve' | 'reference';

export type RiskZone =
  | 'target_ablated'
  | 'target_cooling'
  | 'target_missed'
  | 'safe'
  | 'caution'
  | 'danger';

export type CameraPreset = 'surgical' | 'axial' | 'coronal' | 'endoluminal';

export type SliceAxis = 'none' | 'axial' | 'coronal' | 'sagittal';

export type GizmoMode = 'off' | 'translate' | 'rotate';

export type DockTab = 'catheter' | 'anatomy' | 'distances' | 'report';

export interface OrganControlState {
  id: OrganId;
  label: string;
  shortLabel: string;
  category: OrganCategory;
  tracked: boolean;
  visible: boolean;
  opacity: number;
  colorHex: string;
  source: 'procedural' | 'glb';
  clinicalNote: string;
  expectedRangeMm: string;
}

export interface CatheterState {
  positionMm: [number, number, number];
  rotationDeg: [number, number, number];
  pathProgress: number; // 0..1 along cardia-fundus ablation curve
  inflationPct: number; // 0..100% (100% = 40 mm x 40 mm balloon)
  freezeTimeSec: number; // 0..360 s
  isFreezing: boolean;
  gizmoMode: GizmoMode;
}

export interface ProximityReading {
  id: OrganId;
  label: string;
  category: OrganCategory;
  distanceMm: number;
  estimatedTempC: number;
  zone: RiskZone;
  within5Cm: boolean;
  closestBalloonPt: [number, number, number];
  closestOrganPt: [number, number, number];
  clinicalNote: string;
}

export interface IsothermRadiiMm {
  rNeg40C: number;
  rNeg20C: number;
  r0C: number;
}

export interface TelemetrySnapshot {
  timestampIso: string;
  procedure: 'Sedivention Blizzard Gastric Cryo-Ablation';
  anatomySource: 'procedural_mm_calibrated' | 'umcg_glb_hybrid';
  liverVariant: 'normal' | 'enlarged_left_lobe';
  liverEnlargementFactor: number;
  catheter: {
    positionMm: [number, number, number];
    rotationDeg: [number, number, number];
    inflationPct: number;
    balloonDiameterMm: number;
    balloonLengthMm: number;
    freezeTimeSec: number;
  };
  isothermsMm: IsothermRadiiMm;
  overallStatus: 'optimal' | 'caution' | 'danger';
  summaryBullets: string[];
  structures: ProximityReading[];
}

export interface ClinicalPreset {
  id: string;
  label: string;
  description: string;
  catheter: Partial<CatheterState>;
  liverEnlargement: number;
  cameraPreset?: CameraPreset;
}

export interface LoadedAssetInfo {
  abdomenGlbName: string | null;
  stomachGlbName: string | null;
  catheterGlbName: string | null;
  mappedNodes: string[];
}

declare global {
  interface Window {
    __BLIZZARD_TELEMETRY__?: TelemetrySnapshot;
  }
}
